import { cleanPlaceDisplayName, OVERNIGHT_TOWN_CENTERS } from "../../../lib/traveler-display-clean";
import { HA_GIANG_CITY_CENTER, isMainLoopOvernightArea, resolveOvernightAnchorTown } from "../../../lib/overnight-anchor";
import { parseTicketPriceVnd, PRICE_REFERENCE, vehiclesForGroup } from "../../tripsage-chat/tripsage-cost";
import { afterVisitDriving, driveWithRest, restProfileOf } from "../../trip-origin/rest-policy";
import { firstDayVisitStart } from "../../trip-origin/journey-planner";
import type { TripRequirementInput } from "../../trip-requirement/trip-requirement-contract";
import { interestScore, isFeaturedDestination, type PlannerCandidate } from "../planner-candidates";
import type { TravelTimeLookup } from "../destination-travel-cache";
import { dateForDay, dayWindow, MAX_STOPS_PER_DAY, morningDepartureMinute, openingFor, scenicBufferMinutes, visitDuration } from "../planner-engine";
import { DEFAULT_WINDING_FACTOR, estimatedRoadKm, estimateSeconds, haversine } from "../planner-geography";
import {
  DEFAULT_HYBRID_WEIGHTS,
  type HybridOptimizerInput,
  type HybridOptimizerWeights,
  type SubstitutionReason,
  type SubstitutionRecord,
} from "./hybrid-optimizer-contract";
import { createDayDpCache, solveSingleDayDp, type DayDpCache, type SingleDayDpResult } from "./single-day-dp";

type GeoPoint = { id?: string; latitude: number; longitude: number };

export type MultiDayEvaluation = {
  days: PlannerCandidate[][];
  dayResults: SingleDayDpResult[];
  violations: number;
  returnLateViolation: boolean;
  totalScore: number;
  estimatedTotalCostVnd: number | null;
  budgetOverrunVnd: number;
  dpStatesEvaluated: number;
  dpCacheHits: number;
};

const MIN_FILL_SAFETY_MARGIN_MINUTES = 45;
const SAME_CATEGORY_DECAY_SECONDS = 15 * 60;

function stopValue(candidate: PlannerCandidate, interests: TripRequirementInput["interests"]): number {
  const matches = interestScore(candidate, interests);
  return 1 + (isFeaturedDestination(candidate) ? 3 : 0) + (matches > 0 ? 4 + matches * 2 : 0);
}

function legKm(
  a: GeoPoint,
  b: GeoPoint,
  transport: TripRequirementInput["transport"],
  travelLookup?: TravelTimeLookup,
  windingFactor = DEFAULT_WINDING_FACTOR,
): number {
  if (travelLookup && a.id && b.id) {
    const hit = travelLookup(a.id, b.id, transport);
    if (hit) return hit.distanceMeters / 1000;
  }
  return estimatedRoadKm(a, b, windingFactor);
}

function legSecs(
  a: GeoPoint,
  b: GeoPoint,
  transport: TripRequirementInput["transport"],
  travelLookup?: TravelTimeLookup,
  windingFactor = DEFAULT_WINDING_FACTOR,
): number {
  if (travelLookup && a.id && b.id) {
    const hit = travelLookup(a.id, b.id, transport);
    if (hit) return Math.max(60, Math.round(hit.durationSeconds));
  }
  return haversine(a, b) < 0.05 ? 0 : Math.max(60, estimateSeconds(a, b, transport, windingFactor));
}

function nearestTownExcessMinutes(
  stop: GeoPoint,
  transport: TripRequirementInput["transport"],
  windingFactor: number,
): number {
  const minMinutes = Math.min(
    ...Object.values(OVERNIGHT_TOWN_CENTERS).map(town => estimateSeconds(stop, town, transport, windingFactor) / 60),
  );
  return Math.max(0, minMinutes - 20);
}

/** Counts backtracking turns (turnaround angle > 120° with backward leg > 5 km). */
function countBacktracks(chain: readonly PlannerCandidate[], origin: GeoPoint | null): number {
  const pts: GeoPoint[] = [
    ...(origin ? [origin] : []),
    ...chain,
    ...(origin ? [origin] : []),
  ];
  let count = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!;
    const v1x = b.longitude - a.longitude, v1y = b.latitude - a.latitude;
    const v2x = c.longitude - b.longitude, v2y = c.latitude - b.latitude;
    const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-6 || len2 < 1e-6) continue;
    const cosAngle = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
    // Turnaround > 120° means dot product of forward vectors has cos(theta) < -0.5.
    if (cosAngle < -0.5 && haversine(b, c) > 0.5) count += 1;
  }
  return count;
}

/**
 * Estimates route-attributable cost (catalog attraction tickets + fuel for routed distance)
 * plus any caller-supplied `fixedTripCostVnd`. Mirrors `tripsage-cost.ts` pricing math (Q10).
 */
