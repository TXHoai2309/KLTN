import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { dateForDay, dayEndMinute, earliestDepartureMinute, MAX_STOPS_PER_DAY, morningDepartureMinute, schedulePlannerDays, skippedLunch, visitDuration } from "../trip-planner/planner-engine";
import { OVERNIGHT_TOWN_CENTERS } from "../../lib/traveler-display-clean";
import { HA_GIANG_CITY_CENTER, isMainLoopOvernightArea, resolveOvernightAnchorTown, type OvernightAnchorTown } from "../../lib/overnight-anchor";
import { validatePlannerDays } from "../trip-planner/planner-validator";
import { travelLegSchema, type PlannerCheck, type PlannerDay, type PlannerResult, type TravelLeg } from "../trip-planner/planner-contract";
import { isFeaturedDestination } from "../trip-planner/planner-candidates";
import { haversine } from "../trip-planner/planner-geography";
import { estimateSeconds, missingLeg, resolveBoundedRoutes, ROUTING_DEADLINE_MS, type CoordinateRoutePair, type RouteProvider, type RoutePair } from "../trip-planner/planner-routes";
import { optimizeScheduleForWeather } from "../trip-planner/planner-weather-preference";
import type { ForecastOptions } from "../trip-weather/forecast";
import { journeyRouteSchema, type JourneyPlan, type JourneyRoute, type OvernightStayAnchor } from "./journey-route-contract";
import { afterVisitDriving, driveWithRest, restPolicyOf, restProfileOf } from "./rest-policy";
import { missingJourneyFields } from "./trip-origin-contract";

const missing = (reason: NonNullable<JourneyRoute["reason"]>): JourneyRoute => ({ status: "INSUFFICIENT_DATA", reason, durationSeconds: null, distanceMeters: null, provider: null });
type Request =
  | { kind: "OUTBOUND" | "RETURN"; from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number }; transport: TripRequirementInput["transport"] }
  | { kind: "TRANSFER"; pair: RoutePair }
  | { kind: "MORNING_TRANSFER"; pair: RoutePair; originCoords: { latitude: number; longitude: number } }
  | { kind: "CHECKIN"; day: number; fromDestinationId: string; from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number }; transport: TripRequirementInput["transport"] };

function buildOvernightStayAnchors(
  partition: readonly (readonly PlannerCandidate[])[],
  checkinByFromId?: ReadonlyMap<string, JourneyRoute>,
): OvernightStayAnchor[] {
  const stays: OvernightStayAnchor[] = [];
  for (let dayIndex = 0; dayIndex < partition.length - 1; dayIndex++) {
    const lastStop = partition[dayIndex]?.at(-1);
    if (!lastStop) continue;
    const anchor = resolveOvernightAnchorTown(lastStop);
    if (!anchor) continue;
    const checkinRoute = checkinByFromId?.get(lastStop.id);
    stays.push({
      day: dayIndex + 1,
      area: anchor.area,
      latitude: anchor.latitude,
      longitude: anchor.longitude,
      fromDestinationId: lastStop.id,
      distanceFromLastStopKm: anchor.distanceKm,
      ...(checkinRoute ? { checkinRoute } : {}),
    });
  }
  return stays;
}

/** Soft scheduling preferences for S6 (gentle/family trips) and S14 (relax-on-add-day). Never alter Validator invariants. */
export type JourneyBalancePreferences = {
  /** S6: Family with young children or relaxed pace — prefer Day 1 overnight in TP Hà Giang when departing from far/Hanoi and penalize off-loop overnight towns like Bắc Mê. */
  gentleFamily?: boolean;
  /** S14: Relax-on-add-day mode — spread stops across days, pull penultimate overnight closer to TP Hà Giang, and prefer earlier return arrival. */
  relaxSpreadAndPullReturn?: boolean;
  /** 0-based day indices explicitly constrained by traveler-stated overnight areas (ADR-53); never penalized by S6/S14. */
  explicitOvernightDays?: ReadonlySet<number>;
  /** Inner sightseeing slice already wrapped by explicit transit-only Day 1 / Day N — never turn inner days empty. */
  forbidEmptyBoundaryDays?: boolean;
};

const FAR_ORIGIN_THRESHOLD_KM = 80;

function isFarOrigin(requirement: TripRequirementInput): boolean {
  const origin = requirement.journey?.origin?.confirmed ? requirement.journey.origin : null;
  return origin != null && haversine(origin, HA_GIANG_CITY_CENTER) >= FAR_ORIGIN_THRESHOLD_KM;
}

function softNightPenalty(
  requirement: TripRequirementInput,
  dayIndex: number,
  dayCount: number,
  lastStop: { area?: string | null; name?: string | null; address?: string | null; latitude: number; longitude: number } | null,
  preferences?: JourneyBalancePreferences,
): { cost: number; load: number } {
  if (!preferences || dayIndex >= dayCount - 1) return { cost: 0, load: 0 };
  if (preferences.explicitOvernightDays?.has(dayIndex)) return { cost: 0, load: 0 };
  let cost = 0;
  let load = 0;
  const anchor = lastStop ? resolveOvernightAnchorTown(lastStop) : null;
  const area = anchor?.area ?? (dayIndex === 0 && !lastStop ? "TP Hà Giang" : null);

  if (preferences.gentleFamily && isFarOrigin(requirement) && dayIndex === 0 && dayCount >= 3) {
    if (area !== "TP Hà Giang") {
      cost += 20;
      load += 150_000;
    }
  }
  if (preferences.gentleFamily && lastStop && area && !isMainLoopOvernightArea(area)) {
    cost += 30;
    load += 250_000;
  }
  if (preferences.relaxSpreadAndPullReturn && dayIndex === dayCount - 2 && lastStop) {
    const kmToHg = haversine(lastStop, HA_GIANG_CITY_CENTER);
    load += Math.round(kmToHg * kmToHg * 40);
  }
  return { cost, load };
}

