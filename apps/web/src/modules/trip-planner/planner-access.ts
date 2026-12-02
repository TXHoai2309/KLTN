import { driveWithRest } from "../trip-origin/rest-policy";
import { buildCoachReturnAndAccessLeg, coachOutboundOnTimetable, computeCoachHubDepartMinute, homeCoachClocks, routeCoachRoadFromOrigin } from "../trip-origin/system-scheduled-journey";
import {
  haGiangCityHubOrigin,
  haNoiDefaultOrigin,
  isHubTransferWay,
  SYSTEM_SCHEDULED_DEFAULTS,
  type OriginSelection,
  type WayToHaGiang,
} from "../trip-origin/trip-origin-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { isFarOriginFromHaNoi } from "../tripsage-chat/vietnam-airports";
import { onwardCoachOf, viaHaNoiAccessLeg } from "./planner-far-access";
import type { PlannerResult } from "./planner-contract";
import { PLANNING_WINDOW } from "./planner-engine";
import { estimateSeconds } from "./planner-geography";
import type { RouteProvider } from "./planner-routes";

export type PlanningJourney = {
  requirement: TripRequirementInput; homeOrigin: OriginSelection | null; way: WayToHaGiang | null; rentInHaNoi?: boolean;
  /** The coach clock the traveler chose for a direct coach from home; null keeps the system's night coach. */
  coachDepartMinute?: number | null;
};

/** True when the form asks to fly or take the train to Hà Nội and drive up on a vehicle rented there (đợt B). */
export const rentsInHaNoi = (journey: TripRequirementInput["journey"]) =>
  Boolean(journey?.rentInHaNoi && (journey.wayToHaGiang === "FLIGHT_COACH" || journey.wayToHaGiang === "TRAIN_COACH"));

/** Deterministic system departure for a drive from `origin`: early enough to reach TP Hà Giang for the planning window. */
function systemDepartureFrom(origin: OriginSelection, transport: TripRequirementInput["transport"]) {
  const driveSeconds = estimateSeconds(origin, haGiangCityHubOrigin(), transport);
  const totalMinutes = Math.ceil(driveSeconds / 60) + driveWithRest(driveSeconds, 0, transport).restMinutes;
  return totalMinutes > SYSTEM_SCHEDULED_DEFAULTS.ownVehicleFarThresholdMinutes
    ? SYSTEM_SCHEDULED_DEFAULTS.ownVehicleOutboundDayDepartMinute
    : Math.min(8 * 60, Math.max(5 * 60, Math.floor((PLANNING_WINDOW.startMinute - totalMinutes) / 5) * 5));
}

/**
 * ADR-64 for the `/trips/new` form: once the traveler picked the way to Hà Giang, the clocks are system-scheduled.
 * - Coach, flight + coach, train + coach: the checked itinerary starts and ends at the TP Hà Giang hub on a rented
 *   motorbike; the coach/flight/train part is an estimate shown beside it (`accessLegFor`), never Validator input.
 * - Flight/train to Hà Nội + a vehicle rented there (đợt B): an own-vehicle trip from Hà Nội on the chosen vehicle; the
 *   flight/train is the estimate shown beside it.
 * - Own vehicle without a chosen clock: a deterministic departure from the distance home → TP Hà Giang.
 * A clock the traveler chose (`travelerClocks: ["DEPARTURE"]`) is kept. A journey without a way is left untouched.
 */
export async function planningRequirement(requirement: TripRequirementInput, provider: RouteProvider, timeoutMs?: number): Promise<PlanningJourney> {
  const journey = requirement.journey;
  const homeOrigin = journey?.origin?.confirmed ? journey.origin : null;
  const way = journey?.wayToHaGiang ?? null;
  if (!journey || !homeOrigin || !way) return { requirement, homeOrigin, way };

  const chosenClock = journey.departureMinute != null && journey.travelerClocks?.includes("DEPARTURE");
  if (rentsInHaNoi(journey)) {
    const { rentInHaNoi: _form, ...rest } = journey;
    const origin = hubOrigin("HA_NOI");
    return {
      requirement: { ...requirement, journey: { ...rest, origin, departureMinute: chosenClock ? journey.departureMinute : systemDepartureFrom(origin, requirement.transport), returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } },
      homeOrigin, way, rentInHaNoi: true,
    };
  }

  if (isHubTransferWay(way)) {
    // A direct coach from home leaves at the clock the traveler chose (ADR-65). Through Hà Nội the clock is the start of
    // the first leg, not the coach, so those ways keep the system's night coach.
    const coachDepartMinute = chosenClock && way === "COACH" && !isFarOriginFromHaNoi(homeOrigin) ? journey.departureMinute : null;
    const coachArriveMinute = coachDepartMinute == null ? undefined
      // The same timetable coach as the access leg, so Day 1 starts after the coach that really runs.
      : coachOutboundOnTimetable(homeCoachClocks(homeOrigin, false, "outbound"), coachDepartMinute, (await routeCoachRoadFromOrigin({ origin: homeOrigin, provider, ...(timeoutMs ? { timeoutMs } : {}) })).durationMinutes).arriveMinute;
    // No first stop yet: the coach's arrival (04:30 night coach by default) and the planning window give the hub departure.
    const departureMinute = await computeCoachHubDepartMinute({ firstStop: null, transport: "MOTORCYCLE", provider, ...(timeoutMs ? { timeoutMs } : {}), ...(coachArriveMinute != null ? { coachArriveMinute } : {}) });
    return {
      requirement: { ...requirement, transport: "MOTORCYCLE", journey: { origin: haGiangCityHubOrigin(), departureMinute, returnDepartureMinute: null, wayToHaGiang: way } },
      homeOrigin, way, coachDepartMinute,
    };
  }

  if (chosenClock) return { requirement, homeOrigin, way };
  return { requirement: { ...requirement, journey: { ...journey, departureMinute: systemDepartureFrom(homeOrigin, requirement.transport) } }, homeOrigin, way };
}