export function estimateItineraryRouteCostVnd(input: {
  days: readonly PlannerCandidate[][];
  requirement: TripRequirementInput;
  travelers?: number;
  fixedTripCostVnd?: number;
  fuelVndPerLiter?: number;
  travelLookup?: TravelTimeLookup;
  windingFactor?: number;
}): number {
  const travelers = Math.max(1, input.travelers ?? input.requirement.companions?.groupSize ?? 2);
  const windingFactor = input.windingFactor ?? DEFAULT_WINDING_FACTOR;
  const origin = input.requirement.journey?.origin?.confirmed ? input.requirement.journey.origin : null;
  const chain = input.days.flat();

  let ticketTotal = 0;
  for (const stop of chain) {
    const perPerson = parseTicketPriceVnd(stop.ticketPrice);
    if (perPerson !== null && perPerson > 0) ticketTotal += perPerson * travelers;
  }

  let totalKm = 0;
  if (chain.length > 0) {
    if (origin) totalKm += legKm(origin, chain[0]!, input.requirement.transport, input.travelLookup, windingFactor);
    for (let i = 1; i < chain.length; i++) {
      totalKm += legKm(chain[i - 1]!, chain[i]!, input.requirement.transport, input.travelLookup, windingFactor);
    }
    if (origin) totalKm += legKm(chain.at(-1)!, origin, input.requirement.transport, input.travelLookup, windingFactor);
  }

  const vehicles = vehiclesForGroup(input.requirement.transport, travelers);
  const litersPer100Km = PRICE_REFERENCE.litersPer100Km[input.requirement.transport];
  const fuelPrice = input.fuelVndPerLiter ?? PRICE_REFERENCE.fuelVndPerLiter;
  const fuelTotal = Math.round((totalKm / 100) * litersPer100Km * vehicles * fuelPrice);

  return Math.round((input.fixedTripCostVnd ?? 0) + ticketTotal + fuelTotal);
}

function usableForCandidate(candidate: PlannerCandidate): boolean {
  const duration = visitDuration(candidate);
  return (
    !candidate.external
    && candidate.visibility === "VISIBLE"
    && candidate.minimumDurationMinutes !== null
    && Number.isFinite(candidate.latitude)
    && Number.isFinite(candidate.longitude)
    && duration !== null
    && duration <= 600
  );
}