// Owner decision 2026-11-30: the desired return clock never shapes the plan, it only adds a "về muộn" advisory.
// Driving past midnight stays out of scope (Validator: OVERNIGHT_DRIVING_UNSUPPORTED).
/** ADR-65: advisory code for late driving caused by a traveler-chosen clock (never a Validator violation). */
export const TRAVELER_CLOCK_LATE_DRIVING_CODE = "TRAVELER_CLOCK_LATE_DRIVING";
function returnExcessCost(end: number): number {
  return end >= 1440 ? 100 : 0;
}
/** Day 1 visits start no earlier than the traveler's rest-after-arrival clock; the outbound leg is unchanged. */
export function firstDayVisitStart(requirement: Pick<TripRequirementInput, "dayRhythm">, arrival: number): number {
  return Math.max(arrival, requirement.dayRhythm?.firstDayStartMinute ?? 0);
}

function journeyPreferenceScore(
  requirement: TripRequirementInput,
  days: readonly PlannerDay[],
  plan: JourneyPlan,
  preferences?: JourneyBalancePreferences,
): number {
  if (!preferences?.gentleFamily && !preferences?.relaxSpreadAndPullReturn) return 0;
  let total = 0;
  const dayCount = days.length;
  for (let dayIndex = 0; dayIndex < dayCount - 1; dayIndex++) {
    const lastStop = days[dayIndex]?.stops.at(-1)?.destination ?? null;
    total += softNightPenalty(requirement, dayIndex, dayCount, lastStop, preferences).cost;
  }
  if (preferences.relaxSpreadAndPullReturn) {
    const returnLeg = plan.legs.find(leg => leg.kind === "RETURN");
    if (returnLeg?.endMinute != null && returnLeg.endMinute < 1440) {
      total += returnExcessCost(returnLeg.endMinute);
    }
  }
  return total;
}

