import { evaluateVisitTiming } from "../../destination/destination-schedule-resolver";
import { computeSunTimes } from "../../trip-weather/sun-times";
import type { PointForecast } from "../../trip-weather/forecast";
import { weatherAdvisories, windowWeather } from "../../trip-weather/trip-weather-service";
import { afterVisitDriving, driveWithRest, restProfileOf } from "../../trip-origin/rest-policy";
import type { TripRequirementInput } from "../../trip-requirement/trip-requirement-contract";
import { interestScore, isFeaturedDestination, parseBestVisitWindow, type PlannerCandidate } from "../planner-candidates";
import type { TravelTimeLookup } from "../destination-travel-cache";
import { dayLunchMinutes, dayLunchPreference, dayWindow, LUNCH, MAX_STOPS_PER_DAY, openingFor, scenicBufferMinutes, shouldTakeLunchAfterStop, visitDuration } from "../planner-engine";
import { DEFAULT_WINDING_FACTOR, estimateSeconds, haversine } from "../planner-geography";
import { DEFAULT_HYBRID_WEIGHTS, type HybridOptimizerWeights } from "./hybrid-optimizer-contract";

type GeoPoint = { id?: string; latitude: number; longitude: number };

export type SingleDayStopTiming = {
  destinationId: string;
  arrivalMinute: number;
  departureMinute: number;
  visitDurationMinutes: number;
  drivingSecondsBefore: number;
  restMinutesBefore: number;
  tookLunchBefore: boolean;
};

export type FeasibleSubsetOption = {
  keptIds: string[];
  droppedIds: string[];
  orderedStops: PlannerCandidate[];
  timings: SingleDayStopTiming[];
  endMinute: number;
  lastArrivalMinute: number;
  score: number;
};

export type SingleDayDpInput = {
  stops: readonly PlannerCandidate[];
  dayIndex: number;
  date: string | null;
  requirement: TripRequirementInput;
  dayStart: {
    startPoint: GeoPoint | null;
    startMinute: number;
    initialAccumulatedDrivingSeconds?: number;
  };
  /** Pin one specific stop as the final stop of the day (used for mandatoryEndpoint or locked night-area end). */
  fixedLastStopId?: string | null;
  /** Pin exact arrival minutes for specific stops (e.g. explicit In-Trip CHANGE_TIME). */
  pinnedArrivalMinutes?: ReadonlyMap<string, number>;
  /** Override latest allowed end/arrival clock (defaults to `dayWindow(requirement, dayIndex).endMinute`). */
  deadlineMinute?: number;
  /** "DEPARTURE" enforces `departureMinute <= deadlineMinute` (default); "ARRIVAL_AT_LAST" enforces `arrivalMinute <= deadlineMinute` on the final stop (In-Trip mandatoryEndpoint). */
  deadlineMode?: "DEPARTURE" | "ARRIVAL_AT_LAST";
  /** Whether to add scenic roadside photo buffers between legs (default true for pre-trip, false for urgent In-Trip). */
  includeScenicBuffer?: boolean;
  /** Whether to insert flexible midday lunch break (default true). */
  includeLunch?: boolean;
  /** Whether to round arrivals up to 5-minute grid (default true). */
  roundArrivalTo5Min?: boolean;
  /** Collect top maximal feasible subsets directly from the DP table when full set is infeasible (Q9 zero-cost DP drop options). */
  collectFeasibleSubsets?: boolean;
  travelLookup?: TravelTimeLookup;
  windingFactor?: number;
  llmPreferredIds?: ReadonlySet<string>;
  forecasts?: ReadonlyMap<string, PointForecast>;
  weights?: Partial<HybridOptimizerWeights>;
  cache?: DayDpCache;
};

export type SingleDayDpResult = {
  feasible: boolean;
  /** Maximum number of stops from `input.stops` that fit feasibly in this day's DP table (equals `stops.length` when feasible). */
  maxFeasibleCount?: number;
  orderedStops: PlannerCandidate[];
  timings: SingleDayStopTiming[];
  score: number;
  tier2Penalties: {
    mountainPassAfterSunset: number;
    weatherAdvisories: number;
    outdoorAfterSunset: number;
    weightedPenalty: number;
  };
  endMinute: number;
  totalDrivingSeconds: number;
  statesEvaluated: number;
  cacheHit: boolean;
  bestFeasibleSubsets?: FeasibleSubsetOption[];
};