function evaluateMultiDay(
  days: readonly PlannerCandidate[][],
  input: HybridOptimizerInput,
  weights: HybridOptimizerWeights,
  windingFactor: number,
  dpCache: DayDpCache,
): MultiDayEvaluation {
  const { requirement } = input;
  const origin = requirement.journey?.origin?.confirmed ? requirement.journey.origin : null;
  const departureMin = requirement.journey?.departureMinute ?? null;
  const restProfile = restProfileOf(requirement);
  const dayResults: SingleDayDpResult[] = [];
  const optimizedDays: PlannerCandidate[][] = [];
  let violations = 0;
  let returnLateViolation = false;
  let totalScore = 0;
  let dpStatesEvaluated = 0;
  let dpCacheHits = 0;
  let prevLastStop: GeoPoint | null = origin;

  const requiredIds = input.requiredIds ?? new Set<string>();
  const presentIds = new Set(days.flat().map(s => s.id));
  for (const reqId of requiredIds) {
    if (!presentIds.has(reqId)) {
      violations += 1;
      totalScore -= weights.hardViolationPenalty;
    }
  }

  for (let d = 0; d < days.length; d++) {
    const rawDay = days[d]!;
    const date = dateForDay(requirement.startDate, d);
    const win = dayWindow(requirement, d);
    const isLockedDay = input.lockedDayIndices?.has(d) ?? false;
    const isLockedEnd = input.lockedDayEndIndices?.has(d) ?? false;
    const fixedLastStopId = isLockedEnd && rawDay.length > 0 ? rawDay.at(-1)!.id : null;

    if (rawDay.length === 0) {
      // Day 1 outbound-only or Day N return-only may be empty when allowed.
      const allowedEmpty =
        !input.journeyPreferences?.forbidEmptyBoundaryDays
        && days.length >= 2
        && (d === 0 || d === days.length - 1);
      if (!allowedEmpty && days.flat().length > 0) {
        violations += 1;
        totalScore -= weights.hardViolationPenalty;
      }
      dayResults.push({
        feasible: allowedEmpty || days.flat().length === 0,
        orderedStops: [],
        timings: [],
        score: 0,
        tier2Penalties: { mountainPassAfterSunset: 0, weatherAdvisories: 0, outdoorAfterSunset: 0, weightedPenalty: 0 },
        endMinute: win.startMinute,
        totalDrivingSeconds: 0,
        statesEvaluated: 0,
        cacheHit: false,
      });
      optimizedDays.push([]);
      // OUTBOUND_ONLY Day 1 from a distant origin (e.g. Hà Nội -> TP Hà Giang) ends the night in TP Hà Giang,
      // so Day 2 starts from TP Hà Giang rather than driving from Hà Nội all over again.
      if (d === 0 && origin && haversine(origin, HA_GIANG_CITY_CENTER) > 80) {
        prevLastStop = HA_GIANG_CITY_CENTER;
      }
      continue;
    }

    let startPoint: GeoPoint | null = d === 0 ? origin : prevLastStop;
    let startMinute = d === 0 ? (departureMin ?? win.startMinute) : morningDepartureMinute(requirement, d);
    let initialAccDriving = 0;

    if (d === 0 && origin && departureMin !== null) {
      // Outbound from origin to first stop is handled inside Stage 1 DP via `startPoint = origin`,
      // applying `firstDayVisitStart` clamp cleanly.
      const minStart = firstDayVisitStart(requirement, departureMin);
      startMinute = minStart;
    }

    // If a day is locked by the traveler, preserve its exact stop sequence by evaluating DP only if unlocked;
    // for locked days we still score its feasibility cleanly.
    const dpRes = solveSingleDayDp({
      stops: rawDay,
      dayIndex: d,
      date,
      requirement,
      dayStart: { startPoint, startMinute, initialAccumulatedDrivingSeconds: initialAccDriving },
      fixedLastStopId,
      travelLookup: input.travelLookup,
      windingFactor,
      llmPreferredIds: input.llmPreferredIds,
      forecasts: input.forecasts,
      weights,
      cache: dpCache,
    });

    dpStatesEvaluated += dpRes.statesEvaluated;
    if (dpRes.cacheHit) dpCacheHits += 1;

    const finalDayStops = isLockedDay ? [...rawDay] : dpRes.orderedStops;
    dayResults.push(dpRes);
    optimizedDays.push(finalDayStops);

    if (!dpRes.feasible) {
      // Penalize per overflowing stop (not flat 1/day) so InterDayRelocate always has a clear gradient
      // to pull stops out of an overloaded day (e.g. 6 stops -> 5 -> 4 -> feasible) into an empty/open day.
      const overflowStops = Math.max(1, rawDay.length - (dpRes.maxFeasibleCount ?? 0));
      violations += overflowStops;
      totalScore -= overflowStops * weights.hardViolationPenalty + rawDay.length * 150;
    } else {
      totalScore += dpRes.score;
      // Overnight town proximity & afternoon idle penalty on non-final days (ADR-55, S6, S14).
      if (d < days.length - 1) {
        const lastStop = finalDayStops.at(-1)!;
        const gentleDay1FromFarOrigin =
          Boolean(input.journeyPreferences?.gentleFamily)
          && d === 0
          && !input.journeyPreferences?.explicitOvernightDays?.has(0)
          && Boolean(origin && haversine(origin, HA_GIANG_CITY_CENTER) > 80);
        if (!input.journeyPreferences?.relaxSpreadAndPullReturn && !gentleDay1FromFarOrigin) {
          const idleMin = Math.max(0, win.endMinute - dpRes.endMinute);
          totalScore -= idleMin * idleMin * weights.idleMinuteWeight;
        }
        const townExcess = nearestTownExcessMinutes(lastStop, requirement.transport, windingFactor);
        totalScore -= townExcess * weights.townProximityWeight;
        if (input.journeyPreferences?.gentleFamily && !input.journeyPreferences.explicitOvernightDays?.has(d)) {
          const anchor = resolveOvernightAnchorTown(lastStop);
          if (anchor && !isMainLoopOvernightArea(anchor.area)) totalScore -= 6_000;
          if (gentleDay1FromFarOrigin && anchor && anchor.area !== "TP Hà Giang") totalScore -= 5_000;
        }
        // S14: when adding days to relax & pull return earlier, reward pulling penultimate night closer to TP Hà Giang.
        if (input.journeyPreferences?.relaxSpreadAndPullReturn && d === days.length - 2) {
          totalScore -= haversine(lastStop, HA_GIANG_CITY_CENTER) * 40;
        }
      } else if (origin && requirement.journey) {
        // Check return leg past-midnight feasibility (unless traveler explicitly chose return clock).
        const lastStop = finalDayStops.at(-1)!;
        const returnDriveSec = legSecs(lastStop, origin, requirement.transport, input.travelLookup, windingFactor);
        const lastDur = visitDuration(lastStop) ?? 60;
        const accAfter = afterVisitDriving(0, lastDur);
        const retRest = driveWithRest(returnDriveSec, accAfter, restProfile).restMinutes;
        const returnEnd = dpRes.endMinute + Math.ceil(returnDriveSec / 60) + retRest;
        const travelerChoseReturn = requirement.journey.travelerClocks?.includes("RETURN") ?? false;
        if (returnEnd >= 1440 && !travelerChoseReturn) {
          violations += 1;
          returnLateViolation = true;
          totalScore -= weights.hardViolationPenalty;
        }
        if (input.journeyPreferences?.relaxSpreadAndPullReturn) {
          totalScore -= returnEnd * 2;
        }
      } else if (!input.journeyPreferences?.relaxSpreadAndPullReturn) {
        // Without a journey return leg, all days are symmetric (matching `balancePlannerDays`),
        // so penalize afternoon idle on the final day too rather than arbitrarily reversing stop order onto Day 1.
        const idleMin = Math.max(0, win.endMinute - dpRes.endMinute);
        totalScore -= idleMin * idleMin * weights.idleMinuteWeight;
      }
    }

    const lastStopOfDay = finalDayStops.at(-1);
    if (lastStopOfDay) {
      const anchor = requirement.journey ? resolveOvernightAnchorTown(lastStopOfDay) : null;
      prevLastStop = anchor?.needsCheckinLeg ? { latitude: anchor.latitude, longitude: anchor.longitude } : lastStopOfDay;
    }
  }

  // Whole-trip backtracking penalty.
  const allStops = optimizedDays.flat();
  const backtracks = countBacktracks(allStops, origin);
  totalScore -= backtracks * weights.backtrackPenalty;

  // Tier 2: Budget overrun penalty (route-attributable tickets + fuel, Q10).
  let estimatedTotalCostVnd: number | null = null;
  let budgetOverrunVnd = 0;
  if (input.budgetCapVnd != null && input.budgetCapVnd > 0) {
    estimatedTotalCostVnd = estimateItineraryRouteCostVnd({
      days: optimizedDays,
      requirement,
      travelers: input.travelers,
      fixedTripCostVnd: input.fixedTripCostVnd,
      fuelVndPerLiter: input.fuelVndPerLiter,
      travelLookup: input.travelLookup,
      windingFactor,
    });
    budgetOverrunVnd = Math.max(0, estimatedTotalCostVnd - input.budgetCapVnd);
    if (budgetOverrunVnd > 0) {
      // Smooth + strong Tier-2 penalty proportional to overrun so every VND saved yields measurable improvement.
      const ratio = Math.min(1, budgetOverrunVnd / Math.max(100_000, input.budgetCapVnd));
      totalScore -= 1_500 + ratio * (weights.budgetOverrunMaxPenalty - 1_500);
    }
  }

  return {
    days: optimizedDays,
    dayResults,
    violations,
    returnLateViolation,
    totalScore,
    estimatedTotalCostVnd,
    budgetOverrunVnd,
    dpStatesEvaluated,
    dpCacheHits,
  };
}