/** Extends the existing scheduler/Validator with explicit boundary legs. Never saves. */
export async function planJourney(requirement: TripRequirementInput, selected: readonly PlannerCandidate[][], provider: RouteProvider, timeoutMs?: number, allowBoundaryRepartition = false, fixedArrivals?: ReadonlyMap<string, number>, preferFullDays = false, preferences?: JourneyBalancePreferences) {
  const stops = selected.flat(), first = stops[0], last = stops.at(-1);
  const origin = requirement.journey?.origin?.confirmed ? requirement.journey.origin : null;
  const dayIndexOf = new Map<string, number>();
  const dayLastAnchors = new Map<number, { fromStop: PlannerCandidate; anchor: OvernightAnchorTown }>();
  selected.forEach((dayStops, dayIndex) => {
    for (const s of dayStops) dayIndexOf.set(s.id, dayIndex);
    if (dayIndex < selected.length - 1 && dayStops.length > 0) {
      const lastStop = dayStops.at(-1)!;
      const anchor = resolveOvernightAnchorTown(lastStop);
      if (anchor) dayLastAnchors.set(dayIndex, { fromStop: lastStop, anchor });
    }
  });
  const returnOnly = requirement.durationDays > 1 && selected.at(-1)?.length === 0 && !!selected.at(-2)?.length;
  const returnAnchor = returnOnly ? dayLastAnchors.get(selected.length - 2)?.anchor ?? null : null;

  const requests: Request[] = [];
  if (origin && first) requests.push({ kind: "OUTBOUND", from: origin, to: first, transport: requirement.transport });
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1]!;
    const curr = stops[i]!;
    const prevDay = dayIndexOf.get(prev.id) ?? 0;
    const currDay = dayIndexOf.get(curr.id) ?? 0;
    const prevAnchor = currDay > prevDay ? dayLastAnchors.get(prevDay)?.anchor ?? null : null;
    if (prevAnchor?.needsCheckinLeg && provider.coordinateRoute) {
      requests.push({
        kind: "MORNING_TRANSFER",
        pair: { from: prev, to: curr, transport: requirement.transport },
        originCoords: { latitude: prevAnchor.latitude, longitude: prevAnchor.longitude },
      });
    } else {
      requests.push({ kind: "TRANSFER", pair: { from: prev, to: curr, transport: requirement.transport } });
    }
  }
  if (origin && last) {
    // ADR-57 (D2): on RETURN_ONLY final days, depart from the fixed overnight town center (> 1 km from lastStop).
    const returnFrom = returnAnchor?.needsCheckinLeg ? { latitude: returnAnchor.latitude, longitude: returnAnchor.longitude } : last;
    requests.push({ kind: "RETURN", from: returnFrom, to: origin, transport: requirement.transport });
  }
  if (provider.coordinateRoute) {
    for (const [dayIndex, info] of dayLastAnchors.entries()) {
      if (requests.length >= 29) break;
      if (!info.anchor.needsCheckinLeg) continue;
      requests.push({
        kind: "CHECKIN",
        day: dayIndex + 1,
        fromDestinationId: info.fromStop.id,
        from: info.fromStop,
        to: { latitude: info.anchor.latitude, longitude: info.anchor.longitude },
        transport: requirement.transport,
      });
    }
  }
  const transfer = new Map<string, TravelLeg>();
  const checkinByFromId = new Map<string, JourneyRoute>();
  const evidence = await resolveBoundedRoutes(requests, async (request, signal): Promise<JourneyRoute> => {
    if (request.kind === "TRANSFER") {
      const parsed = travelLegSchema.safeParse(await provider.route(request.pair, signal));
      const leg = parsed.success && parsed.data.fromDestinationId === request.pair.from.id && parsed.data.toDestinationId === request.pair.to.id ? parsed.data : missingLeg(request.pair, "INVALID_RESPONSE");
      const { fromDestinationId: _from, toDestinationId: _to, ...route } = leg;
      return route;
    }
    if (!provider.coordinateRoute) return missing("NOT_CONFIGURED");
    if (request.kind === "MORNING_TRANSFER") {
      const parsed = journeyRouteSchema.safeParse(await provider.coordinateRoute({ from: request.originCoords, to: request.pair.to, transport: request.pair.transport }, signal));
      return parsed.success ? parsed.data : missing("INVALID_RESPONSE");
    }
    const parsed = journeyRouteSchema.safeParse(await provider.coordinateRoute(request, signal));
    return parsed.success ? parsed.data : missing("INVALID_RESPONSE");
  }, (_request, reason) => missing(reason), timeoutMs);
  requests.forEach((request, index) => {
    if (request.kind === "TRANSFER" || request.kind === "MORNING_TRANSFER") {
      transfer.set(request.pair.to.id, { fromDestinationId: request.pair.from.id, toDestinationId: request.pair.to.id, ...evidence[index]! });
    } else if (request.kind === "CHECKIN") {
      checkinByFromId.set(request.fromDestinationId, evidence[index]!);
    }
  });
  const outboundIndex = requests.findIndex(r => r.kind === "OUTBOUND");
  const returnIndex = requests.findIndex(r => r.kind === "RETURN");
  const outbound = outboundIndex >= 0 ? evidence[outboundIndex]! : missing("NOT_CONFIGURED");
  const returning = returnIndex >= 0 ? evidence[returnIndex]! : missing("NOT_CONFIGURED");
  const initialStays = buildOvernightStayAnchors(selected, checkinByFromId);
  const original = scheduleJourneyEvidence(requirement, selected, transfer, outbound, returning, fixedArrivals, initialStays);
  if (!allowBoundaryRepartition || selected.length < 2 || evidence.some((route, index) => requests[index]?.kind !== "CHECKIN" && route.status !== "VERIFIED")) return original;
  const partitions = [selected.map(day => [...day])];
  const cap = MAX_STOPS_PER_DAY;
  // Bounded alternative day boundaries on the SAME directed chain. No extra
  // routing, visit removal, mode/day-count change or lodging coordinates.
  const moveFirst = (days: PlannerCandidate[][]) => {
    if (!days[0]!.length || !days[1]!.length || days[0]!.length + days[1]!.length > cap) return null;
    return [[], [...days[0]!, ...days[1]!], ...days.slice(2)];
  };
  const moveLast = (days: PlannerCandidate[][]) => {
    if (!days.at(-1)!.length || !days.at(-2)!.length || days.at(-1)!.length + days.at(-2)!.length > cap) return null;
    return [...days.slice(0, -2), [...days.at(-2)!, ...days.at(-1)!], []];
  };
  if (!preferences?.forbidEmptyBoundaryDays) {
    const outboundDays = moveFirst(partitions[0]!);
    const returnDays = moveLast(partitions[0]!);
    if (outboundDays) partitions.push(outboundDays);
    if (returnDays) partitions.push(returnDays);
    if (outboundDays) { const both = moveLast(outboundDays); if (both) partitions.push(both); }
  }
  const balanced = requirement.journey?.departureMinute != null ? balanceJourneyDays(requirement, stops, transfer, outbound, returning, cap, preferences) : [];
  if (balanced.length) partitions.push(balanced);
  const score = (result: ReturnType<typeof scheduleJourneyEvidence>) => {
    const checked = validatePlannerDays(requirement, result.days, stops, result.travelOnlyDays);
    const unplannedStops = result.days.reduce(
      (sum, day) => sum + day.stops.filter(stop => stop.scheduleState !== "PLANNED").length,
      0,
    );
    return (result.check.status === "VIOLATION" ? 100 : result.check.status === "INSUFFICIENT_DATA" ? 10 : 0)
      + checked.checks.reduce((sum, check) => sum + (check.status === "VIOLATION" ? 100 : check.status === "INSUFFICIENT_DATA" ? 10 : 0), 0)
      + unplannedStops * 100
      + result.days.filter(day => day.journeyDayKind === "EMPTY").length * 100
      + result.days.filter(skippedLunch).length * LUNCH_SKIP_COST
      + journeyPreferenceScore(requirement, result.days, result.journeyPlan, preferences);
  };
  const compareLoad =
    preferFullDays
    || Boolean(requirement.journey?.outboundDepartPriorEvening)
    || Boolean(preferences?.gentleFamily || preferences?.relaxSpreadAndPullReturn);
  let best = original, bestScore = score(original), bestIdle = idleBeforeLastDay(requirement, original.days, original.journeyPlan, preferences);
  for (const partition of partitions.slice(1)) {
    const result = scheduleJourneyEvidence(requirement, partition, transfer, outbound, returning, undefined, buildOvernightStayAnchors(partition, checkinByFromId));
    const resultScore = score(result), resultIdle = idleBeforeLastDay(requirement, result.days, result.journeyPlan, preferences);
    if (resultScore < bestScore || (compareLoad && resultScore === bestScore && resultIdle < bestIdle)) { best = result; bestScore = resultScore; bestIdle = resultIdle; }
  }
  return best;
}

