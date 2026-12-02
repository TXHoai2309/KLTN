import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { weekdays } from "../destination/destination-contract";
import { isDestinationEligibleForNewItinerary } from "../destination/destination-eligibility";
import { resolveEffectiveOpeningForDate } from "../destination/destination-schedule-resolver";
import type { PlannerCandidate } from "./planner-candidates";
import { orderPlannerCandidates, pickPlannerStops } from "./planner-order";
export { haversine } from "./planner-geography";
import { estimateSeconds } from "./planner-geography";
import type { PlannerDay, PlannerStop, TravelLeg } from "./planner-contract";
import type { RoutePair } from "./planner-routes";

// Explicit preliminary planning preferences, not verified destination availability.
export const PLANNING_WINDOW = { startMinute: 480, endMinute: 1080 } as const;
/** ADR-55 / ADR-57 (D4): flexible lunch break around midday — prefers pre-visit lunch before long stops crossing 12:30 and never hard-blocks early/late placement. */
export const LUNCH = {
  fromMinute: 675,
  toMinute: 840,
  byMinute: 720,
  earlyFromMinute: 645,
  overlapEndMinute: 750,
  lateToMinute: 900,
  minutes: 60,
} as const;
export type TakesLunchOptions = {
  nextVisitMinutes?: number | null;
  nextScenicMinutes?: number | null;
  isNextLastStop?: boolean;
  allowLateExtended?: boolean;
};
export function takesLunchAfter(
  departureMinute: number | null,
  nextDriveMinutes: number | null,
  options?: TakesLunchOptions,
): boolean {
  if (departureMinute === null) return false;
  if (departureMinute >= LUNCH.fromMinute) {
    const upper = options?.allowLateExtended ? LUNCH.lateToMinute : LUNCH.toMinute;
    return departureMinute <= upper;
  }
  if (nextDriveMinutes !== null && departureMinute + nextDriveMinutes > LUNCH.byMinute) return true;
  if (
    departureMinute >= LUNCH.earlyFromMinute
    && nextDriveMinutes !== null
    && options?.nextVisitMinutes != null
  ) {
    const projectedArrival = departureMinute + nextDriveMinutes + (options.nextScenicMinutes ?? 0);
    const projectedEnd = projectedArrival + options.nextVisitMinutes;
    if (
      projectedArrival <= LUNCH.toMinute
      && projectedEnd > LUNCH.overlapEndMinute
      && (departureMinute >= 660 || projectedEnd >= 810 || options.isNextLastStop)
    ) {
      return true;
    }
  }
  return false;
}
export type DayLunchPreference = {
  lunchAfterDestinationId?: string;
  lunchStartMinute?: number;
};
/** Resolves the effective lunch duration (minutes) for 0-based `dayIndex`, favoring per-day override over trip default. */
export function dayLunchMinutes(
  requirement: Pick<TripRequirementInput, "dayRhythm">,
  dayIndex: number,
): number {
  const override = requirement.dayRhythm?.days?.find(item => item.day === dayIndex + 1);
  return override?.lunchMinutes ?? requirement.dayRhythm?.lunchMinutes ?? LUNCH.minutes;
}
/** Resolves an optional traveler-stated lunch anchor or target start clock for 0-based `dayIndex`. */
export function dayLunchPreference(
  requirement: Pick<TripRequirementInput, "dayRhythm">,
  dayIndex: number,
): DayLunchPreference | null {
  const override = requirement.dayRhythm?.days?.find(item => item.day === dayIndex + 1);
  if (!override) return null;
  if (override.lunchAfterDestinationId === undefined && override.lunchStartMinute === undefined) return null;
  return {
    ...(override.lunchAfterDestinationId !== undefined ? { lunchAfterDestinationId: override.lunchAfterDestinationId } : {}),
    ...(override.lunchStartMinute !== undefined ? { lunchStartMinute: override.lunchStartMinute } : {}),
  };
}
export type LunchStopDecision = { take: boolean; explicit: boolean };
/**
 * Shared lunch-placement decision used by both real-route scheduling (`schedulePlannerDays`) and
 * Stage 1 Single-Day DP (`solveSingleDayDp`). When the traveler explicitly requested lunch after
 * a specific stop or around a preferred clock, `explicit: true` tells callers to enforce the break
 * against downstream constraints instead of silently dropping it.
 */
