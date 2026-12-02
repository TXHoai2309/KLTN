import { tripRequirementInputSchema, type TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerCheck, PlannerDay } from "../trip-planner/planner-contract";
import { plannerRoutePairs, schedulePlannerDays } from "../trip-planner/planner-engine";
import { resolvePlannerRoutes, type RouteProvider } from "../trip-planner/planner-routes";
import type { TravelTimeCacheBundle } from "../trip-planner/destination-travel-cache";
import { validatePlannerDays } from "../trip-planner/planner-validator";
import type { TripProposal } from "../trip-validation/trip-proposal-contract";
import { haNoiDefaultOrigin, type OriginSelection, type TripJourney, type WayToHaGiang } from "../trip-origin/trip-origin-contract";
import type { JourneyPlan } from "../trip-origin/journey-route-contract";
import { planJourney } from "../trip-origin/journey-planner";
import {
  planSystemScheduledJourney,
  type CoachLegSummary,
  type OwnVehicleLegSummary,
} from "../trip-origin/system-scheduled-journey";
import {
  checkDepartureAirportAvailability,
  type AirportAvailabilityResult,
} from "../tripsage-chat/airport-availability";
import type { FlightLookup } from "../tripsage-chat/tripsage-serpapi-flights";
import { isFarOriginFromHaNoi } from "../tripsage-chat/vietnam-airports";

/** A reference day as stored: fixed stop order, optional ADR-62 window, optional per-stop duration. */
export type ReferencePlanDay = {
  dayIndex: number;
  startMinute: number | null;
  endMinute: number | null;
  stops: { destinationId: string; plannedDurationMinutes: number | null }[];
};
export type ReferencePlanSource = { durationDays: number; pace: "RELAXED" | "MODERATE" | "PACKED"; days: ReferencePlanDay[] };
export type ReferencePlanOptions = {
  startDate: string;
  transport: "MOTORCYCLE" | "CAR";
  /** ADR-64: "COACH" (default) or "OWN_VEHICLE". When set (with or without origin), runs the system scheduler. */
  wayToHaGiang?: WayToHaGiang;
  /** Traveler's confirmed home origin; when omitted with wayToHaGiang "COACH", assumes sample origin Hà Nội. */
  origin?: OriginSelection | null;
  isSampleOrigin?: boolean;
  travelers?: number;
  /** Legacy compatibility for older callers/tests without ADR-64 mode/origin. */
  journey?: TripJourney;
};
export type ReferencePlanDependencies = {
  /** Visible, itinerary-eligible destinations among `ids` (the planner's own candidate loader). */
  candidates: (ids: readonly string[]) => Promise<PlannerCandidate[]>;
  routes: RouteProvider;
  /** Stored routing results for the current destination revisions; a hit is a real routed leg, a miss asks `routes`. */
  travelLookup?: (transport: "MOTORCYCLE" | "CAR", candidates: readonly PlannerCandidate[]) => Promise<TravelTimeCacheBundle | null>;
  /** Active routing provider key used to partition the public sample timeline cache when routing switches. */
  routingProviderKey?: () => Promise<string>;
  /** ADR-66 §4: optional SerpApi flight lookup for two-layer airport verification on far origins. */
  flightLookup?: FlightLookup | null;
  routeTimeoutMs?: number;
};

/** Cached legs first (same provider, same revisions), live routing only for the rest. */
function cachedFirst(routes: RouteProvider, bundle: TravelTimeCacheBundle | null): RouteProvider {
  if (!bundle) return routes;
  return {
    ...routes,
    async route(pair, signal) {
      const hit = bundle.lookup(pair.from.id, pair.to.id, pair.transport);
      if (hit && (hit.provider === "STADIA_MAPS" || hit.provider === "GOOGLE_MAPS"))
        return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: hit.durationSeconds, distanceMeters: hit.distanceMeters, provider: hit.provider };
      return routes.route(pair, signal);
    },
  };
}
export type ReferencePlan = {
  requirement: TripRequirementInput;
  days: PlannerDay[];
  journeyPlan: JourneyPlan | null;
  checks: PlannerCheck[];
  /** Stops whose destination is hidden, deleted or not schedulable: the plan cannot be published or copied. */
  unavailableDestinationIds: string[];
  /** True only when every check passes: no violation and no missing data (missing data is not a pass). */
  passes: boolean;
  /** Number of OUTBOUND_ONLY travel days inserted before sightseeing Day 1 (1 for far own-vehicle, else 0). */
  dayOffset: number;
  wayToHaGiang?: WayToHaGiang;
  coach?: CoachLegSummary | null;
  ownVehicle?: OwnVehicleLegSummary | null;
  /** ADR-66 §4: two-layer airport availability check for far origins (>= 350 km from Hà Nội). */
  flightAvailability?: AirportAvailabilityResult | null;
  warnings?: Awaited<ReturnType<typeof planJourney>>["warnings"];
};