/** Squared so one empty afternoon costs more than several short gaps. The last day is free: leaving early helps the return. */
const idleCost = (requirement: TripRequirementInput, endMinute: number) => Math.max(0, dayEndMinute(requirement) - endMinute) ** 2;
/** ADR-55: a night should end near a town with lodging. Same squared scale as idleCost: 3 idle minutes per minute beyond 20. */
export function townCost(requirement: TripRequirementInput, stop: { latitude: number; longitude: number }): number {
  const minutes = Math.min(...Object.values(OVERNIGHT_TOWN_CENTERS).map(town => estimateSeconds(stop, town, requirement.transport) / 60));
  return (Math.max(0, minutes - 20) * 3) ** 2;
}
function idleBeforeLastDay(requirement: TripRequirementInput, days: readonly PlannerDay[], plan: JourneyPlan, preferences?: JourneyBalancePreferences): number {
  const farOrigin = isFarOrigin(requirement);
  let total = days.slice(0, -1).reduce((sum, day, dayIndex) => {
    const last = day.stops.at(-1);
    const skipDay1OutboundIdle = Boolean(preferences?.gentleFamily && farOrigin && days.length >= 3 && dayIndex === 0 && !last && !preferences.explicitOvernightDays?.has(0));
    const end = last?.departureMinute ?? (day.day === 1 && !skipDay1OutboundIdle ? plan.legs.find(leg => leg.kind === "OUTBOUND")?.endMinute : null);
    const night = softNightPenalty(requirement, dayIndex, days.length, last?.destination ?? null, preferences);
    return (end == null ? sum : sum + idleCost(requirement, end)) + (last ? townCost(requirement, last.destination) : 0) + night.load;
  }, 0);
  if (preferences?.relaxSpreadAndPullReturn) {
    const returnEnd = plan.legs.find(leg => leg.kind === "RETURN")?.endMinute;
    if (returnEnd != null) total += Math.max(0, returnEnd - 720) ** 2;
  }
  return total;
}

/**
 * Best day boundaries for the SAME chain, all routes verified. Driving and clocks
 * restart each day, so each (day, offset) can be costed alone. Costs mirror planJourney's score.
 */
/** Half an unscheduled stop: a split that keeps lunch wins, but a day that only fits without lunch is still allowed. */
const LUNCH_SKIP_COST = 50;

function balanceJourneyDays(requirement: TripRequirementInput, stops: readonly PlannerCandidate[], transfer: ReadonlyMap<string, TravelLeg>, outbound: JourneyRoute, returning: JourneyRoute, cap: number, preferences?: JourneyBalancePreferences): PlannerCandidate[][] {
  const dayCount = requirement.durationDays, journey = requirement.journey!;
  const farOrigin = isFarOrigin(requirement);
  const relaxMode = Boolean(preferences?.relaxSpreadAndPullReturn);
  const returnMinutes = (start: number, driven: number) => start + Math.ceil(returning.durationSeconds! / 60) + driveWithRest(returning.durationSeconds!, driven, restProfileOf(requirement)).restMinutes;
  const returnCost = (end: number) => returnExcessCost(end);
  const costOfDay = (dayIndex: number, offset: number, count: number) => {
    const isLast = dayIndex === dayCount - 1;
    if (!count) {
      if (preferences?.forbidEmptyBoundaryDays) return { cost: 100, load: 0 };
      if (dayIndex === 0 && offset === 0) {
        const arrival = journey.departureMinute! + Math.ceil(outbound.durationSeconds! / 60) + driveWithRest(outbound.durationSeconds!, 0, restProfileOf(requirement)).restMinutes;
        const skipIdle = Boolean(preferences?.gentleFamily && farOrigin && dayCount >= 3 && !preferences.explicitOvernightDays?.has(0));
        return { cost: 0, load: isLast || skipIdle ? 0 : idleCost(requirement, arrival) };
      }
      if (!isLast || offset !== stops.length) return { cost: 100, load: 0 };
      if (journey.returnDepartureMinute == null) return { cost: 10, load: 0 };
      const returnEnd = returnMinutes(journey.returnDepartureMinute, 0);
      return {
        cost: returnCost(returnEnd),
        load: relaxMode ? Math.max(0, returnEnd - 720) ** 2 : 0,
      };
    }
    const today = stops.slice(offset, offset + count), restBefore = new Map<string, number>();
    let driven = 0, start: number | undefined;
    for (const stop of today) {
      if (stop === stops[0]) {
        restBefore.set(stop.id, 0);
        if (dayIndex === 0) {
          const drive = driveWithRest(outbound.durationSeconds!, 0, restProfileOf(requirement));
          const arrival = journey.departureMinute! + Math.ceil(outbound.durationSeconds! / 60) + drive.restMinutes;
          start = effectiveDay1StartAfterOutbound(requirement, arrival);
          driven = journey.outboundDepartPriorEvening && arrival >= 1440 ? 0 : drive.accumulatedSeconds;
        }
      } else {
        const drive = driveWithRest(transfer.get(stop.id)!.durationSeconds!, driven, restProfileOf(requirement));
        restBefore.set(stop.id, drive.restMinutes);
        driven = drive.accumulatedSeconds;
      }
      driven = afterVisitDriving(driven, visitDuration(stop)!);
    }
    const scheduledDay = schedulePlannerDays({ ...requirement, startDate: dateForDay(requirement.startDate, dayIndex) }, [today], transfer, { starts: new Map(start === undefined ? [] : [[1, start]]), restBefore }, dayIndex)[0]!;
    const scheduled = scheduledDay.stops;
    const departure = scheduled.at(-1)!.departureMinute;
    const night = isLast ? { cost: 0, load: 0 } : softNightPenalty(requirement, dayIndex, dayCount, today.at(-1)!, preferences);
    const returnEnd = isLast && departure !== null ? returnMinutes(departure, driven) : null;
    return {
      cost: scheduled.filter(stop => stop.scheduleState !== "PLANNED").length * 100 + (skippedLunch(scheduledDay) ? LUNCH_SKIP_COST : 0) + (returnEnd !== null ? returnCost(returnEnd) : 0) + night.cost,
      load: isLast
        ? (relaxMode && returnEnd !== null ? Math.max(0, returnEnd - 720) ** 2 : 0)
        : (departure === null ? 0 : idleCost(requirement, departure) + townCost(requirement, today.at(-1)!)) + night.load,
    };
  };
  type Plan = { days: PlannerCandidate[][]; cost: number; load: number };
  const memo = new Map<string, Plan | null>();
  const solve = (dayIndex: number, offset: number): Plan | null => {
    if (dayIndex === dayCount) return offset === stops.length ? { days: [], cost: 0, load: 0 } : null;
    const key = `${dayIndex}:${offset}`;
    if (memo.has(key)) return memo.get(key)!;
    let best: Plan | null = null;
    for (let count = Math.min(cap, stops.length - offset); count >= 0; count--) {
      const rest = solve(dayIndex + 1, offset + count);
      if (!rest) continue;
      const day = costOfDay(dayIndex, offset, count);
      const plan = { days: [stops.slice(offset, offset + count), ...rest.days], cost: day.cost + rest.cost, load: day.load + rest.load };
      if (!best || plan.cost < best.cost || (plan.cost === best.cost && plan.load < best.load)) best = plan;
    }
    memo.set(key, best);
    return best;
  };
  return solve(0, 0)?.days ?? [];
}