export function shouldTakeLunchAfterStop(input: {
  currentStopId: string;
  departureMinute: number | null;
  nextDriveMinutes: number | null;
  dayStopIds: readonly string[];
  lunchPref: DayLunchPreference | null;
  options?: TakesLunchOptions;
}): LunchStopDecision {
  const { currentStopId, departureMinute, nextDriveMinutes, dayStopIds, lunchPref, options } = input;
  if (departureMinute === null) return { take: false, explicit: false };

  if (lunchPref?.lunchAfterDestinationId) {
    if (currentStopId === lunchPref.lunchAfterDestinationId) {
      return { take: true, explicit: true };
    }
    // If the requested anchor stop is scheduled earlier in this day (not last), defer lunch until after that anchor.
    const anchorIndex = dayStopIds.indexOf(lunchPref.lunchAfterDestinationId);
    if (anchorIndex >= 0 && anchorIndex < dayStopIds.length - 1) {
      return { take: false, explicit: false };
    }
  }

  if (lunchPref?.lunchStartMinute !== undefined) {
    const target = lunchPref.lunchStartMinute;
    if (departureMinute >= target - 30) {
      return { take: true, explicit: true };
    }
    if (nextDriveMinutes !== null && departureMinute + nextDriveMinutes > target + 15) {
      return { take: true, explicit: true };
    }
    if (nextDriveMinutes !== null && options?.nextVisitMinutes != null) {
      const projectedArrival = departureMinute + nextDriveMinutes + (options.nextScenicMinutes ?? 0);
      const projectedEnd = projectedArrival + options.nextVisitMinutes;
      if (projectedArrival <= target + 60 && projectedEnd > target + 30 && departureMinute >= target - 90) {
        return { take: true, explicit: true };
      }
    }
    return { take: false, explicit: false };
  }

  return {
    take: takesLunchAfter(departureMinute, nextDriveMinutes, options),
    explicit: false,
  };
}
/** ADR-55: from Day 2, breakfast then travel at 07:30 (was 06:00). Visits still begin within the planning window. */
export const MORNING_DEPARTURE_MINUTE = 450;
/** Earliest a day's first drive can physically start; the Validator's bound, so plans saved under the 06:00 rule stay valid. */
export const EARLIEST_DEPARTURE_MINUTE = 360;
export const BREAKFAST_MINUTES = 30;
/** ADR-55: a day is bounded by time, not a stop count; this only keeps the day search and payloads bounded. */
export const MAX_STOPS_PER_DAY = 8;
/** ADR-55: relaxed pace ends the day earlier and stops longer on the road; it no longer caps stops. */
export const dayEndMinute = (requirement: Pick<TripRequirementInput, "pace" | "dayRhythm">) =>
  Math.min(requirement.dayRhythm?.dayEndMinute ?? (requirement.pace === "RELAXED" ? 1020 : PLANNING_WINDOW.endMinute), PLANNING_WINDOW.endMinute);