/** The requirement the checks run against: the reference's windows, the traveler's date and transport. */
export function referenceRequirement(source: ReferencePlanSource, options: ReferencePlanOptions): TripRequirementInput {
  const days = source.days.flatMap(day => day.startMinute == null && day.endMinute == null ? [] : [{
    day: day.dayIndex,
    ...(day.startMinute == null ? {} : { startMinute: day.startMinute }),
    ...(day.endMinute == null ? {} : { endMinute: day.endMinute }),
  }]);
  return tripRequirementInputSchema.parse({
    startDate: options.startDate,
    durationDays: source.durationDays,
    transport: options.transport,
    ...(options.journey ? { journey: options.journey } : {}),
    pace: source.pace,
    ...(days.length ? { dayRhythm: { lunchMinutes: 60, dayEndMinute: source.pace === "RELAXED" ? 1020 : 1080, days } } : {}),
  });
}

/**
 * Q8/Q19 + ADR-64: schedule the reference as written (no AI, no re-ordering, no fill), calculate system clocks
 * & access/travel legs when `wayToHaGiang` or `origin` is given, and run the Validator.
 */
export async function planReferenceItinerary(source: ReferencePlanSource, options: ReferencePlanOptions, deps: ReferencePlanDependencies): Promise<ReferencePlan> {
  const ids = source.days.flatMap(day => day.stops.map(stop => stop.destinationId));
  const found = new Map((await deps.candidates(ids)).map(candidate => [candidate.id, candidate]));
  const unavailableDestinationIds = ids.filter(id => !found.has(id));
  const sortedSourceDays = [...source.days].sort((a, b) => a.dayIndex - b.dayIndex);
  const sourceDaysWithCandidates = sortedSourceDays.map(day => ({
    dayIndex: day.dayIndex,
    startMinute: day.startMinute,
    endMinute: day.endMinute,
    stops: day.stops.flatMap(stop => {
      const candidate = found.get(stop.destinationId);
      if (!candidate) return [];
      if (stop.plannedDurationMinutes == null) return [candidate];
      // A written duration never undercuts the place's verified minimum.
      const minutes = Math.max(stop.plannedDurationMinutes, candidate.minimumDurationMinutes ?? 0);
      return [{ ...candidate, suggestedDurationMinutes: minutes, minimumDurationMinutes: candidate.minimumDurationMinutes, userChosenDuration: true as const }];
    }),
  }));
  const referenceDays: PlannerCandidate[][] = sourceDaysWithCandidates.map(d => d.stops);
  const bundle = deps.travelLookup ? await deps.travelLookup(options.transport, referenceDays.flat()).catch(() => null) : null;
  const provider = cachedFirst(deps.routes, bundle);

  if (options.wayToHaGiang !== undefined || options.origin !== undefined) {
    let way = options.wayToHaGiang ?? "COACH";
    const homeOrigin = options.origin ?? haNoiDefaultOrigin();
    const isSampleOrigin = options.isSampleOrigin ?? !options.origin;
    let flightAvailability: AirportAvailabilityResult | null = null;
    if (!isSampleOrigin && options.origin && isFarOriginFromHaNoi(options.origin)) {
      const [y, m, d] = options.startDate.split("-").map(Number) as [number, number, number];
      const returnDate = new Date(Date.UTC(y, m - 1, d + Math.max(0, source.durationDays - 1))).toISOString().slice(0, 10);
      flightAvailability = await checkDepartureAirportAvailability({
        origin: options.origin,
        departureDate: options.startDate,
        returnDate,
        flightLookup: deps.flightLookup,
      });
      if (way === "FLIGHT_COACH" && !flightAvailability.canFly) {
        way = "TRAIN_COACH";
      }
    } else if (way === "FLIGHT_COACH" || way === "TRAIN_COACH") {
      way = "COACH";
    }
    const scheduled = await planSystemScheduledJourney({
      startDate: options.startDate,
      transport: options.transport,
      wayToHaGiang: way,
      homeOrigin,
      isSampleOrigin,
      travelers: options.travelers,
      pace: source.pace,
      sourceDays: sourceDaysWithCandidates,
      provider,
      routeTimeoutMs: deps.routeTimeoutMs,
      flightCheck: flightAvailability,
    });
    applyStopStatuses(scheduled.days, scheduled.stopStatuses);
    const passes = unavailableDestinationIds.length === 0 && scheduled.checks.every(check => check.status === "PASS");
    return {
      requirement: scheduled.requirement,
      days: scheduled.days,
      journeyPlan: scheduled.journeyPlan,
      checks: scheduled.checks,
      unavailableDestinationIds,
      passes,
      dayOffset: scheduled.dayOffset,
      wayToHaGiang: scheduled.wayToHaGiang,
      coach: scheduled.coach,
      ownVehicle: scheduled.ownVehicle,
      flightAvailability,
      warnings: scheduled.warnings,
    };
  }

  const requirement = referenceRequirement(source, options);
  if (requirement.journey) {
    // The day split stays as written (no boundary repartition); the outbound/return legs are routed and checked.
    const journey = await planJourney(requirement, referenceDays, provider, deps.routeTimeoutMs, false);
    const { checks, stopStatuses } = validatePlannerDays(requirement, journey.days, referenceDays.flat(), journey.travelOnlyDays);
    applyStopStatuses(journey.days, stopStatuses);
    const travel = checks.find(check => check.key === "TRAVEL_TIME")!;
    if (journey.check.status === "VIOLATION" || travel.status === "PASS") travel.status = journey.check.status;
    travel.issues.push(...journey.check.issues);
    const passes = unavailableDestinationIds.length === 0 && checks.every(check => check.status === "PASS");
    return { requirement, days: journey.days, journeyPlan: journey.journeyPlan, checks, unavailableDestinationIds, passes, dayOffset: 0, warnings: journey.warnings };
  }
  const routes = await resolvePlannerRoutes(plannerRoutePairs(referenceDays, requirement.transport), provider, deps.routeTimeoutMs);
  const days = schedulePlannerDays(requirement, referenceDays, routes);
  const { checks, stopStatuses } = validatePlannerDays(requirement, days, referenceDays.flat());
  applyStopStatuses(days, stopStatuses);
  const passes = unavailableDestinationIds.length === 0 && checks.every(check => check.status === "PASS");
  return { requirement, days, journeyPlan: null, checks, unavailableDestinationIds, passes, dayOffset: 0 };
}