const PRIOR_EVENING_SELF_DRIVE_PREP_MINUTES = 90;

function effectiveDay1StartAfterOutbound(
  requirement: TripRequirementInput,
  outboundArrival: number,
): number {
  if (requirement.journey?.outboundDepartPriorEvening && outboundArrival >= 1440) {
    const morningArrivalOnDay1 = outboundArrival - 1440;
    const readyAt = Math.max(
      morningDepartureMinute(requirement, 0),
      morningArrivalOnDay1 + PRIOR_EVENING_SELF_DRIVE_PREP_MINUTES,
    );
    return firstDayVisitStart(requirement, readyAt);
  }
  return firstDayVisitStart(requirement, outboundArrival);
}

/**
 * Form planning only, where every stop was auto-selected: when no day boundaries
 * can fit the chain, drop stops until it fits. Never used for Assistant must-visits.
 */
export async function planJourneyFittingStops(requirement: TripRequirementInput, selected: readonly PlannerCandidate[][], provider: RouteProvider, timeoutMs = ROUTING_DEADLINE_MS) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>) => { if (!cache.has(key)) cache.set(key, load()); return cache.get(key) as Promise<T>; };
  const reused: RouteProvider = {
    route: (pair, signal) => once(`${pair.from.id}>${pair.to.id}`, () => provider.route(pair, signal)),
    ...(provider.coordinateRoute ? { coordinateRoute: (pair: CoordinateRoutePair, signal: AbortSignal) => once(`${pair.from.latitude},${pair.from.longitude}>${pair.to.latitude},${pair.to.longitude}`, () => provider.coordinateRoute!(pair, signal)) } : {}),
  };
  const usable = (result: Awaited<ReturnType<typeof planJourney>>, stops: readonly PlannerCandidate[]) => result.check.status !== "VIOLATION" && validatePlannerDays(requirement, result.days, stops, result.travelOnlyDays).checks.every(check => check.status !== "VIOLATION");
  const verified = (result: Awaited<ReturnType<typeof planJourney>>) => result.journeyPlan.legs.every(leg => leg.route.status === "VERIFIED");
  const deadline = Date.now() + timeoutMs;
  const chain = selected.flat();
  const plan = (kept: ReadonlySet<PlannerCandidate>) => planJourney(requirement, selected.map(day => day.filter(stop => kept.has(stop))), reused, Math.max(1, deadline - Date.now()), true, undefined, true);
  const fits = (result: Awaited<ReturnType<typeof planJourney>>, kept: ReadonlySet<PlannerCandidate>) => usable(result, chain.filter(stop => kept.has(stop)));
  const original = await plan(new Set(chain));
  if (fits(original, new Set(chain)) || !verified(original)) return { ...original, selected: chain, reduced: false };
  const kept = new Set(chain), dropped: PlannerCandidate[] = [];
  let best: Awaited<ReturnType<typeof planJourney>> | null = null;
  while (kept.size > 1 && Date.now() < deadline) {
    // Well-known stops go last, whatever their place in the chain.
    const remaining = chain.filter(stop => kept.has(stop));
    const drop = remaining.findLast(stop => !isFeaturedDestination(stop)) ?? remaining.at(-1)!;
    kept.delete(drop); dropped.push(drop);
    const result = await plan(kept);
    if (!verified(result)) break;
    if (fits(result, kept)) { best = result; break; }
  }
  if (!best) return { ...original, selected: chain, reduced: false };
  // Dropping is one-way, so an earlier drop may have been unnecessary. Well-known stops were dropped last, so they retry first.
  for (const stop of dropped.reverse().slice(1)) {
    if (Date.now() >= deadline) break;
    kept.add(stop);
    const result = await plan(kept);
    if (verified(result) && fits(result, kept) && result.check.status === best.check.status) best = result;
    else kept.delete(stop);
  }
  return { ...best, selected: chain.filter(stop => kept.has(stop)), reduced: kept.size < chain.length };
}

/** Owner-approved 2026-11-07. Advisory only: long days are allowed, never silently so. The chat still plans far self-drive days with it. */
export const DAILY_DRIVING_WARNING_HOURS: Record<TripRequirementInput["transport"], number> = { CAR: 8, MOTORCYCLE: 6 };
export function journeyDrivingWarnings(requirement: TripRequirementInput, days: readonly PlannerDay[]): PlannerResult["warnings"] {
  const hours = DAILY_DRIVING_WARNING_HOURS[requirement.transport];
  return days.filter(day => (day.travelSeconds ?? 0) > hours * 3600).map(day => ({
    code: "LONG_DRIVING_DAY", day: day.day, destinationId: null,
    message: `Ngày ${day.day} chạy xe khoảng ${Math.round(day.travelSeconds! / 360) / 10} giờ, vượt mức ${hours} giờ nên cân nhắc. Hãy thêm ngày hoặc bớt điểm.`
  }));
}