export type DayWindow = { startMinute: number; endMinute: number };
/** The one place a day's visit window is resolved; schedulers, day balancing and checks read it, never the constant. */
export function dayWindow(requirement: Pick<TripRequirementInput, "pace" | "dayRhythm">, dayIndex: number): DayWindow {
  // ADR-62: a per-day override wins; Day 1 also honours ADR-60's start clock; otherwise 08:00 to the trip's day end.
  const override = requirement.dayRhythm?.days?.find(item => item.day === dayIndex + 1);
  const firstDay = dayIndex === 0 ? requirement.dayRhythm?.firstDayStartMinute : undefined;
  const startMinute = override?.startMinute ?? (firstDay !== undefined && firstDay < PLANNING_WINDOW.startMinute ? firstDay : PLANNING_WINDOW.startMinute);
  const endMinute = override?.endMinute ?? dayEndMinute(requirement);
  return { startMinute, endMinute: Math.max(endMinute, startMinute + 30) };
}
/** Breakfast then travel: 07:30 by default, earlier when the day's window opens earlier. */
export function morningDepartureMinute(requirement: Pick<TripRequirementInput, "pace" | "dayRhythm">, dayIndex: number): number {
  return Math.min(MORNING_DEPARTURE_MINUTE, dayWindow(requirement, dayIndex).startMinute - BREAKFAST_MINUTES);
}
/** Earliest a day's first drive may start: 06:00 by default, earlier for an early window. */
export function earliestDepartureMinute(requirement: Pick<TripRequirementInput, "pace" | "dayRhythm">, dayIndex: number): number {
  return Math.min(EARLIEST_DEPARTURE_MINUTE, dayWindow(requirement, dayIndex).startMinute - 120);
}
/**
 * ADR-55: roadside photo stops on a drive of 10+ minutes. Kept after the route leg ends and before the visit, so the
 * Validator's exact leg/rest checks are unchanged.
 */