/** Same as the AI planner: each stop shows the Validator's verdict for it, PASS when nothing was found. */
function applyStopStatuses(days: PlannerDay[], statuses: ReadonlyMap<string, PlannerDay["stops"][number]["validationStatus"]>) {
  for (const day of days) for (const stop of day.stops) stop.validationStatus = statuses.get(stop.destination.id) ?? "PASS";
}

/** Spec S4: "free time" is measured up to 17:00. A yardstick for the Admin, never a rule or a threshold. */
export const DAY_SUMMARY_REFERENCE_MINUTE = 17 * 60;
export type ReferenceDaySummary = {
  day: number;
  date: string | null;
  stopCount: number;
  /** First stop's arrival and last stop's departure on the sample date; null when the day has no scheduled stop. */
  startMinute: number | null;
  endMinute: number | null;
  /** Minutes between the last departure and 17:00 (0 when the day runs past it); null without a clock. */
  idleBefore17Minutes: number | null;
  /** ADR-64 T9: populated on the final day when using system-scheduled Hà Nội coach check. */
  returnCoachLabel?: string | null;
};

/** Spec S4 + T9: per-day summary for the Admin check/publish screen (stops, first and last clock, time before 17:00, return coach on final day). */
export function daySummaries(plan: Pick<ReferencePlan, "days" | "coach">): ReferenceDaySummary[] {
  return plan.days.map((day, index) => {
    const clocked = day.stops.filter(stop => stop.arrivalMinute != null && stop.departureMinute != null);
    const startMinute = clocked.length ? Math.min(...clocked.map(stop => stop.arrivalMinute!)) : null;
    const endMinute = clocked.length ? Math.max(...clocked.map(stop => stop.departureMinute!)) : null;
    const isLast = index === plan.days.length - 1;
    const coachLabel = isLast && plan.coach ? plan.coach.return.label : undefined;
    return {
      day: day.day, date: day.date, stopCount: day.stops.length, startMinute, endMinute,
      idleBefore17Minutes: endMinute == null ? null : Math.max(0, DAY_SUMMARY_REFERENCE_MINUTE - endMinute),
      ...(coachLabel !== undefined ? { returnCoachLabel: coachLabel } : {}),
    };
  });
}

/** Short, traveler-facing list of what blocks a plan, by day and place. */
export function planIssues(plan: ReferencePlan, names: ReadonlyMap<string, string>) {
  return plan.checks.flatMap(check => check.status === "PASS" ? [] : check.issues.map(issue => ({
    check: check.key,
    status: check.status,
    code: issue.code,
    day: issue.day,
    destinationId: issue.destinationId,
    message: `${issue.day ? `Ngày ${issue.day}` : "Cả lịch"}${issue.destinationId ? ` · ${names.get(issue.destinationId) ?? "Điểm đến"}` : ""}: ${issue.message}`,
  })));
}

/** The scheduled plan as a Save proposal; clocks come from the scheduler, never from the reference text. */
export function referencePlanToProposal(plan: ReferencePlan): TripProposal {
  return {
    ...(plan.requirement.journey ? { journey: structuredClone(plan.requirement.journey) } : {}),
    startDate: plan.requirement.startDate,
    durationDays: plan.requirement.durationDays,
    transport: plan.requirement.transport,
    ...(plan.requirement.dayRhythm ? { dayRhythm: structuredClone(plan.requirement.dayRhythm) } : {}),
    days: plan.days.map(day => ({
      dayIndex: day.day,
      visits: day.stops.map(stop => ({
        destinationId: stop.destination.id,
        startMinute: stop.arrivalMinute ?? 480,
        plannedDurationMinutes: Math.min(stop.visitDurationMinutes, Math.max(1, 1440 - (stop.arrivalMinute ?? 480))),
        ...(stop.userChosenDuration ? { userChosenDuration: true as const } : {}),
        order: stop.order,
      })),
    })),
  };
}