export function scheduleJourneyEvidence(requirement: TripRequirementInput, selected: readonly PlannerCandidate[][], transfer: ReadonlyMap<string, TravelLeg>, outbound: JourneyRoute, returning: JourneyRoute, fixedArrivals?: ReadonlyMap<string, number>, overnightStays?: readonly OvernightStayAnchor[]) {
  const stops = selected.flat(), first = stops[0], last = stops.at(-1);
  const outboundOnly = requirement.durationDays > 1 && selected[0]?.length === 0 && !!selected[1]?.length;
  const returnOnly = requirement.durationDays > 1 && selected.at(-1)?.length === 0 && !!selected.at(-2)?.length;
  const travelOnlyDays = new Set<number>([...(outboundOnly ? [1] : []), ...(returnOnly ? [requirement.durationDays] : [])]);
  const starts = new Map<number, number | null>();
  const restBefore = new Map<string, number | null>();
  const rests = new Map<string, number | null>();
  const departure = requirement.journey?.departureMinute ?? null;
  const outboundRest = outbound.status === "VERIFIED" ? driveWithRest(outbound.durationSeconds!, 0, restProfileOf(requirement)).restMinutes : null;
  let accumulated: number | null = 0;
  for (const [dayIndex, day] of selected.entries()) {
    if (dayIndex > 0) accumulated = 0;
    for (const stop of day) {
      if (stop === first && outboundOnly) {
        restBefore.set(stop.id, 0);
        rests.set(stop.id, outboundRest);
        accumulated = 0;
        continue;
      }
      const route = stop === first ? outbound : transfer.get(stop.id);
      if (!route || route.status !== "VERIFIED" || accumulated === null) { accumulated = null; restBefore.set(stop.id, null); rests.set(stop.id, null); }
      else {
        const calculated = driveWithRest(route.durationSeconds!, accumulated, restProfileOf(requirement));
        accumulated = calculated.accumulatedSeconds;
        restBefore.set(stop.id, stop === first ? 0 : calculated.restMinutes);
        rests.set(stop.id, calculated.restMinutes);
      }
      accumulated = accumulated === null ? visitDuration(stop)! >= 15 ? 0 : null : afterVisitDriving(accumulated, visitDuration(stop)!);
    }
  }
  const outboundArrival = departure === null || outbound.status !== "VERIFIED" ? null : departure + Math.ceil(outbound.durationSeconds! / 60) + (rests.get(first?.id ?? "") ?? 0);
  starts.set(1, outboundArrival === null ? null : effectiveDay1StartAfterOutbound(requirement, outboundArrival));
  const days = schedulePlannerDays(requirement, selected, transfer, { starts, restBefore, fixedArrivals });
  if (returnOnly) accumulated = 0;
  const returnRest = returning.status === "VERIFIED" && accumulated !== null ? driveWithRest(returning.durationSeconds!, accumulated, restProfileOf(requirement)).restMinutes : null;
  const finalStop = days.flatMap(day => day.stops).at(-1);
  const returnStart = returnOnly ? requirement.journey?.returnDepartureMinute ?? null : finalStop?.departureMinute ?? null;
  const returnEnd = returnStart === null || returning.status !== "VERIFIED" || returnRest === null ? null : returnStart + Math.ceil(returning.durationSeconds! / 60) + returnRest;
  const legs: JourneyPlan["legs"] = [];
  if (first) legs.push({
    kind: "OUTBOUND", day: 1, from: { kind: "ORIGIN" }, to: { kind: "ATTRACTION", destinationId: first.id }, route: outbound,
    startMinute: departure, endMinute: outboundArrival, restMinutes: rests.get(first.id) ?? null
  });
  for (const [index, current] of stops.entries()) {
    if (index === 0) continue;
    const previous = stops[index - 1]!;
    const day = days.find(day => day.stops.some(stop => stop.destination.id === current.id))!;
    const previousStop = days.flatMap(day => day.stops).find(stop => stop.destination.id === previous.id)!;
    const sameDay = day.stops.some(stop => stop.destination.id === previous.id);
    const route = transfer.get(current.id)!;
    const rest = rests.get(current.id) ?? null;
    // A day's first drive starts at 07:30, or earlier when the (saved) arrival needs it; never before 06:00.
    const arrival = day.stops.find(stop => stop.destination.id === current.id)?.arrivalMinute ?? null;
    const latest = arrival === null || route.status !== "VERIFIED" || rest === null ? morningDepartureMinute(requirement, day.day - 1) : arrival - Math.ceil(route.durationSeconds! / 60) - rest;
    const start = sameDay ? previousStop.departureMinute : Math.max(earliestDepartureMinute(requirement, day.day - 1), Math.min(morningDepartureMinute(requirement, day.day - 1), latest));
    legs.push({
      kind: "TRANSFER", day: day.day, from: { kind: "ATTRACTION", destinationId: previous.id }, to: { kind: "ATTRACTION", destinationId: current.id },
      route: { status: route.status, reason: route.reason, durationSeconds: route.durationSeconds, distanceMeters: route.distanceMeters, provider: route.provider, ...(route.geometry ? { geometry: route.geometry } : {}) },
      startMinute: start, endMinute: start === null || route.status !== "VERIFIED" || rest === null ? null : start + Math.ceil(route.durationSeconds! / 60) + rest, restMinutes: rest
    });
  }
  if (last) legs.push({ kind: "RETURN", day: requirement.durationDays, from: { kind: "ATTRACTION", destinationId: last.id }, to: { kind: "ORIGIN" }, route: returning, startMinute: returnStart, endMinute: returnEnd, restMinutes: returnRest });
  const complete = legs.length > 0 && legs.every(leg => leg.route.status === "VERIFIED" && leg.restMinutes !== null);
  const journeyPlan: JourneyPlan = {
    policy: restPolicyOf(requirement),
    legs,
    totals: {
      drivingSeconds: complete ? legs.reduce((sum, leg) => sum + leg.route.durationSeconds!, 0) : null,
      restMinutes: complete ? legs.reduce((sum, leg) => sum + leg.restMinutes!, 0) : null,
      distanceMeters: complete ? legs.reduce((sum, leg) => sum + leg.route.distanceMeters!, 0) : null,
    },
    ...(overnightStays && overnightStays.length > 0 ? { overnightStays: [...overnightStays] } : {}),
  };
  // Per-day travel totals include origin legs exactly once; unknown is never zero.
  for (const day of days) {
    day.journeyDayKind = day.stops.length ? "VISITS" : outboundOnly && day.day === 1 ? "OUTBOUND_ONLY" : returnOnly && day.day === requirement.durationDays ? "RETURN_ONLY" : "EMPTY";
    const own = legs.filter(leg => leg.day === day.day);
    const known = (own.length > 0 || day.stops.length > 0) && own.every(leg => leg.route.status === "VERIFIED");
    day.distanceMeters = known ? own.reduce((sum, leg) => sum + leg.route.distanceMeters!, 0) : null;
    day.travelSeconds = known ? own.reduce((sum, leg) => sum + leg.route.durationSeconds!, 0) : null;
  }
  const findings: PlannerCheck["issues"] = [];
  const warnings: import("../trip-planner/planner-contract").PlannerResult["warnings"] = [];
  let violation = false;
  const add = (code: string, message: string, day: number | null = null) => findings.push({ code, message, day, destinationId: null });
  if (missingJourneyFields(requirement.journey, returnOnly).length) add("JOURNEY_INPUT_MISSING", "Cần xác nhận nơi xuất phát và giờ đi/về để kiểm tra toàn hành trình.");
  for (const leg of legs) {
    if (leg.route.status !== "VERIFIED") add("JOURNEY_ROUTE_UNKNOWN", "Chưa có đủ dữ liệu định tuyến cho chặng bắt buộc.", leg.day);
    if (leg.endMinute !== null && leg.endMinute >= 1440) {
      // ADR-65: on a clock the traveler chose, late driving is their call: warn, never block. System clocks stay a violation.
      const chosen = requirement.journey?.travelerClocks ?? [];
      if ((chosen.includes("DEPARTURE") && leg.day === 1) || (chosen.includes("RETURN") && leg.kind === "RETURN")) {
        const isPriorEveningOutbound = leg.kind === "OUTBOUND" && Boolean(requirement.journey?.outboundDepartPriorEvening);
        warnings.push({
          code: TRAVELER_CLOCK_LATE_DRIVING_CODE,
          day: leg.day,
          destinationId: null,
          message: isPriorEveningOutbound
            ? "Cảnh báo an toàn lái xe xuyên đêm: tự lái từ tối hôm trước kéo qua nửa đêm tới rạng sáng Ngày 1 có nguy cơ mệt mỏi, hạn chế tầm nhìn và sương mù đường đèo. Nên cân nhắc đổi sang xe khách đêm hoặc đi sáng sớm."
            : `Với giờ bạn chọn, chặng ${leg.kind === "RETURN" ? "về" : "di chuyển"} Ngày ${leg.day} kéo qua nửa đêm (lái xe ban đêm, nhất là đường đèo). Nên cân nhắc đi sớm hơn hoặc nghỉ lại một đêm.`,
        });
      } else { violation = true; add("OVERNIGHT_DRIVING_UNSUPPORTED", "Chặng di chuyển kéo sang ngày tiếp theo, ngoài phạm vi hỗ trợ.", leg.day); }
    }
  }
  const timingCheck = validateJourneyTiming(requirement, days, journeyPlan);
  findings.push(...timingCheck.issues);
  if (timingCheck.status === "VIOLATION") violation = true;
  // ADR-63: the desired return clock is gone; the return card only shows the arrival clock. Past-midnight driving stays a violation above.
  if (!stops.length) { violation = true; add("NO_SIGHTSEEING_TIME", "Phương án chưa có lượt tham quan; cần điều chỉnh nhu cầu."); }
  const check: PlannerCheck = { key: "TRAVEL_TIME", status: violation ? "VIOLATION" : findings.length ? "INSUFFICIENT_DATA" : "PASS", issues: findings };
  return { days, journeyPlan, check, travelOnlyDays, warnings };
}

