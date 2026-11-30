import { validatePlannerDays } from "../trip-planner/planner-validator";
import { PLANNING_WINDOW } from "../trip-planner/planner-engine";
import type { PlannerCheck } from "../trip-planner/planner-contract";
import type { CoordinateRoutePair, RouteProvider } from "../trip-planner/planner-routes";
import {
  tripRequirementInputSchema,
  type TripPace,
  type TripRequirementInput,
  type TripTransport,
} from "../trip-requirement/trip-requirement-contract";
import {
  buildAccessLeg,
  sameAccessPlace,
} from "../tripsage-chat/tripsage-access-leg";
import { TRIP_HUBS } from "../tripsage-chat/trip-hubs";
import { driveWithRest, type RestMode } from "./rest-policy";
import { planJourney } from "./journey-planner";
import type { JourneyRoute } from "./journey-route-contract";
import {
  SYSTEM_SCHEDULED_DEFAULTS,
  haGiangCityHubOrigin,
  isNearHaGiangHub,
  type OriginSelection,
  type TripJourney,
  type WayToHaGiang,
} from "./trip-origin-contract";
export { isNearHaGiangHub };
import {
  minuteToHHMM,
  selectReturnCoachDeparture,
  type CoachLegSummary,
  type OwnVehicleLegSummary,
  type SystemPlannerWarning,
  type SystemScheduledPlanResult,
  type SystemScheduledSourceDay,
} from "./system-scheduled-contract";

export {
  minuteToHHMM,
  selectReturnCoachDeparture,
  type CoachLegSummary,
  type OwnVehicleLegSummary,
  type SystemPlannerWarning,
  type SystemScheduledPlanResult,
  type SystemScheduledSourceDay,
};

const DEFAULT_ROUTE_TIMEOUT_MS = 10_000;

function addIsoDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function buildWindowDays(sourceDays: readonly SystemScheduledSourceDay[], dayOffset: number) {
  return sourceDays
    .map((day, index) => ({
      day: index + 1 + dayOffset,
      ...(day.startMinute !== null ? { startMinute: day.startMinute } : {}),
      ...(day.endMinute !== null ? { endMinute: day.endMinute } : {}),
    }))
    .filter(item => item.startMinute !== undefined || item.endMinute !== undefined);
}

function buildRequirement(input: {
  startDate: string;
  transport: TripTransport;
  pace: TripPace;
  restMode?: RestMode;
  sourceDays: readonly SystemScheduledSourceDay[];
  dayOffset: number;
  returnDayAdded: boolean;
  journey: TripJourney;
}): TripRequirementInput {
  const days = buildWindowDays(input.sourceDays, input.dayOffset);
  return tripRequirementInputSchema.parse({
    startDate: input.startDate,
    durationDays: input.sourceDays.length + input.dayOffset + (input.returnDayAdded ? 1 : 0),
    transport: input.transport,
    pace: input.pace,
    journey: input.journey,
    ...(input.restMode ? { restMode: input.restMode } : {}),
    ...(days.length
      ? { dayRhythm: { lunchMinutes: 60, dayEndMinute: input.pace === "RELAXED" ? 1020 : 1080, days } }
      : {}),
  });
}