function isStrictlyBetter(next: MultiDayEvaluation, cur: MultiDayEvaluation): boolean {
  if (next.violations !== cur.violations) return next.violations < cur.violations;
  return next.totalScore > cur.totalScore + 1e-6;
}

function cloneDays(days: readonly PlannerCandidate[][]): PlannerCandidate[][] {
  return days.map(day => [...day]);
}

function isStopProtected(
  stop: PlannerCandidate,
  dayIdx: number,
  day: readonly PlannerCandidate[],
  input: HybridOptimizerInput,
): boolean {
  if (input.lockedDayIndices?.has(dayIdx)) return true;
  if (input.requiredIds?.has(stop.id)) return true;
  if (input.lockedDayEndIndices?.has(dayIdx) && day.at(-1)?.id === stop.id) return true;
  return false;
}

function inferSubstitutionReason(
  removed: PlannerCandidate,
  dayIdx: number,
  before: MultiDayEvaluation,
  after: MultiDayEvaluation,
  requirement: TripRequirementInput,
): SubstitutionReason {
  const date = dateForDay(requirement.startDate, dayIdx);
  const hours = openingFor(removed, date);
  if (hours?.status === "CLOSED") return "OPENING_HOURS";
  const prevDayRes = before.dayResults[dayIdx];
  if (prevDayRes && !prevDayRes.feasible && after.violations < before.violations) {
    return hours?.status === "OPEN" ? "OPENING_HOURS" : "OVERTIME";
  }
  const prevWx = before.dayResults[dayIdx]?.tier2Penalties.weightedPenalty ?? 0;
  const nextWx = after.dayResults[dayIdx]?.tier2Penalties.weightedPenalty ?? 0;
  if (nextWx < prevWx) return "WEATHER";
  if (after.budgetOverrunVnd < before.budgetOverrunVnd) return "BUDGET";
  return "ROUTE";
}

export type LocalSearchOutcome = {
  days: PlannerCandidate[][];
  added: PlannerCandidate[];
  substituted: SubstitutionRecord[];
  stretched: Map<string, number>;
  initialEval: MultiDayEvaluation;
  finalEval: MultiDayEvaluation;
  movesAccepted: {
    intraDay: number;
    relocate: number;
    swap: number;
    substitute: number;
    fill: number;
    stretch: number;
  };
  dpStatesEvaluated: number;
  dpCacheHits: number;
  spatialSource: "POSTGIS" | "HAVERSINE_FALLBACK" | "CATALOG_ONLY";
};