/** Independent deterministic check of schedule/rest against route evidence. */
export function validateJourneyTiming(requirement: TripRequirementInput, days: readonly import("../trip-planner/planner-contract").PlannerDay[], plan: JourneyPlan): PlannerCheck {
  const issues: PlannerCheck["issues"] = [];
  let status: PlannerCheck["status"] = "PASS";
  let driving: number | null = 0, priorDay = 0;
  const visits = new Map(days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop] as const)));
  const add = (code: string, day: number, violation = false) => {
    if (violation || status === "PASS") status = violation ? "VIOLATION" : "INSUFFICIENT_DATA";
    issues.push({ code, day, destinationId: null, message: violation ? "Thời gian chặng hoặc nghỉ dự kiến chưa khớp bằng chứng định tuyến." : "Chưa đủ dữ liệu để kiểm tra thời gian chặng và nghỉ dự kiến." });
  };
  for (const leg of plan.legs) {
    if (leg.day !== priorDay) { driving = 0; priorDay = leg.day; }
    if (leg.from.kind === "ATTRACTION") {
      const visit = visits.get(leg.from.destinationId);
      if (visit && visit.visitDurationMinutes >= 15) driving = 0;
    }
    if (leg.route.status !== "VERIFIED" || driving === null) { driving = null; add("JOURNEY_REST_UNKNOWN", leg.day); continue; }
    const expected = driveWithRest(leg.route.durationSeconds!, driving, restProfileOf(requirement));
    driving = expected.accumulatedSeconds;
    if (leg.restMinutes !== expected.restMinutes) add("JOURNEY_REST_MISMATCH", leg.day, true);
    if (leg.startMinute === null || leg.endMinute === null) { add("JOURNEY_CLOCK_UNKNOWN", leg.day); continue; }
    if (leg.endMinute !== leg.startMinute + Math.ceil(leg.route.durationSeconds! / 60) + expected.restMinutes) add("JOURNEY_TRAVEL_TIME_MISMATCH", leg.day, true);
    if (leg.to.kind === "ATTRACTION") {
      const visit = visits.get(leg.to.destinationId);
      const visitDay = days.find(day => day.stops.some(stop => stop.destination.id === (leg.to.kind === "ATTRACTION" ? leg.to.destinationId : "")));
      const effectiveLegEndOnVisitDay =
        leg.kind === "OUTBOUND" && requirement.journey?.outboundDepartPriorEvening && leg.endMinute >= 1440
          ? leg.endMinute - 1440
          : leg.endMinute;
      if (visitDay?.day === leg.day && visit?.arrivalMinute != null && visit.arrivalMinute < effectiveLegEndOnVisitDay) add("JOURNEY_ARRIVAL_TOO_EARLY", leg.day, true);
    }
  }
  return { key: "TRAVEL_TIME", status, issues };
}