async function resolveCoordinateRoute(
  provider: RouteProvider,
  pair: CoordinateRoutePair,
  timeoutMs: number,
): Promise<JourneyRoute> {
  if (!provider.coordinateRoute) {
    return { status: "INSUFFICIENT_DATA", reason: "NOT_CONFIGURED", durationSeconds: null, distanceMeters: null, provider: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await provider.coordinateRoute(pair, controller.signal);
  } catch {
    return { status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", durationSeconds: null, distanceMeters: null, provider: null };
  } finally {
    clearTimeout(timer);
  }
}

function withCoordinateCache(provider: RouteProvider): RouteProvider {
  const transferCache = new Map<string, ReturnType<RouteProvider["route"]>>();
  const coordCache = new Map<string, Promise<JourneyRoute>>();
  return {
    route(pair, signal) {
      const key = `${pair.from.id}>${pair.to.id}:${pair.transport}`;
      if (!transferCache.has(key)) transferCache.set(key, provider.route(pair, signal));
      return transferCache.get(key)!;
    },
    ...(provider.coordinateRoute
      ? {
          coordinateRoute(pair, signal) {
            const key = `${pair.from.latitude.toFixed(6)},${pair.from.longitude.toFixed(6)}>${pair.to.latitude.toFixed(6)},${pair.to.longitude.toFixed(6)}:${pair.transport}`;
            if (!coordCache.has(key)) coordCache.set(key, provider.coordinateRoute!(pair, signal));
            return coordCache.get(key)!;
          },
        }
      : {}),
  };
}

/** Earliest departure from TP Hà Giang hub that reaches Day 1's first stop on time after the 04:30 sleeper coach. */
export async function computeCoachHubDepartMinute(input: {
  firstStop: { latitude: number; longitude: number } | null | undefined;
  day1TargetStart?: number | null;
  transport: TripTransport;
  provider: RouteProvider;
  timeoutMs?: number;
  /** ADR-65: hub arrival of the coach the traveler chose; defaults to the 04:30 sleeper coach. */
  coachArriveMinute?: number;
}): Promise<number> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const coachArrive = input.coachArriveMinute ?? SYSTEM_SCHEDULED_DEFAULTS.coachOutboundArriveMinute;
  const day1TargetStart = Math.max(input.day1TargetStart ?? PLANNING_WINDOW.startMinute, input.coachArriveMinute ?? 0);
  const earliestAfterCoach = day1TargetStart <= 315 ? coachArrive : coachArrive + 15;
  let hubDepartMinute = day1TargetStart <= 315
    ? coachArrive
    : Math.max(earliestAfterCoach, day1TargetStart - 60);

  if (input.firstStop) {
    const outbound = await resolveCoordinateRoute(
      input.provider,
      { from: haGiangCityHubOrigin(), to: input.firstStop, transport: input.transport },
      timeoutMs,
    );
    if (outbound.status === "VERIFIED" && outbound.durationSeconds != null) {
      const driveMinutes = Math.max(1, Math.ceil(outbound.durationSeconds / 60));
      const { restMinutes } = driveWithRest(outbound.durationSeconds, 0, input.transport);
      const totalOutbound = driveMinutes + restMinutes;
      const ideal = Math.floor((day1TargetStart - totalOutbound) / 5) * 5;
      hubDepartMinute = Math.max(earliestAfterCoach, ideal);
    }
  }
  return hubDepartMinute;
}

/**
 * ADR-65: the outbound coach for a traveler clock. From 18:00 it is a night coach arriving on Day 1 morning; earlier it is
 * a day coach leaving on Day 1 and arriving the same day. Coach clocks are estimates (no timetable in the repository).
 */
export function coachOutboundFor(chosenDepartMinute: number | null | undefined): { departMinute: number; arriveMinute: number; overnight: boolean } {
  const departMinute = chosenDepartMinute ?? SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDepartMinute;
  const overnight = departMinute >= 18 * 60;
  const arrive = departMinute + SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes;
  return { departMinute, arriveMinute: overnight ? arrive % 1440 : Math.min(arrive, 1439), overnight };
}

/** ADR-65: the return coach at the traveler's clock; before 12:00 it is the next morning's coach. */
export function chosenReturnCoach(departMinute: number): { departMinute: number; nextMorning: boolean; label: string } {
  const nextMorning = departMinute < 12 * 60;
  return { departMinute, nextMorning, label: nextMorning ? `Sáng hôm sau (${minuteToHHMM(departMinute)})` : `${departMinute >= 18 * 60 ? "Tối" : "Chiều"} ${minuteToHHMM(departMinute)}` };
}

/** Builds estimated sleeper-coach AccessLeg + return schedule from TP Hà Giang hub arrival time. */
export function buildCoachReturnAndAccessLeg(input: {
  homeOrigin: OriginSelection;
  isSampleOrigin?: boolean;
  startDate: string;
  sightseeingDays: number;
  arrivalAtHubMinute: number | null;
  travelers?: number;
  /** ADR-65: coach clocks the traveler chose (estimated); unset keeps the system schedule. */
  chosenOutboundDepartMinute?: number | null;
  chosenReturnDepartMinute?: number | null;
}): { coach: CoachLegSummary; accessLeg: ReturnType<typeof buildAccessLeg> } {
  const returnSelection = input.chosenReturnDepartMinute != null
    ? chosenReturnCoach(input.chosenReturnDepartMinute)
    : selectReturnCoachDeparture(input.arrivalAtHubMinute);
  const outbound = coachOutboundFor(input.chosenOutboundDepartMinute);
  const lastSightseeingDate = addIsoDays(input.startDate, Math.max(0, input.sightseeingDays - 1));
  const returnDepartDate = returnSelection.departMinute != null
    ? returnSelection.nextMorning ? addIsoDays(lastSightseeingDate, 1) : lastSightseeingDate
    : null;
  const returnArriveDate = returnDepartDate && returnSelection.departMinute != null
    ? returnSelection.departMinute + SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes >= 1440
      ? addIsoDays(returnDepartDate, 1)
      : returnDepartDate
    : null;
  const returnArriveMinute = returnSelection.departMinute != null
    ? (returnSelection.departMinute + SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes) % 1440
    : null;

  const hubInfo = TRIP_HUBS.find(item => item.id === "HA_GIANG_CITY")!;
  const accessLeg = buildAccessLeg(
    {
      hubId: "HA_GIANG_CITY",
      outbound: [
        {
          mode: "SLEEPER_BUS",
          from: input.homeOrigin.label,
          to: hubInfo.name,
          departTime: minuteToHHMM(outbound.departMinute),
          durationMinutes: SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes,
          priceVndPerPerson: 0,
        },
      ],
      return: [
        {
          mode: "SLEEPER_BUS",
          from: hubInfo.name,
          to: input.homeOrigin.label,
          ...(returnSelection.departMinute != null ? { departTime: minuteToHHMM(returnSelection.departMinute) } : {}),
          durationMinutes: SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes,
          priceVndPerPerson: 0,
        },
      ],
    },
    input.homeOrigin.label,
    Math.max(1, input.travelers ?? 2),
  );

  return {
    coach: {
      homeLabel: input.homeOrigin.label,
      hubLabel: hubInfo.name,
      isSampleHaNoi: Boolean(input.isSampleOrigin) || sameAccessPlace(input.homeOrigin.label, "Hà Nội"),
      outbound: {
        departDate: outbound.overnight ? addIsoDays(input.startDate, -1) : input.startDate,
        departMinute: outbound.departMinute,
        arriveDate: input.startDate,
        arriveMinute: outbound.arriveMinute,
        durationMinutes: SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes,
        isEstimate: true,
      },
      return: {
        arrivalAtHubMinute: input.arrivalAtHubMinute,
        departDate: returnDepartDate,
        departMinute: returnSelection.departMinute,
        arriveDate: returnArriveDate,
        arriveMinute: returnArriveMinute,
        durationMinutes: SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes,
        nextMorning: returnSelection.nextMorning,
        label: returnSelection.label,
        isEstimate: true,
      },
      accessLeg,
    },
    accessLeg,
  };
}

/** Computes own-vehicle departure clock and whether > 240 min drive+rest requires an OUTBOUND_ONLY day. */
export async function computeOwnVehicleOutboundPlan(input: {
  homeOrigin: OriginSelection;
  firstStop: { latitude: number; longitude: number } | null | undefined;
  day1TargetStart?: number | null;
  transport: TripTransport;
  provider: RouteProvider;
  timeoutMs?: number;
}): Promise<{
  departureMinute: number;
  outboundTravelDayAdded: boolean;
  outboundDurationMinutes: number | null;
  outboundTotalWithRest: number | null;
}> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const day1TargetStart = input.day1TargetStart ?? PLANNING_WINDOW.startMinute;
  let outboundDurationMinutes: number | null = null;
  let outboundTotalWithRest: number | null = null;
  let outboundTravelDayAdded = false;
  let departureMinute = Math.max(0, day1TargetStart - 60);

  if (input.firstStop) {
    const outbound = await resolveCoordinateRoute(
      input.provider,
      { from: input.homeOrigin, to: input.firstStop, transport: input.transport },
      timeoutMs,
    );
    if (outbound.status === "VERIFIED" && outbound.durationSeconds != null) {
      outboundDurationMinutes = Math.max(1, Math.ceil(outbound.durationSeconds / 60));
      const { restMinutes } = driveWithRest(outbound.durationSeconds, 0, input.transport);
      outboundTotalWithRest = outboundDurationMinutes + restMinutes;
      if (outboundTotalWithRest > SYSTEM_SCHEDULED_DEFAULTS.ownVehicleFarThresholdMinutes) {
        outboundTravelDayAdded = true;
        departureMinute = SYSTEM_SCHEDULED_DEFAULTS.ownVehicleOutboundDayDepartMinute;
      } else {
        departureMinute = Math.max(0, Math.floor((day1TargetStart - outboundTotalWithRest) / 5) * 5);
      }
    }
  }
  return { departureMinute, outboundTravelDayAdded, outboundDurationMinutes, outboundTotalWithRest };
}