export function scenicBufferMinutes(drivingSeconds: number | null, requirement: Pick<TripRequirementInput, "transport" | "pace">): number {
  const minutes = (drivingSeconds ?? 0) / 60;
  if (minutes < 10) return 0;
  const relaxed = requirement.pace === "RELAXED" ? 1.5 : 1;
  const share = requirement.transport === "MOTORCYCLE" ? 0.2 : 0.15;
  return Math.min(Math.round(25 * relaxed / 5) * 5, Math.round(minutes * share * relaxed / 5) * 5);
}
export function dateForDay(startDate: string | null, index: number): string | null {
  if (!startDate) return null;
  const date = new Date(`${startDate}T00:00:00+07:00`);
  date.setUTCDate(date.getUTCDate() + index);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
export function weekdayOf(date: string) { return weekdays[(new Date(`${date}T12:00:00+07:00`).getUTCDay() + 6) % 7]; }
export function openingFor(candidate: Pick<PlannerCandidate, "openingDays" | "scheduleRules">, date: string | null) {
  return resolveEffectiveOpeningForDate(candidate.openingDays, candidate.scheduleRules, date) ?? undefined;
}
export function visitDuration(candidate: PlannerCandidate) {
  const suggested = candidate.suggestedDurationMinutes, minimum = candidate.minimumDurationMinutes;
  if ((suggested !== null && (!Number.isInteger(suggested) || suggested <= 0)) || (minimum !== null && (!Number.isInteger(minimum) || minimum <= 0))) return null;
  if (suggested === null && minimum === null) return null;
  return Math.max(suggested ?? 0, minimum ?? 0);
}

/**
 * D10: groups of >= 6 travelers move slower at regular attractions; scales `suggestedDurationMinutes`
 * (+15% rounded to nearest 5 minutes) when >= 45m without touching short photo stops or `minimumDurationMinutes`.
 */
export function scaleDurationForGroupSize(suggestedMinutes: number | null, travelers?: number | null): number | null {
  if (suggestedMinutes === null || !travelers || travelers < 6 || suggestedMinutes < 45) return suggestedMinutes;
  return Math.round((suggestedMinutes * 1.15) / 5) * 5;
}

export function applyGroupSizeDurationScale(
  candidates: readonly PlannerCandidate[],
  travelers?: number | null,
): PlannerCandidate[] {
  if (!travelers || travelers < 6) return [...candidates];
  return candidates.map(candidate => {
    if (candidate.userChosenDuration || candidate.suggestedDurationMinutes === null || candidate.suggestedDurationMinutes < 45) {
      return candidate;
    }
    const scaled = scaleDurationForGroupSize(candidate.suggestedDurationMinutes, travelers);
    if (scaled === null || scaled === candidate.suggestedDurationMinutes) return candidate;
    return { ...candidate, suggestedDurationMinutes: scaled };
  });
}
export function selectPlannerDays(requirement: TripRequirementInput, input: readonly PlannerCandidate[]): PlannerCandidate[][] {
  const cap = MAX_STOPS_PER_DAY;
  // ADR-55: a day holds what fits its clock (visits plus estimated drives); routing and the checks fit the final days.
  const windows = Array.from({ length: requirement.durationDays }, (_, index) => dayWindow(requirement, index));
  const budgetOf = (index: number) => windows[index]!.endMinute - windows[index]!.startMinute;
  const dayBudget = Math.max(...windows.map((_, index) => budgetOf(index)));
  const dates = Array.from({ length: requirement.durationDays }, (_, index) => dateForDay(requirement.startDate, index));
  const availableOn = (candidate: PlannerCandidate, date: string | null, index?: number) => {
    const hours = openingFor(candidate, date), duration = visitDuration(candidate)!;
    const window = index === undefined ? undefined : windows[index]!;
    const fits = (interval: { opensAtMinute: number; closesAtMinute: number }, w: DayWindow) => Math.min(interval.closesAtMinute, w.endMinute) - Math.max(interval.opensAtMinute, w.startMinute) >= duration;
    return hours?.status !== "CLOSED" && (hours?.status !== "OPEN" || hours.intervals.some(interval => window ? fits(interval, window) : windows.some(w => fits(interval, w))));
  };
  const eligible = [...new Map(input.filter(candidate => !candidate.external && isDestinationEligibleForNewItinerary(candidate) && Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude) && Math.abs(candidate.latitude) <= 90 && Math.abs(candidate.longitude) <= 180 && visitDuration(candidate) !== null && visitDuration(candidate)! <= 600 && dates.some((date, index) => availableOn(candidate, date, index))).map(candidate => [candidate.id, candidate])).values()];
  // How many average stops a day's clock holds: n visits and n − 1 drives of ~20 min. Keeps a far outlier out of a short trip.
  const averageVisit = eligible.reduce((sum, candidate) => sum + visitDuration(candidate)!, 0) / Math.max(1, eligible.length);
  const perDay = Math.max(1, Math.min(cap, Math.floor((dayBudget + 20) / (averageVisit + 20))));
  const budget = Math.min(28, requirement.durationDays * perDay, eligible.length);
  const picked = pickPlannerStops(requirement, eligible, budget);
  // The others stay behind as stand-ins for a date-specific closure.
  const pool = [...orderPlannerCandidates(requirement, picked, budget), ...eligible.filter(candidate => !picked.includes(candidate))];
  const days: PlannerCandidate[][] = [];
  let remainingBudget = budget;
  for (let index = 0; index < requirement.durationDays; index++) {
    const date = dateForDay(requirement.startDate, index), today: PlannerCandidate[] = [];
    const count = Math.min(cap, Math.ceil(remainingBudget / (requirement.durationDays - index)));
    let visitBudget = 0;
    for (let slot = 0; slot < count; slot++) {
      const chosen = pool.find(candidate => availableOn(candidate, date, index));
      // Carry the next geographic stop to tomorrow rather than jumping over it
      // to fill today's quota, then doubling back to it on a later day.
      const drive = chosen && today.length ? estimateSeconds(today.at(-1)!, chosen, requirement.transport) / 60 : 0;
      if (!chosen || visitBudget + drive + visitDuration(chosen)! > budgetOf(index)) break;
      today.push(chosen); visitBudget += drive + visitDuration(chosen)!;
      pool.splice(pool.findIndex(candidate => candidate.id === chosen.id), 1); remainingBudget--;
    }
    days.push(today);
  }
  return days;
}
export function plannerRoutePairs(days: readonly PlannerCandidate[][], transport: TripRequirementInput["transport"]): RoutePair[] {
  const stops = days.flat();
  return stops.slice(1).map((to, index) => ({ from: stops[index]!, to, transport }));
}
/**
 * Days where lunch was due but did not fit: the next stop could not move 60 minutes later inside its hours or the day
 * window. The schedule stays valid (lunch never hard-blocks), but day balancing prefers a split that keeps lunch.
 * Kept beside the days rather than in the PlannerDay contract; balancers read it on the objects they just scheduled.
 */