function mergeJourneyChecks(
  requirement: TripRequirementInput,
  journey: Awaited<ReturnType<typeof planJourney>>,
  selectedStops: readonly PlannerCandidate[],
) {
  const { checks, stopStatuses } = validatePlannerDays(requirement, journey.days, selectedStops, journey.travelOnlyDays);
  const travel = checks.find(check => check.key === "TRAVEL_TIME")!;
  if (journey.check.status === "VIOLATION" || travel.status === "PASS") travel.status = journey.check.status;
  travel.issues.push(...journey.check.issues);
  return {
    scheduled: journey.days,
    checks,
    stopStatuses,
    totalTravelSeconds: journey.journeyPlan.legs.reduce((sum, leg) => sum + (leg.route.durationSeconds ?? 0), 0),
  };
}

/**
 * Applies soft weather & sun-time preferences to a `journey` itinerary within
 * outbound/return bounds, detour cap, and Validator invariants.
 */
export async function optimizeJourneyForWeather(input: {
  requirement: TripRequirementInput;
  baselineJourney: Awaited<ReturnType<typeof planJourney>>;
  selectedByDay: readonly PlannerCandidate[][];
  provider: RouteProvider;
  timeoutMs?: number;
  allowBoundaryRepartition?: boolean;
  fixedArrivals?: ReadonlyMap<string, number>;
  preferFullDays?: boolean;
  forecast?: ForecastOptions;
  allowedDayIndices?: readonly number[];
  lockedStopIds?: ReadonlySet<string>;
  journeyPreferences?: JourneyBalancePreferences;
}) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>) => {
    if (!cache.has(key)) cache.set(key, load());
    return cache.get(key) as Promise<T>;
  };
  const cachedProvider: RouteProvider = {
    route: (pair, signal) => once(`${pair.from.id}>${pair.to.id}`, () => input.provider.route(pair, signal)),
    ...(input.provider.coordinateRoute
      ? { coordinateRoute: (pair: CoordinateRoutePair, signal: AbortSignal) => once(`${pair.from.latitude},${pair.from.longitude}>${pair.to.latitude},${pair.to.longitude}`, () => input.provider.coordinateRoute!(pair, signal)) }
      : {}),
  };

  let latestJourney = input.baselineJourney;
  const candidateJourneys = new Map<string, Awaited<ReturnType<typeof planJourney>>>();
  const keyOf = (days: readonly PlannerCandidate[][]) => days.map(d => d.map(s => s.id).join(",")).join("|");
  candidateJourneys.set(keyOf(input.selectedByDay), input.baselineJourney);

  const baselineEval = mergeJourneyChecks(input.requirement, input.baselineJourney, input.selectedByDay.flat());
  const opt = await optimizeScheduleForWeather({
    requirement: input.requirement,
    baselineDays: input.selectedByDay,
    baseline: baselineEval,
    forecast: input.forecast,
    allowedDayIndices: input.allowedDayIndices,
    lockedStopIds: input.lockedStopIds,
    scheduleAndValidate: async candidateDays => {
      const journey = await planJourney(
        input.requirement,
        candidateDays,
        cachedProvider,
        input.timeoutMs,
        input.allowBoundaryRepartition ?? false,
        input.fixedArrivals,
        input.preferFullDays ?? false,
        input.journeyPreferences,
      );
      candidateJourneys.set(keyOf(candidateDays), journey);
      return mergeJourneyChecks(input.requirement, journey, candidateDays.flat());
    },
  });

  if (opt.adjusted) {
    latestJourney = candidateJourneys.get(keyOf(opt.days)) ?? latestJourney;
  }

  return {
    adjusted: opt.adjusted,
    days: opt.evaluated.scheduled,
    checks: opt.evaluated.checks,
    stopStatuses: opt.evaluated.stopStatuses,
    journeyPlan: latestJourney.journeyPlan,
    selected: opt.days.flat(),
    warnings: latestJourney.warnings ?? [],
  };
}