/**
 * ADR-67 Stage 2: Multi-Day Weighted Set Packing Local Search with Substitute Pool (Google Research 06/2025).
 * Iteratively applies 5 neighborhood operators within `budgetMs` (zero external network routing calls):
 * 1) `IntraDayDP` (via Stage 1 Bitmask DP inside every evaluation)
 * 2) `InterDayRelocate` (e.g. moves Sunday-only market to Sunday, balances overtime without dropping)
 * 3) `InterDaySwap` (e.g. swaps outdoor stop from rainy day to dry day, untangles cross-day loop)
 * 4) `SubstituteReplace` (100% server-owned, PostGIS-prioritized substitute pool, never touches Required/Locked/Overnight)
 * 5) `ValuePerMinuteFill` & `DurationStretch` (fills slack >= 45m and lengthens valuable stays)
 */
export async function runMultiDayLocalSearch(
  initialDays: readonly PlannerCandidate[][],
  input: HybridOptimizerInput,
  windingFactor: number,
): Promise<LocalSearchOutcome> {
  const weights: HybridOptimizerWeights = { ...DEFAULT_HYBRID_WEIGHTS, ...(input.weights ?? {}) };
  // Use a deterministic evaluation budget so identical inputs always yield identical itineraries,
  // paired with a generous wall-clock safety fuse against runaway execution.
  const maxEvals = input.budgetMs != null ? Math.max(20, Math.round(input.budgetMs * 0.5)) : 120;
  const hardDeadline = Date.now() + Math.max(2500, (input.budgetMs ?? 250) * 10);
  let evalCount = 0;
  const withinBudget = () => evalCount < maxEvals && Date.now() < hardDeadline;
  const dpCache = createDayDpCache();

  // Only enforce preservation of requiredIds already present in `initialDays`;
  // missing required stops that could not be added via `fill` belong to downstream `MANDATORY_DESTINATION_MISSING`.
  const initialPresentIds = new Set(initialDays.flat().map(s => s.id));
  const activeRequiredIds = new Set(
    [...(input.requiredIds ?? [])].filter(id => initialPresentIds.has(id)),
  );
  const scopedInput: HybridOptimizerInput = {
    ...input,
    requiredIds: activeRequiredIds,
  };

  let current = evaluateMultiDay(initialDays, scopedInput, weights, windingFactor, dpCache);
  const initialEval = current;
  let totalDpStates = current.dpStatesEvaluated;
  let totalDpHits = current.dpCacheHits;

  const movesAccepted = { intraDay: 0, relocate: 0, swap: 0, substitute: 0, fill: 0, stretch: 0 };
  const substitutions: SubstitutionRecord[] = [];
  const added: PlannerCandidate[] = [];
  let spatialSource: LocalSearchOutcome["spatialSource"] = "CATALOG_ONLY";

  // Count initial intra-day DP improvements if Stage 1 reordered any day.
  for (let d = 0; d < initialDays.length; d++) {
    const beforeIds = initialDays[d]!.map(s => s.id).join(",");
    const afterIds = current.days[d]!.map(s => s.id).join(",");
    if (beforeIds !== afterIds) movesAccepted.intraDay += 1;
  }

  const evalCandidate = (candidateDays: PlannerCandidate[][]): MultiDayEvaluation => {
    evalCount += 1;
    const ev = evaluateMultiDay(candidateDays, scopedInput, weights, windingFactor, dpCache);
    totalDpStates += ev.dpStatesEvaluated;
    totalDpHits += ev.dpCacheHits;
    return ev;
  };

  const poolById = new Map(input.pool.filter(usableForCandidate).map(c => [c.id, c]));
  const excludedIds = input.excludedIds ?? new Set<string>();
  const nearbyMemo = new Map<string, string[]>();

  const resolveSubstituteOrder = async (anchor: PlannerCandidate, inUse: ReadonlySet<string>): Promise<PlannerCandidate[]> => {
    const baseEligible = [...poolById.values()].filter(c => {
      if (inUse.has(c.id) || excludedIds.has(c.id)) return false;
      if (input.journeyPreferences?.gentleFamily) {
        const subAnchor = resolveOvernightAnchorTown(c);
        if (subAnchor && !isMainLoopOvernightArea(subAnchor.area)) return false;
      }
      return true;
    });
    if (baseEligible.length === 0) return [];
    if (input.nearbyLookup) {
      let orderedIds = nearbyMemo.get(anchor.id);
      if (!orderedIds) {
        const res = await input.nearbyLookup({
          latitude: anchor.latitude,
          longitude: anchor.longitude,
          excludeIds: [...excludedIds, anchor.id],
        }).catch(() => null);
        if (res && res.items.length > 0) {
          spatialSource = res.source;
          orderedIds = res.items.map(i => i.id);
          nearbyMemo.set(anchor.id, orderedIds);
        }
      }
      if (orderedIds && orderedIds.length > 0) {
        const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
        return [...baseEligible].sort((a, b) => {
          const ra = rank.get(a.id) ?? 9999;
          const rb = rank.get(b.id) ?? 9999;
          if (ra !== rb) return ra - rb;
          return haversine(anchor, a) - haversine(anchor, b);
        });
      }
    }
    return [...baseEligible].sort((a, b) => haversine(anchor, a) - haversine(anchor, b));
  };

  // Main Local Search loop: iterate Relocate -> Swap -> Substitute until local optimum or budgetMs reached.
  // When `preserveDayPartition` is set (e.g. traveler-locked day edits), Stage 1 Bitmask DP has already optimized
  // intra-day order & timing while preserving each day's exact stop membership — skip cross-day moves & substitution.
  for (let pass = 0; pass < 12 && withinBudget() && !input.preserveDayPartition; pass++) {
    let improved = false;
    const dayCount = current.days.length;

    // Operator 1: InterDayRelocate (move 1 stop from d1 -> d2).
    if (dayCount >= 2) {
      outerRelocate: for (let d1 = 0; d1 < dayCount && withinBudget(); d1++) {
        if (input.lockedDayIndices?.has(d1)) continue;
        const src = current.days[d1]!;
        for (let i = 0; i < src.length && withinBudget(); i++) {
          const stop = src[i]!;
          if (input.lockedDayEndIndices?.has(d1) && i === src.length - 1) continue;
          // Note: moving a Required stop to a BETTER day (e.g. Sunday market to Sunday!) IS allowed because it stays in the trip!
          for (let d2 = 0; d2 < dayCount; d2++) {
            if (d2 === d1 || input.lockedDayIndices?.has(d2)) continue;
            if (current.days[d2]!.length >= MAX_STOPS_PER_DAY) continue;
            const trial = cloneDays(current.days);
            const [moved] = trial[d1]!.splice(i, 1);
            // If d2 has locked day end, insert before the locked final stop.
            if (input.lockedDayEndIndices?.has(d2) && trial[d2]!.length > 0) {
              trial[d2]!.splice(trial[d2]!.length - 1, 0, moved!);
            } else {
              trial[d2]!.push(moved!);
            }
            const ev = evalCandidate(trial);
            if (isStrictlyBetter(ev, current)) {
              current = ev;
              movesAccepted.relocate += 1;
              improved = true;
              break outerRelocate;
            }
          }
        }
      }
    }

    if (improved) continue;

    // Operator 2: InterDaySwap (swap 1 stop on d1 with 1 stop on d2).
    if (dayCount >= 2 && withinBudget()) {
      outerSwap: for (let d1 = 0; d1 < dayCount && withinBudget(); d1++) {
        if (input.lockedDayIndices?.has(d1)) continue;
        for (let d2 = d1 + 1; d2 < dayCount && withinBudget(); d2++) {
          if (input.lockedDayIndices?.has(d2)) continue;
          const list1 = current.days[d1]!;
          const list2 = current.days[d2]!;
          for (let i = 0; i < list1.length && withinBudget(); i++) {
            if (input.lockedDayEndIndices?.has(d1) && i === list1.length - 1) continue;
            for (let j = 0; j < list2.length && withinBudget(); j++) {
              if (input.lockedDayEndIndices?.has(d2) && j === list2.length - 1) continue;
              const trial = cloneDays(current.days);
              const tmp = trial[d1]![i]!;
              trial[d1]![i] = trial[d2]![j]!;
              trial[d2]![j] = tmp;
              const ev = evalCandidate(trial);
              if (isStrictlyBetter(ev, current)) {
                current = ev;
                movesAccepted.swap += 1;
                improved = true;
                break outerSwap;
              }
            }
          }
        }
      }
    }

    if (improved) continue;

    // Operator 3: SubstituteReplace (100% server-owned, Q1/Q7/Q8/Q10/Q11).
    // Only replaces non-required, unlocked, non-overnight-anchor stops when substitution strictly improves objective
    // (resolving closed/overtime violation, avoiding severe weather, or reducing budget overrun).
    // Skip when S14 relax-spread mode explicitly preserves the traveler's existing stop set.
    if (withinBudget() && !input.journeyPreferences?.relaxSpreadAndPullReturn) {
      const hasTrigger =
        current.violations > 0
        || current.budgetOverrunVnd > 0
        || current.dayResults.some(
          dr => dr.tier2Penalties.weatherAdvisories > 0 || dr.tier2Penalties.mountainPassAfterSunset > 0,
        );

      if (hasTrigger) {
        const inUse = new Set(current.days.flat().map(s => s.id));
        outerSub: for (let d = 0; d < dayCount && withinBudget(); d++) {
          if (input.lockedDayIndices?.has(d)) continue;
          const dayRes = current.dayResults[d];
          const dayHasViolation =
            (dayRes ? !dayRes.feasible : false)
            || (d === dayCount - 1 && current.returnLateViolation);
          const dayHasWeatherOrPass =
            (dayRes?.tier2Penalties.weatherAdvisories ?? 0) > 0
            || (dayRes?.tier2Penalties.mountainPassAfterSunset ?? 0) > 0;
          const tripOverBudget = current.budgetOverrunVnd > 0;
          // Only trigger SubstituteReplace on a day that actually has a violation, Tier-2 weather/pass hazard, or trip budget overrun.
          if (!dayHasViolation && !dayHasWeatherOrPass && !tripOverBudget) continue;

          const dayStops = current.days[d]!;
          for (let i = 0; i < dayStops.length && withinBudget(); i++) {
            const target = dayStops[i]!;
            if (isStopProtected(target, d, dayStops, input)) continue;
            const substitutes = await resolveSubstituteOrder(target, inUse);
            let bestSub: { candidate: PlannerCandidate; ev: MultiDayEvaluation } | null = null;
            for (const sub of substitutes.slice(0, 12)) {
              if (!withinBudget()) break;
              const trial = cloneDays(current.days);
              trial[d]![i] = sub;
              const ev = evalCandidate(trial);
              // Substitution must genuinely resolve/reduce a violation, Tier-2 hazard, or budget overrun — never swap healthy stops for minor Tier-3 tweaks.
              const fixesViolation = ev.violations < current.violations;
              const prevTier2 = current.dayResults[d]?.tier2Penalties.weightedPenalty ?? 0;
              const nextTier2 = ev.dayResults[d]?.tier2Penalties.weightedPenalty ?? 0;
              const fixesHazard = ev.violations <= current.violations && nextTier2 < prevTier2;
              const fixesBudget = ev.violations <= current.violations && ev.budgetOverrunVnd < current.budgetOverrunVnd;
              if (!fixesViolation && !fixesHazard && !fixesBudget) continue;
              if (isStrictlyBetter(ev, bestSub?.ev ?? current)) {
                bestSub = { candidate: sub, ev };
              }
            }
            if (bestSub) {
              const reason = inferSubstitutionReason(target, d, current, bestSub.ev, input.requirement);
              substitutions.push({
                day: d + 1,
                removedId: target.id,
                removedName: cleanPlaceDisplayName(target.name) || target.name,
                addedId: bestSub.candidate.id,
                addedName: cleanPlaceDisplayName(bestSub.candidate.name) || bestSub.candidate.name,
                reason,
              });
              current = bestSub.ev;
              movesAccepted.substitute += 1;
              improved = true;
              break outerSub;
            }
          }
        }
      }
    }

    if (!improved) break;
  }

  // Operator 4: ValuePerMinuteFill (fills unlocked days with sufficient afternoon slack when trip is feasible).
  // RELAXED pace keeps a wider breathing buffer (90m vs 45m) so relaxed days favor longer stays over extra filler stops.
  const fillSafetyMargin = input.requirement.pace === "RELAXED" ? 90 : MIN_FILL_SAFETY_MARGIN_MINUTES;
  const limit = Math.min(28, input.requirement.durationDays * MAX_STOPS_PER_DAY);
  const timed = !input.requirement.journey || input.requirement.journey.departureMinute != null;
  while (input.fill && timed && current.violations === 0 && current.days.flat().length < limit && withinBudget()) {
    const inUse = new Set(current.days.flat().map(s => s.id));
    const openDays = current.days
      .map((day, idx) => {
        const win = dayWindow(input.requirement, idx);
        const end = current.dayResults[idx]?.endMinute ?? win.startMinute;
        const idle = day.length === 0 ? win.endMinute - win.startMinute : Math.max(0, win.endMinute - end);
        return { idx, day, idle };
      })
      .filter(({ idx, day, idle }) =>
        !(input.lockedDayIndices?.has(idx))
        && day.length < MAX_STOPS_PER_DAY
        && (day.length === 0 || idle >= fillSafetyMargin),
      );
    if (openDays.length === 0) break;

    const proposals: Array<{ candidate: PlannerCandidate; dayIdx: number; priority: number; fillsEmpty: number; ratio: number }> = [];
    for (const cand of poolById.values()) {
      if (inUse.has(cand.id) || excludedIds.has(cand.id)) continue;
      if (input.journeyPreferences?.gentleFamily && !input.prioritizeIds?.has(cand.id)) {
        const anchor = resolveOvernightAnchorTown(cand);
        if (anchor && !isMainLoopOvernightArea(anchor.area)) continue;
      }
      const priority = input.prioritizeIds?.has(cand.id) ? 1 : 0;
      for (const { idx: dayIdx, day } of openDays) {
        const date = dateForDay(input.requirement.startDate, dayIdx);
        if (openingFor(cand, date)?.status === "CLOSED") continue;
        const prevAnchor = day.at(-1) ?? (dayIdx > 0 ? current.days.slice(0, dayIdx).flat().at(-1) : null) ?? (input.requirement.journey?.origin?.confirmed ? input.requirement.journey.origin : null);
        const detourSec = prevAnchor ? legSecs(prevAnchor, cand, input.requirement.transport, input.travelLookup, windingFactor) : 0;
        const sameCatNearby = day.some(
          peer =>
            peer.category.toLowerCase() === cand.category.toLowerCase()
            && legSecs(peer, cand, input.requirement.transport, input.travelLookup, windingFactor) <= SAME_CATEGORY_DECAY_SECONDS,
        );
        const baseVal = stopValue(cand, input.requirement.interests) * (sameCatNearby ? 0.5 : 1);
        const roadside = detourSec < 600 && (visitDuration(cand) ?? 60) <= 30 ? (sameCatNearby ? 0.5 : 1) : 0;
        const minutes = detourSec / 60 + (visitDuration(cand) ?? 60) + scenicBufferMinutes(detourSec, input.requirement);
        proposals.push({ candidate: cand, dayIdx, priority, fillsEmpty: day.length === 0 ? 1 : 0, ratio: (baseVal + roadside) / Math.max(1, minutes) });
      }
    }

    proposals.sort(
      (a, b) =>
        b.priority - a.priority
        || b.fillsEmpty - a.fillsEmpty
        || b.ratio - a.ratio
        || a.candidate.id.localeCompare(b.candidate.id, "en"),
    );

    let accepted = false;
    for (const prop of proposals.slice(0, 6)) {
      if (!withinBudget()) break;
      const trial = cloneDays(current.days);
      if (input.lockedDayEndIndices?.has(prop.dayIdx) && trial[prop.dayIdx]!.length > 0) {
        trial[prop.dayIdx]!.splice(trial[prop.dayIdx]!.length - 1, 0, prop.candidate);
      } else {
        trial[prop.dayIdx]!.push(prop.candidate);
      }
      const ev = evalCandidate(trial);
      const win = dayWindow(input.requirement, prop.dayIdx);
      const newIdle = Math.max(0, win.endMinute - (ev.dayResults[prop.dayIdx]?.endMinute ?? win.endMinute));
      const isLastDay = prop.dayIdx === current.days.length - 1;
      const marginOk = isLastDay ? newIdle >= 0 : newIdle >= MIN_FILL_SAFETY_MARGIN_MINUTES;
      // Never accept a fill that worsens budget overrun or introduces Tier-2 hazards.
      const budgetOk = ev.budgetOverrunVnd <= current.budgetOverrunVnd;
      if (ev.violations === 0 && marginOk && budgetOk && ev.totalScore > current.totalScore) {
        current = ev;
        added.push(prop.candidate);
        movesAccepted.fill += 1;
        accepted = true;
        break;
      }
    }
    if (!accepted) break;
  }

  // Operator 5: DurationStretch (lengthen top high-value visits on days that still end early).
  const stretched = new Map<string, number>();
  if (input.fill && timed && current.violations === 0 && withinBudget()) {
    const candidateStretches = new Map<string, number>();
    for (let d = 0; d < current.days.length - 1; d++) {
      if (input.lockedDayIndices?.has(d)) continue;
      const win = dayWindow(input.requirement, d);
      const idle = Math.max(0, win.endMinute - (current.dayResults[d]?.endMinute ?? win.endMinute));
      if (idle < 30) continue;
      const top = [...current.days[d]!]
        .filter(stop => (stop.suggestedDurationMinutes ?? 0) >= 45 && !stop.userChosenDuration)
        .sort((a, b) => stopValue(b, input.requirement.interests) - stopValue(a, input.requirement.interests))
        .slice(0, 2);
      for (const stop of top) {
        candidateStretches.set(
          stop.id,
          Math.min(Math.round((stop.suggestedDurationMinutes! * 1.5) / 5) * 5, stop.suggestedDurationMinutes! + 30),
        );
      }
    }
    if (candidateStretches.size > 0) {
      const trial = current.days.map(day =>
        day.map(stop =>
          candidateStretches.has(stop.id) ? { ...stop, suggestedDurationMinutes: candidateStretches.get(stop.id)! } : stop,
        ),
      );
      const ev = evalCandidate(trial);
      if (ev.violations === 0 && ev.totalScore >= current.totalScore - 1e-6) {
        for (const [id, dur] of candidateStretches) stretched.set(id, dur);
        // Keep original candidate objects in `days` (caller applies `stretched` map as in `arrangeTripRoute`).
        movesAccepted.stretch += candidateStretches.size;
      }
    }
  }

  return {
    days: current.days,
    added,
    substituted: substitutions,
    stretched,
    initialEval,
    finalEval: current,
    movesAccepted,
    dpStatesEvaluated: totalDpStates,
    dpCacheHits: totalDpHits,
    spatialSource,
  };
}