export type DayDpCache = Map<string, SingleDayDpResult>;

export function createDayDpCache(): DayDpCache {
  return new Map<string, SingleDayDpResult>();
}

type Label = {
  departureMinute: number;
  arrivalMinute: number;
  accumulatedDrivingSec: number;
  lunched: boolean;
  score: number;
  drivingSecondsTotal: number;
  drivingSecondsBefore: number;
  restMinutesBefore: number;
  tookLunchBefore: boolean;
  mountainPassAfterSunset: number;
  weatherAdvisoriesCount: number;
  outdoorAfterSunset: number;
  tier2WeightedPenalty: number;
  inversions: number;
  prevMask: number;
  prevIdx: number;
  prevLabelSlot: number;
};

const SAME_CATEGORY_NEAR_SECONDS = 15 * 60;
const NO_DATE_OUTDOOR_CUTOFF = 1020; // 17:00

function normCategory(cat: string): string {
  return (cat || "").normalize("NFC").trim().toLowerCase();
}

function stopBaseValue(candidate: PlannerCandidate, requirement: TripRequirementInput): number {
  return 1 + (isFeaturedDestination(candidate) ? 3 : 0) + interestScore(candidate, requirement.interests);
}

function drivingSecondsBetween(
  from: GeoPoint,
  to: GeoPoint,
  transport: TripRequirementInput["transport"],
  travelLookup?: TravelTimeLookup,
  windingFactor = DEFAULT_WINDING_FACTOR,
): number {
  if (travelLookup && from.id && to.id) {
    const hit = travelLookup(from.id, to.id, transport);
    if (hit) return Math.max(60, Math.round(hit.durationSeconds));
  }
  const distKm = haversine(from, to);
  if (distKm < 0.05) return 0;
  return Math.max(60, estimateSeconds(from, to, transport, windingFactor));
}

function popcount(mask: number): number {
  let x = mask;
  let c = 0;
  while (x) {
    x &= x - 1;
    c += 1;
  }
  return c;
}