/** The estimated coach (and flight/train to Hà Nội) around a hub-based plan; null for own vehicle or without an origin. */
export async function accessLegFor(result: Pick<PlannerResult, "requirement" | "journeyPlan">, planning: PlanningJourney, provider: RouteProvider, timeoutMs?: number): Promise<AccessLegPart | null> {
  const home = planning.homeOrigin, way = planning.way;
  if (!home || !way || !isHubTransferWay(way) || !result.requirement.startDate) return null;
  const viaHaNoi = Boolean(planning.rentInHaNoi) || way !== "COACH" || isFarOriginFromHaNoi(home);
  const road = planning.rentInHaNoi ? null : await routeCoachRoadFromOrigin({ origin: viaHaNoi ? haNoiDefaultOrigin() : home, provider, ...(timeoutMs ? { timeoutMs } : {}) });
  const returnLeg = result.journeyPlan?.legs.find(leg => leg.kind === "RETURN");
  return accessLegOf({
    home, way, rentInHaNoi: Boolean(planning.rentInHaNoi), startDate: result.requirement.startDate, days: result.requirement.durationDays,
    travelers: result.requirement.companions?.groupSize ?? 1,
    arrivalAtHubMinute: returnLeg?.route.status === "VERIFIED" ? returnLeg.endMinute : null, road,
    coachDepartMinute: planning.coachDepartMinute ?? null,
  });
}

/**
 * One builder for the planner and the form estimate. A traveler near Hà Nội takes the night coach from home; a far one
 * (or any flight/train way) goes through Hà Nội (`viaHaNoiAccessLeg`), and a vehicle rented in Hà Nội ends the leg there.
 */
function accessLegOf(input: {
  home: OriginSelection; way: Exclude<WayToHaGiang, "OWN_VEHICLE">; rentInHaNoi: boolean; startDate: string; days: number; travelers: number;
  arrivalAtHubMinute: number | null; road: { distanceKm: number | null; durationMinutes: number } | null; coachDepartMinute: number | null;
}): AccessLegPart {
  const mode = input.way === "FLIGHT_COACH" ? "FLIGHT" : input.way === "TRAIN_COACH" ? "TRAIN" : "SLEEPER_BUS";
  if (input.rentInHaNoi && mode !== "SLEEPER_BUS") return viaHaNoiAccessLeg({ home: input.home, mode, travelers: input.travelers, onward: null });
  const viaHaNoi = mode !== "SLEEPER_BUS" || isFarOriginFromHaNoi(input.home);
  const { accessLeg } = buildCoachReturnAndAccessLeg({
    homeOrigin: input.home, startDate: input.startDate, sightseeingDays: input.days, arrivalAtHubMinute: input.arrivalAtHubMinute, travelers: input.travelers,
    // Through Hà Nội the builder only supplies the night coach Hà Nội ⇄ TP Hà Giang and its return clock.
    wayToHaGiang: viaHaNoi ? "TRAIN_COACH" : "COACH",
    ...(viaHaNoi
      ? (input.road ? { haNoiToHgRoad: input.road } : {})
      : (input.road ? { roadDistanceKm: input.road.distanceKm, roadDurationMinutes: input.road.durationMinutes } : {})),
    ...(!viaHaNoi && input.coachDepartMinute != null ? { chosenOutboundDepartMinute: input.coachDepartMinute } : {}),
  });
  if (!viaHaNoi) return accessLeg;
  return viaHaNoiAccessLeg({ home: input.home, mode, travelers: input.travelers, onward: onwardCoachOf(accessLeg), lateReturnAdvisory: accessLeg.lateReturnAdvisory ?? null });
}