/**
 * ADR-64 deterministic system scheduler:
 * - COACH: estimated overnight coach to TP Hà Giang hub (does NOT enter Validator); validated itinerary begins & ends at HA_GIANG_CITY.
 * - OWN_VEHICLE: measures driving + rest from home to Day 1 stop 1; prepends an OUTBOUND_ONLY day (06:00) if > 240 min and appends a RETURN_ONLY day (07:00) if same-day return would reach >= 24:00.
 */
export async function planSystemScheduledJourney(input: {
  startDate: string;
  transport: TripTransport;
  wayToHaGiang: WayToHaGiang;
  homeOrigin: OriginSelection;
  isSampleOrigin?: boolean;
  travelers?: number;
  pace?: TripPace;
  restMode?: RestMode;
  sourceDays: readonly SystemScheduledSourceDay[];
  provider: RouteProvider;
  routeTimeoutMs?: number;
}): Promise<SystemScheduledPlanResult> {
  const timeoutMs = input.routeTimeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const cachedProvider = withCoordinateCache(input.provider);
  const pace = input.pace ?? "MODERATE";
  const stopDays = input.sourceDays.map(d => d.stops);
  const firstStop = input.sourceDays[0]?.stops[0];
  const day1TargetStart = input.sourceDays[0]?.startMinute ?? PLANNING_WINDOW.startMinute;

  if (input.wayToHaGiang === "COACH") {
    const hub = haGiangCityHubOrigin();
    const hubDepartMinute = await computeCoachHubDepartMinute({
      firstStop,
      day1TargetStart,
      transport: input.transport,
      provider: cachedProvider,
      timeoutMs,
    });

    const requirement = buildRequirement({
      startDate: input.startDate,
      transport: input.transport,
      pace,
      restMode: input.restMode,
      sourceDays: input.sourceDays,
      dayOffset: 0,
      returnDayAdded: false,
      journey: {
        origin: hub,
        departureMinute: hubDepartMinute,
        returnDepartureMinute: null,
        wayToHaGiang: "COACH",
      },
    });
    const planned = await planJourney(requirement, stopDays, cachedProvider, timeoutMs, false);
    const { checks, stopStatuses } = validatePlannerDays(requirement, planned.days, stopDays.flat(), planned.travelOnlyDays);
    mergeTravelCheck(checks, planned.check);

    const returnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
    const arrivalAtHubMinute =
      returnLeg?.route.status === "VERIFIED" && returnLeg.endMinute != null ? returnLeg.endMinute : null;
    const { coach } = buildCoachReturnAndAccessLeg({
      homeOrigin: input.homeOrigin,
      isSampleOrigin: input.isSampleOrigin,
      startDate: input.startDate,
      sightseeingDays: input.sourceDays.length,
      arrivalAtHubMinute,
      travelers: input.travelers,
    });

    return {
      wayToHaGiang: "COACH",
      homeOrigin: input.homeOrigin,
      requirement,
      days: planned.days,
      checks,
      stopStatuses,
      journeyPlan: planned.journeyPlan,
      travelOnlyDays: [...planned.travelOnlyDays],
      warnings: planned.warnings,
      dayOffset: 0,
      coach,
      ownVehicle: null,
    };
  }

  // OWN_VEHICLE (T3): compute outbound duration, split into OUTBOUND_ONLY day if > 240 min, and add RETURN_ONLY if returning >= 24:00.
  const { departureMinute, outboundTravelDayAdded, outboundDurationMinutes } = await computeOwnVehicleOutboundPlan({
    homeOrigin: input.homeOrigin,
    firstStop,
    day1TargetStart,
    transport: input.transport,
    provider: cachedProvider,
    timeoutMs,
  });

  const dayOffset = outboundTravelDayAdded ? 1 : 0;
  const selectedNoRet = outboundTravelDayAdded ? [[], ...stopDays] : [...stopDays];
  const reqNoRet = buildRequirement({
    startDate: input.startDate,
    transport: input.transport,
    pace,
    restMode: input.restMode,
    sourceDays: input.sourceDays,
    dayOffset,
    returnDayAdded: false,
    journey: {
      origin: input.homeOrigin,
      departureMinute,
      returnDepartureMinute: null,
      wayToHaGiang: "OWN_VEHICLE",
    },
  });
  let planned = await planJourney(reqNoRet, selectedNoRet, cachedProvider, timeoutMs, false);
  let activeRequirement = reqNoRet;
  let returnTravelDayAdded = false;

  const firstReturnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
  if (
    firstReturnLeg?.route.status === "VERIFIED" &&
    firstReturnLeg.endMinute != null &&
    firstReturnLeg.endMinute >= 1440
  ) {
    returnTravelDayAdded = true;
    const selectedWithRet = [...selectedNoRet, []];
    const reqWithRet = buildRequirement({
      startDate: input.startDate,
      transport: input.transport,
      pace,
      restMode: input.restMode,
      sourceDays: input.sourceDays,
      dayOffset,
      returnDayAdded: true,
      journey: {
        origin: input.homeOrigin,
        departureMinute,
        returnDepartureMinute: SYSTEM_SCHEDULED_DEFAULTS.ownVehicleReturnDayDepartMinute,
        wayToHaGiang: "OWN_VEHICLE",
      },
    });
    planned = await planJourney(reqWithRet, selectedWithRet, cachedProvider, timeoutMs, false);
    activeRequirement = reqWithRet;
  }

  const finalReturnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
  const returnDurationMinutes =
    finalReturnLeg?.route.status === "VERIFIED" && finalReturnLeg.route.durationSeconds != null
      ? Math.max(1, Math.ceil(finalReturnLeg.route.durationSeconds / 60))
      : null;

  const { checks, stopStatuses } = validatePlannerDays(
    activeRequirement,
    planned.days,
    stopDays.flat(),
    planned.travelOnlyDays,
  );
  mergeTravelCheck(checks, planned.check);

  return {
    wayToHaGiang: "OWN_VEHICLE",
    homeOrigin: input.homeOrigin,
    requirement: activeRequirement,
    days: planned.days,
    checks,
    stopStatuses,
    journeyPlan: planned.journeyPlan,
    travelOnlyDays: [...planned.travelOnlyDays],
    warnings: planned.warnings,
    dayOffset,
    coach: null,
    ownVehicle: {
      homeLabel: input.homeOrigin.label,
      outboundTravelDayAdded,
      returnTravelDayAdded,
      outboundDurationMinutes,
      returnDurationMinutes,
    },
  };
}

function mergeTravelCheck(checks: PlannerCheck[], journeyCheck: PlannerCheck) {
  const travel = checks.find(item => item.key === "TRAVEL_TIME");
  if (!travel) return;
  if (journeyCheck.status === "VIOLATION" || (travel.status === "PASS" && journeyCheck.status !== "PASS")) {
    travel.status = journeyCheck.status;
  }
  const seen = new Set(travel.issues.map(issue => `${issue.code}:${issue.day ?? ""}:${issue.destinationId ?? ""}`));
  for (const issue of journeyCheck.issues) {
    const key = `${issue.code}:${issue.day ?? ""}:${issue.destinationId ?? ""}`;
    if (!seen.has(key)) {
      travel.issues.push(issue);
      seen.add(key);
    }
  }
}