function buildCacheKey(input: SingleDayDpInput): string {
  const sortedIds = [...input.stops].map(s => `${s.id}@${visitDuration(s) ?? 0}`).sort().join(",");
  const sp = input.dayStart.startPoint;
  const spKey = sp ? (sp.id ?? `${sp.latitude.toFixed(4)},${sp.longitude.toFixed(4)}`) : "none";
  const win = dayWindow(input.requirement, input.dayIndex);
  const lunchPref = dayLunchPreference(input.requirement, input.dayIndex);
  const pinnedKey = input.pinnedArrivalMinutes?.size
    ? [...input.pinnedArrivalMinutes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(",")
    : "";
  return [
    input.dayIndex,
    input.date ?? "nodate",
    sortedIds,
    spKey,
    input.dayStart.startMinute,
    input.dayStart.initialAccumulatedDrivingSeconds ?? 0,
    input.fixedLastStopId ?? "",
    input.deadlineMinute ?? win.endMinute,
    input.deadlineMode ?? "DEPARTURE",
    input.requirement.transport,
    input.requirement.pace ?? "",
    input.requirement.restMode ?? "STANDARD",
    dayLunchMinutes(input.requirement, input.dayIndex),
    lunchPref?.lunchAfterDestinationId ?? "",
    lunchPref?.lunchStartMinute ?? "",
    input.includeScenicBuffer ?? true ? 1 : 0,
    input.includeLunch ?? true ? 1 : 0,
    input.roundArrivalTo5Min ?? true ? 1 : 0,
    input.collectFeasibleSubsets ? 1 : 0,
    pinnedKey,
  ].join("|");
}

/**
 * Maintains at most 2 Pareto-undominated labels for a `(mask, lastIdx)` state:
 * - Slot 0: earliest `departureMinute` (maximizes feasibility for tight closing windows of remaining stops).
 * - Slot 1: highest `score` (maximizes mountain-pass daylight, weather safety, and best visit windows).
 */
function insertParetoLabel(bucket: Label[], candidate: Label): void {
  for (const existing of bucket) {
    // Existing strictly dominates or ties candidate on both objectives (with equal-score tie-break favoring input order).
    const tiesExactly = existing.departureMinute === candidate.departureMinute && existing.score === candidate.score;
    if (tiesExactly) {
      if (existing.inversions <= candidate.inversions) return;
      continue;
    }
    if (existing.departureMinute <= candidate.departureMinute && existing.score >= candidate.score) {
      return;
    }
  }
  const filtered = bucket.filter(existing => {
    const tiesExactly = existing.departureMinute === candidate.departureMinute && existing.score === candidate.score;
    if (tiesExactly) return existing.inversions < candidate.inversions;
    return !(candidate.departureMinute <= existing.departureMinute && candidate.score >= existing.score);
  });
  filtered.push(candidate);
  if (filtered.length <= 2) {
    bucket.length = 0;
    bucket.push(...filtered);
    return;
  }
  let earliest = filtered[0]!;
  let highest = filtered[0]!;
  for (const item of filtered.slice(1)) {
    if (
      item.departureMinute < earliest.departureMinute
      || (item.departureMinute === earliest.departureMinute && (item.score > earliest.score || (item.score === earliest.score && item.inversions < earliest.inversions)))
    ) {
      earliest = item;
    }
    if (
      item.score > highest.score
      || (item.score === highest.score && (item.departureMinute < highest.departureMinute || (item.departureMinute === highest.departureMinute && item.inversions < highest.inversions)))
    ) {
      highest = item;
    }
  }
  bucket.length = 0;
  bucket.push(earliest);
  if (highest !== earliest) bucket.push(highest);
}

/**
 * ADR-67 Stage 1: Exact Single-Day Time-Windowed Bitmask DP (Google Research 06/2025).
 * Evaluates subsets & permutations of up to `MAX_STOPS_PER_DAY` (8) stops in O(k^2 * 2^k) (~1–3 ms),
 * jointly respecting weekday opening intervals, calibrated mountain road times, roadside rest,
 * scenic buffers, flexible lunch, mountain-pass sunset safety, weather advisories, and best visit windows.
 */
export function solveSingleDayDp(input: SingleDayDpInput): SingleDayDpResult {
  const stops = input.stops.slice(0, MAX_STOPS_PER_DAY);
  const k = stops.length;
  if (k === 0) {
    return {
      feasible: true,
      maxFeasibleCount: 0,
      orderedStops: [],
      timings: [],
      score: 0,
      tier2Penalties: { mountainPassAfterSunset: 0, weatherAdvisories: 0, outdoorAfterSunset: 0, weightedPenalty: 0 },
      endMinute: input.dayStart.startMinute,
      totalDrivingSeconds: 0,
      statesEvaluated: 0,
      cacheHit: false,
    };
  }

  const cacheKey = input.cache ? buildCacheKey(input) : null;
  if (cacheKey && input.cache?.has(cacheKey)) {
    return { ...input.cache.get(cacheKey)!, cacheHit: true };
  }

  const weights: HybridOptimizerWeights = { ...DEFAULT_HYBRID_WEIGHTS, ...(input.weights ?? {}) };
  const window = dayWindow(input.requirement, input.dayIndex);
  const effectiveDeadline = input.deadlineMinute ?? window.endMinute;
  const deadlineMode = input.deadlineMode ?? "DEPARTURE";
  const includeScenic = input.includeScenicBuffer ?? true;
  const includeLunch = input.includeLunch ?? true;
  const round5 = input.roundArrivalTo5Min ?? true;
  const lunchMinutes = dayLunchMinutes(input.requirement, input.dayIndex);
  const restProfile = restProfileOf(input.requirement);
  const windingFactor = input.windingFactor ?? DEFAULT_WINDING_FACTOR;
  const month = input.date ? Number(input.date.slice(5, 7)) : null;

  // Precompute per-stop metadata for fast O(1) lookup inside DP transitions.
  const durations = stops.map(s => visitDuration(s));
  const openings = stops.map(s => openingFor(s, input.date));
  const bestWindows = stops.map(s => parseBestVisitWindow(s.bestVisitTime));
  const sunsets = stops.map(s => (input.date ? computeSunTimes(s.latitude, s.longitude, input.date).sunsetMinute : null));
  const categories = stops.map(s => normCategory(s.category));
  const baseRewards = stops.map(s => {
    let reward = stopBaseValue(s, input.requirement) * weights.stopValueWeight;
    if (input.llmPreferredIds?.has(s.id)) reward += weights.llmSeedBonus;
    if (month !== null && s.bestMonths?.includes(month)) reward += weights.bestMonthBonus;
    return reward;
  });

  // Precompute pairwise driving seconds (k x k) and start -> i (k).
  const driveFromStart = stops.map(s =>
    input.dayStart.startPoint
      ? drivingSecondsBetween(input.dayStart.startPoint, s, input.requirement.transport, input.travelLookup, windingFactor)
      : 0,
  );
  const driveMatrix: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) =>
      i === j ? 0 : drivingSecondsBetween(stops[i]!, stops[j]!, input.requirement.transport, input.travelLookup, windingFactor),
    ),
  );

  const fixedLastIdx = input.fixedLastStopId ? stops.findIndex(s => s.id === input.fixedLastStopId) : -1;

  // Score one stop visit at `[arrival, departure]` given `prevMask` already visited.
  const evaluateVisitScore = (
    idx: number,
    prevMask: number,
    arrivalMinute: number,
    departureMinute: number,
    drivingSeconds: number,
  ) => {
    const stop = stops[idx]!;
    let delta = baseRewards[idx]! - (drivingSeconds / 60) * weights.travelMinutePenalty;
    let mountainPassAfterSunset = 0;
    let weatherAdvisoriesCount = 0;
    let outdoorAfterSunset = 0;

    // ADR-71 (§3.5): Use structured `timeWindows` whenever present on the destination (never fall back to prose
    // `bestVisitTime` in off-season months); fall back to legacy `parseBestVisitWindow` ONLY when `timeWindows` is empty.
    const timingEval = evaluateVisitTiming({
      timeWindows: stop.timeWindows,
      scheduleRules: stop.scheduleRules,
      isoDate: input.date,
      startMinute: arrivalMinute,
      durationMinutes: Math.max(1, departureMinute - arrivalMinute),
    });
    const hasStructuredTimeWindows = Boolean(stop.timeWindows && stop.timeWindows.length > 0);
    if (hasStructuredTimeWindows) {
      delta += weights.bestVisitWindowBonus * timingEval.bestFit;
      delta -= weights.avoidVisitWindowPenalty * timingEval.avoidHit;
    } else {
      const prefWin = bestWindows[idx];
      if (prefWin) {
        const overlap = Math.min(departureMinute, prefWin.endMinute) - Math.max(arrivalMinute, prefWin.startMinute);
        if (overlap >= Math.min(20, Math.floor((departureMinute - arrivalMinute) / 2))) {
          delta += weights.bestVisitWindowBonus;
        }
      }
    }
    if (timingEval.highlightHit) {
      delta += weights.highlightEventBonus;
    }

    // Same-category spatial diversity penalty within 15 min drive on the same day.
    const cat = categories[idx];
    if (cat && prevMask !== 0) {
      for (let prev = 0; prev < k; prev++) {
        if ((prevMask & (1 << prev)) === 0) continue;
        if (categories[prev] === cat && Math.min(driveMatrix[prev]![idx]!, driveMatrix[idx]![prev]!) <= SAME_CATEGORY_NEAR_SECONDS) {
          delta -= weights.sameCategoryNearPenalty;
          break;
        }
      }
    }

    // Tier 2: Mountain pass daylight safety (`isMountainPass` after sunset) & outdoor after sunset.
    let tier2WeightedPenalty = 0;
    const sunset = sunsets[idx];
    if (stop.isMountainPass) {
      const cutoff = sunset ?? NO_DATE_OUTDOOR_CUTOFF;
      if (arrivalMinute > cutoff || departureMinute > cutoff) {
        delta -= weights.mountainPassAfterSunsetPenalty;
        tier2WeightedPenalty += weights.mountainPassAfterSunsetPenalty;
        mountainPassAfterSunset = 1;
      }
    } else if (stop.isOutdoor) {
      const cutoff = sunset ?? NO_DATE_OUTDOOR_CUTOFF;
      if (departureMinute > cutoff) {
        delta -= weights.outdoorAfterSunsetPenalty;
        tier2WeightedPenalty += weights.outdoorAfterSunsetPenalty;
        outdoorAfterSunset = 1;
      }
    }

    // Tier 2: Hourly weather advisories if forecast is available.
    if (input.date && input.forecasts) {
      const fc = input.forecasts.get(stop.id);
      if (fc?.status === "AVAILABLE") {
        const w = windowWeather(fc, input.date, arrivalMinute, Math.max(departureMinute, arrivalMinute + 1));
        if (w.status === "AVAILABLE") {
          const advs = weatherAdvisories(w.summary, input.dayIndex + 1, { type: "VISIT", destinationId: stop.id });
          if (advs.length > 0) {
            weatherAdvisoriesCount = advs.length;
            const wxPen = advs.length * (stop.isOutdoor ? weights.severeWeatherOutdoorPenalty : weights.severeWeatherIndoorPenalty);
            delta -= wxPen;
            tier2WeightedPenalty += wxPen;
          }
        }
      }
    }

    return { delta, mountainPassAfterSunset, weatherAdvisoriesCount, outdoorAfterSunset, tier2WeightedPenalty };
  };

  // Compute transition from previous state to visiting `nextIdx`. Returns null if infeasible.
  const tryTransition = (
    nextIdx: number,
    prevMask: number,
    prevIdx: number,
    prevLabelSlot: number,
    prevClock: number,
    prevAccumulatedSec: number,
    prevLunched: boolean,
    prevScore: number,
    prevDrivingTotal: number,
    prevPassDark: number,
    prevWeatherCount: number,
    prevOutdoorDark: number,
    prevTier2Penalty: number,
    prevInversions: number,
    isLastStop: boolean,
  ): Label | null => {
    const duration = durations[nextIdx];
    if (duration === null || duration <= 0) return null;
    const hours = openings[nextIdx];
    if (hours?.status === "CLOSED") return null;

    const driveSec = prevIdx < 0 ? driveFromStart[nextIdx]! : driveMatrix[prevIdx]![nextIdx]!;
    const driveMin = Math.ceil(driveSec / 60);
    const scenicMin = includeScenic && driveSec > 0 ? scenicBufferMinutes(driveSec, input.requirement) : 0;
    const restCalc = driveWithRest(driveSec, prevAccumulatedSec, restProfile);
    const restMin = prevIdx < 0 ? 0 : restCalc.restMinutes;

    let clockBase = prevClock;
    let lunched = prevLunched;
    let tookLunchBefore = false;

    const fitArrivalFrom = (base: number): number | null => {
      let raw = base + driveMin + scenicMin + restMin;
      raw = Math.max(window.startMinute, raw);
      if (round5 && !input.pinnedArrivalMinutes?.has(stops[nextIdx]!.id)) {
        raw = Math.ceil(raw / 5) * 5;
      }
      const pinned = input.pinnedArrivalMinutes?.get(stops[nextIdx]!.id);
      if (pinned !== undefined) {
        if (pinned < base + driveMin + restMin) return null;
        raw = pinned;
      }
      const stopEndCap = isLastStop && deadlineMode === "ARRIVAL_AT_LAST" ? Math.max(effectiveDeadline + duration, window.endMinute) : effectiveDeadline;
      if (hours?.status === "OPEN") {
        const iv = hours.intervals.find(
          interval => Math.max(raw, interval.opensAtMinute) + duration <= Math.min(interval.closesAtMinute, stopEndCap),
        );
        if (!iv) return null;
        raw = Math.max(raw, iv.opensAtMinute);
        if (pinned !== undefined && raw !== pinned) return null;
      }
      if (isLastStop && deadlineMode === "ARRIVAL_AT_LAST") {
        if (raw > effectiveDeadline) return null;
      } else if (raw + duration > effectiveDeadline) {
        return null;
      }
      return raw;
    };

    // Flexible lunch insertion mirroring `schedulePlannerDays` lookahead semantics,
    // plus mandatory enforcement when the traveler explicitly requested a lunch anchor/clock.
    const lunchPref = dayLunchPreference(input.requirement, input.dayIndex);
    const anchorIdx = lunchPref?.lunchAfterDestinationId
      ? stops.findIndex(s => s.id === lunchPref.lunchAfterDestinationId)
      : -1;
    if (includeLunch && !prevLunched && prevIdx >= 0) {
      const anchorStillPending = anchorIdx >= 0 && prevIdx !== anchorIdx && (prevMask & (1 << anchorIdx)) === 0;
      const decision = anchorStillPending
        ? { take: false, explicit: false }
        : shouldTakeLunchAfterStop({
          currentStopId: stops[prevIdx]!.id,
          departureMinute: prevClock,
          nextDriveMinutes: driveMin,
          dayStopIds: stops.map(s => s.id),
          lunchPref,
          options: {
            nextVisitMinutes: duration,
            nextScenicMinutes: scenicMin,
            isNextLastStop: isLastStop,
            allowLateExtended: true,
          },
        });
      if (decision.take) {
        const lunchArrival = fitArrivalFrom(prevClock + lunchMinutes);
        if (lunchArrival !== null) {
          clockBase = prevClock + lunchMinutes;
          lunched = true;
          tookLunchBefore = true;
        } else if (decision.explicit) {
          return null;
        }
      }
    }

    const arrival = fitArrivalFrom(clockBase);
    if (arrival === null) return null;
    const departure = arrival + duration;
    // Do not let DP dodge an explicit `lunchAfterDestinationId` by pushing that anchor stop to the end
    // of a multi-stop day past reasonable lunch hours (15:00) without taking lunch.
    if (
      includeLunch
      && isLastStop
      && !lunched
      && stops.length >= 2
      && anchorIdx === nextIdx
      && (departure > LUNCH.lateToMinute || departure + lunchMinutes > effectiveDeadline)
    ) {
      return null;
    }
    const nextAcc = afterVisitDriving(restCalc.accumulatedSeconds, duration);
    const evalRes = evaluateVisitScore(nextIdx, prevMask, arrival, departure, driveSec);

    return {
      departureMinute: departure,
      arrivalMinute: arrival,
      accumulatedDrivingSec: nextAcc,
      lunched,
      score: prevScore + evalRes.delta,
      drivingSecondsTotal: prevDrivingTotal + driveSec,
      drivingSecondsBefore: driveSec,
      restMinutesBefore: restMin,
      tookLunchBefore,
      mountainPassAfterSunset: prevPassDark + evalRes.mountainPassAfterSunset,
      weatherAdvisoriesCount: prevWeatherCount + evalRes.weatherAdvisoriesCount,
      outdoorAfterSunset: prevOutdoorDark + evalRes.outdoorAfterSunset,
      tier2WeightedPenalty: prevTier2Penalty + evalRes.tier2WeightedPenalty,
      inversions: prevInversions + (prevIdx >= 0 && nextIdx < prevIdx ? 1 : 0),
      prevMask,
      prevIdx,
      prevLabelSlot,
    };
  };

  const totalMasks = 1 << k;
  const fullMask = totalMasks - 1;
  // Flat table: dp[mask * k + lastIdx] = Label[] (size 0..2).
  const dp: Label[][] = Array.from({ length: totalMasks * k }, () => []);
  let statesEvaluated = 0;

  // Base cases: single-stop masks (1 << i).
  const initAcc = input.dayStart.initialAccumulatedDrivingSeconds ?? 0;
  for (let i = 0; i < k; i++) {
    // If fixedLastIdx is set and k > 1, skip starting with fixedLastIdx unless collecting subsets where it can be alone.
    if (fixedLastIdx >= 0 && i === fixedLastIdx && k > 1 && !input.collectFeasibleSubsets) continue;
    const isLast = k === 1 || (fixedLastIdx >= 0 && i === fixedLastIdx);
    const label = tryTransition(i, 0, -1, -1, input.dayStart.startMinute, initAcc, false, 0, 0, 0, 0, 0, 0, 0, isLast);
    statesEvaluated += 1;
    if (label) {
      insertParetoLabel(dp[(1 << i) * k + i]!, label);
    }
  }

  // DP transitions over increasing mask order.
  for (let mask = 1; mask < fullMask; mask++) {
    for (let last = 0; last < k; last++) {
      if ((mask & (1 << last)) === 0) continue;
      // Do not extend past a fixed last stop!
      if (fixedLastIdx >= 0 && last === fixedLastIdx) continue;
      const bucket = dp[mask * k + last]!;
      if (bucket.length === 0) continue;

      for (let next = 0; next < k; next++) {
        if ((mask & (1 << next)) !== 0) continue;
        const nextMask = mask | (1 << next);
        // When fixedLastIdx is enforced and we are NOT collecting subsets, only allow fixedLastIdx on the final transition.
        if (fixedLastIdx >= 0 && next === fixedLastIdx && nextMask !== fullMask && !input.collectFeasibleSubsets) {
          continue;
        }
        const isLast = nextMask === fullMask || (fixedLastIdx >= 0 && next === fixedLastIdx);
        for (let slot = 0; slot < bucket.length; slot++) {
          const cur = bucket[slot]!;
          const nextLabel = tryTransition(
            next,
            mask,
            last,
            slot,
            cur.departureMinute,
            cur.accumulatedDrivingSec,
            cur.lunched,
            cur.score,
            cur.drivingSecondsTotal,
            cur.mountainPassAfterSunset,
            cur.weatherAdvisoriesCount,
            cur.outdoorAfterSunset,
            cur.tier2WeightedPenalty,
            cur.inversions,
            isLast,
          );
          statesEvaluated += 1;
          if (nextLabel) {
            insertParetoLabel(dp[nextMask * k + next]!, nextLabel);
          }
        }
      }
    }
  }

  const reconstruct = (endMask: number, endIdx: number, endLabelSlot: number) => {
    const indices: number[] = [];
    const timings: SingleDayStopTiming[] = [];
    let curMask = endMask;
    let curIdx = endIdx;
    let curSlot = endLabelSlot;
    while (curMask !== 0 && curIdx >= 0) {
      const label = dp[curMask * k + curIdx]![curSlot]!;
      indices.push(curIdx);
      timings.push({
        destinationId: stops[curIdx]!.id,
        arrivalMinute: label.arrivalMinute,
        departureMinute: label.departureMinute,
        visitDurationMinutes: label.departureMinute - label.arrivalMinute,
        drivingSecondsBefore: label.drivingSecondsBefore,
        restMinutesBefore: label.restMinutesBefore,
        tookLunchBefore: label.tookLunchBefore,
      });
      curMask = label.prevMask;
      curIdx = label.prevIdx;
      curSlot = label.prevLabelSlot;
    }
    indices.reverse();
    timings.reverse();
    return {
      indices,
      orderedStops: indices.map(i => stops[i]!),
      timings,
    };
  };

  // Pick best full-mask label (reverse last-index scan + lower inversions tie-break preserves input order on exact ties).
  let bestEndIdx = -1;
  let bestEndSlot = -1;
  let bestLabel: Label | null = null;
  for (let last = k - 1; last >= 0; last--) {
    if (fixedLastIdx >= 0 && last !== fixedLastIdx) continue;
    const bucket = dp[fullMask * k + last]!;
    for (let slot = 0; slot < bucket.length; slot++) {
      const lbl = bucket[slot]!;
      const better =
        !bestLabel
        || lbl.score > bestLabel.score
        || (lbl.score === bestLabel.score
          && (lbl.departureMinute < bestLabel.departureMinute
            || (lbl.departureMinute === bestLabel.departureMinute && lbl.inversions < bestLabel.inversions)));
      if (better) {
        bestLabel = lbl;
        bestEndIdx = last;
        bestEndSlot = slot;
      }
    }
  }

  if (bestLabel && bestEndIdx >= 0) {
    const rec = reconstruct(fullMask, bestEndIdx, bestEndSlot);
    const result: SingleDayDpResult = {
      feasible: true,
      maxFeasibleCount: k,
      orderedStops: rec.orderedStops,
      timings: rec.timings,
      score: bestLabel.score,
      tier2Penalties: {
        mountainPassAfterSunset: bestLabel.mountainPassAfterSunset,
        weatherAdvisories: bestLabel.weatherAdvisoriesCount,
        outdoorAfterSunset: bestLabel.outdoorAfterSunset,
        weightedPenalty: bestLabel.tier2WeightedPenalty,
      },
      endMinute: bestLabel.departureMinute,
      totalDrivingSeconds: bestLabel.drivingSecondsTotal,
      statesEvaluated,
      cacheHit: false,
    };
    if (cacheKey && input.cache) input.cache.set(cacheKey, result);
    return result;
  }

  // Infeasible for fullMask: compute `maxFeasibleCount` from the already-built DP table so Stage 2 Local Search
  // has a per-stop overflow gradient (eliminating flat plateaus on overloaded days), and optionally collect Q9 subsets.
  let maxFeasibleCount = 0;
  let bestPartialScore = 0;
  for (let mask = 1; mask < fullMask; mask++) {
    const size = popcount(mask);
    if (size < maxFeasibleCount) continue;
    for (let last = 0; last < k; last++) {
      if ((mask & (1 << last)) === 0) continue;
      const bucket = dp[mask * k + last]!;
      for (let slot = 0; slot < bucket.length; slot++) {
        const lbl = bucket[slot]!;
        if (size > maxFeasibleCount || (size === maxFeasibleCount && lbl.score > bestPartialScore)) {
          maxFeasibleCount = size;
          bestPartialScore = lbl.score;
        }
      }
    }
  }

  let bestFeasibleSubsets: FeasibleSubsetOption[] | undefined;
  if (input.collectFeasibleSubsets) {
    const candidates: Array<{ size: number; mask: number; lastIdx: number; slot: number; label: Label }> = [];
    for (let mask = 1; mask < fullMask; mask++) {
      if (fixedLastIdx >= 0 && (mask & (1 << fixedLastIdx)) === 0) continue;
      const size = popcount(mask);
      const endsToCheck = fixedLastIdx >= 0 ? [fixedLastIdx] : Array.from({ length: k }, (_, i) => i).filter(i => (mask & (1 << i)) !== 0);
      for (const last of endsToCheck) {
        const bucket = dp[mask * k + last]!;
        let bestForMask: { slot: number; label: Label } | null = null;
        for (let slot = 0; slot < bucket.length; slot++) {
          const lbl = bucket[slot]!;
          if (!bestForMask || lbl.score > bestForMask.label.score) {
            bestForMask = { slot, label: lbl };
          }
        }
        if (bestForMask) {
          candidates.push({ size, mask, lastIdx: last, slot: bestForMask.slot, label: bestForMask.label });
        }
      }
    }
    // Prefer largest retained subset (fewest dropped stops), then highest quality score, then earliest arrival.
    candidates.sort(
      (a, b) =>
        b.size - a.size
        || b.label.score - a.label.score
        || a.label.arrivalMinute - b.label.arrivalMinute,
    );
    const seenMasks: number[] = [];
    const top: FeasibleSubsetOption[] = [];
    for (const item of candidates) {
      // Keep only maximal feasible subsets: never suggest dropping strictly more stops than an already-feasible option.
      if (seenMasks.some(existing => (existing & item.mask) === item.mask)) continue;
      seenMasks.push(item.mask);
      const rec = reconstruct(item.mask, item.lastIdx, item.slot);
      const keptSet = new Set(rec.indices);
      top.push({
        keptIds: rec.orderedStops.map(s => s.id),
        droppedIds: stops.filter((_, idx) => !keptSet.has(idx)).map(s => s.id),
        orderedStops: rec.orderedStops,
        timings: rec.timings,
        endMinute: item.label.departureMinute,
        lastArrivalMinute: item.label.arrivalMinute,
        score: item.label.score,
      });
      if (top.length >= 3) break;
    }
    bestFeasibleSubsets = top;
  }

  const overflowStops = Math.max(1, k - maxFeasibleCount);
  const infeasibleResult: SingleDayDpResult = {
    feasible: false,
    maxFeasibleCount,
    orderedStops: [...stops],
    timings: [],
    score: -overflowStops * weights.hardViolationPenalty + bestPartialScore,
    tier2Penalties: { mountainPassAfterSunset: 0, weatherAdvisories: 0, outdoorAfterSunset: 0, weightedPenalty: 0 },
    endMinute: input.dayStart.startMinute,
    totalDrivingSeconds: 0,
    statesEvaluated,
    cacheHit: false,
    ...(bestFeasibleSubsets ? { bestFeasibleSubsets } : {}),
  };
  if (cacheKey && input.cache) input.cache.set(cacheKey, infeasibleResult);
  return infeasibleResult;
}