const lunchSkippedDays = new WeakSet<PlannerDay>();
export const skippedLunch = (day: PlannerDay): boolean => lunchSkippedDays.has(day);
export type JourneyScheduleTiming = { starts: ReadonlyMap<number, number | null>; restBefore: ReadonlyMap<string, number | null>; fixedArrivals?: ReadonlyMap<string, number> };
/** `dayOffset`: trip day index of `selected[0]` when scheduling a slice of the trip (day balancing, per-day fitting). */
export function schedulePlannerDays(requirement: TripRequirementInput, selected: readonly PlannerCandidate[][], routes: ReadonlyMap<string, TravelLeg>, timing?: JourneyScheduleTiming, dayOffset = 0): PlannerDay[] {
  return selected.map((candidates, index) => {
    const date = dateForDay(requirement.startDate, index);
    const window = dayWindow(requirement, dayOffset + index);
    let cursor: number | null = timing?.starts.has(index + 1) ? timing.starts.get(index + 1)! : timing ? morningDepartureMinute(requirement, dayOffset + index) : window.startMinute;
    let lunched = false, lunchDidNotFit = false;
    // ADR-42 §3: per-day or per-trip lunch length and latest visit end; defaults keep the owner-approved 60 min and 18:00.
    const lunchMinutes = dayLunchMinutes(requirement, dayOffset + index);
    const lunchPref = dayLunchPreference(requirement, dayOffset + index);
    const dayStopIds = candidates.map(c => c.id);
    const dayEnd = window.endMinute;
    const stops: PlannerStop[] = candidates.map((candidate, order) => {
      const inbound = routes.get(candidate.id) ?? null;
      const duration = visitDuration(candidate)!;
      if (inbound?.status === "INSUFFICIENT_DATA") cursor = null;
      else if (cursor !== null && inbound) cursor += Math.ceil(inbound.durationSeconds! / 60) + (timing ? scenicBufferMinutes(inbound.durationSeconds, requirement) : 0);
      if (timing?.restBefore.get(candidate.id) === null) cursor = null;
      else if (cursor !== null) cursor += timing?.restBefore.get(candidate.id) ?? 0;
      if (cursor !== null) cursor = Math.max(window.startMinute, cursor);
      // ADR-55: arrivals are shown as "about" times on a 5-minute grid; rounding up only adds slack.
      if (cursor !== null && timing) cursor = Math.ceil(cursor / 5) * 5;
      let arrival = cursor;
      const hours = openingFor(candidate, date);
      if (arrival !== null && hours?.status === "OPEN") {
        const interval = hours.intervals.find(interval => Math.max(arrival!, interval.opensAtMinute) + duration <= Math.min(interval.closesAtMinute, dayEnd));
        arrival = interval ? Math.max(arrival, interval.opensAtMinute) : null;
      }
      if (timing?.fixedArrivals?.has(candidate.id)) arrival = timing.fixedArrivals.get(candidate.id)!;
      const impossible = cursor !== null && (hours?.status === "CLOSED" || arrival === null || arrival + duration > dayEnd);
      const state = impossible ? "UNSCHEDULED" : arrival === null ? "TIME_UNKNOWN" : "PLANNED";
      if (state !== "PLANNED") arrival = null;
      const departure = arrival === null ? null : arrival + duration;
      cursor = departure;
      const nextCandidate = order < candidates.length - 1 ? candidates[order + 1]! : null;
      const nextInbound = nextCandidate ? routes.get(nextCandidate.id) ?? null : null;
      const nextDrive = nextInbound?.durationSeconds ?? null;
      const nextDriveMin = nextDrive === null ? null : Math.ceil(nextDrive / 60);
      const nextDuration = nextCandidate ? visitDuration(nextCandidate) : null;
      const nextScenicMin = nextDrive !== null && timing ? scenicBufferMinutes(nextDrive, requirement) : 0;
      const lunchDecision =
        (timing || lunchPref !== null) && !lunched && nextCandidate !== null
          ? shouldTakeLunchAfterStop({
            currentStopId: candidate.id,
            departureMinute: departure,
            nextDriveMinutes: nextDriveMin,
            dayStopIds,
            lunchPref,
            options: {
              nextVisitMinutes: nextDuration,
              nextScenicMinutes: nextScenicMin,
              isNextLastStop: order + 1 === candidates.length - 1,
              allowLateExtended: true,
            },
          })
          : { take: false, explicit: false };
      if (lunchDecision.take && departure !== null && nextCandidate !== null) {
        const shiftedBase = departure + lunchMinutes;
        if (lunchDecision.explicit) {
          // Traveler explicitly requested lunch here: enforce the break so downstream opening-hour/day-end
          // constraints are honestly checked and surfaced to the optimizer/repair loop.
          cursor = shiftedBase;
          lunched = true;
        } else {
          let canShiftNext = true;
          const fixedNext = timing?.fixedArrivals?.get(nextCandidate.id);
          if (fixedNext !== undefined) {
            canShiftNext = nextInbound?.status === "VERIFIED"
              ? fixedNext >= shiftedBase + (nextDriveMin ?? 0) + nextScenicMin + (timing?.restBefore.get(nextCandidate.id) ?? 0)
              : false;
          } else if (nextDuration !== null && nextInbound?.status === "VERIFIED") {
            const nextRest = timing?.restBefore.get(nextCandidate.id) ?? 0;
            const shiftedArr = Math.ceil(Math.max(window.startMinute, shiftedBase + (nextDriveMin ?? 0) + nextScenicMin + nextRest) / 5) * 5;
            const nextHours = openingFor(nextCandidate, date);
            if (nextHours?.status === "OPEN") {
              canShiftNext = nextHours.intervals.some(iv => Math.max(shiftedArr, iv.opensAtMinute) + nextDuration <= Math.min(iv.closesAtMinute, dayEnd));
            } else {
              canShiftNext = shiftedArr + nextDuration <= dayEnd;
            }
          }
          if (canShiftNext) {
            cursor = shiftedBase;
            lunched = true;
          } else {
            lunchDidNotFit = true;
          }
        }
      }
      const { id, name, description, area, address, category, latitude, longitude, image } = candidate;
      return {
        order: order + 1, destination: { id, name, description, area, address, category, latitude, longitude, image, ...(candidate.external ? { external: true as const } : {}) }, arrivalMinute: arrival,
        departureMinute: departure, visitDurationMinutes: duration, ...(candidate.userChosenDuration ? { userChosenDuration: true as const } : {}), scheduleState: state, inbound, validationStatus: "INSUFFICIENT_DATA"
      };
    });
    const complete = stops.length > 0 && stops.every(stop => !stop.inbound || stop.inbound.status === "VERIFIED");
    const day: PlannerDay = {
      day: index + 1, date, stops, distanceMeters: complete ? stops.reduce((sum, stop) => sum + (stop.inbound?.distanceMeters ?? 0), 0) : null,
      travelSeconds: complete ? stops.reduce((sum, stop) => sum + (stop.inbound?.durationSeconds ?? 0), 0) : null,
    };
    if (lunchDidNotFit && !lunched) lunchSkippedDays.add(day);
    return day;
  });
}
