import { driveWithRest } from "../trip-origin/rest-policy";
import { buildCoachReturnAndAccessLeg, computeCoachHubDepartMinute, routeCoachRoadFromOrigin } from "../trip-origin/system-scheduled-journey";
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
import type { PlannerResult } from "./planner-contract";
import { PLANNING_WINDOW } from "./planner-engine";
import { estimateSeconds } from "./planner-geography";
import type { RouteProvider } from "./planner-routes";

export type PlanningJourney = { requirement: TripRequirementInput; homeOrigin: OriginSelection | null; way: WayToHaGiang | null };

/**
 * ADR-64 for the `/trips/new` form: once the traveler picked the way to Hà Giang, the clocks are system-scheduled.
 * - Coach, flight + coach, train + coach: the checked itinerary starts and ends at the TP Hà Giang hub on a rented
 *   motorbike; the coach/flight/train part is an estimate shown beside it (`accessLegFor`), never Validator input.
 * - Own vehicle without a chosen clock: a deterministic departure from the distance home → TP Hà Giang.
 * A clock the traveler chose (`travelerClocks: ["DEPARTURE"]`) is kept. A journey without a way is left untouched.
 */
export async function planningRequirement(requirement: TripRequirementInput, provider: RouteProvider, timeoutMs?: number): Promise<PlanningJourney> {
  const journey = requirement.journey;
  const homeOrigin = journey?.origin?.confirmed ? journey.origin : null;
  const way = journey?.wayToHaGiang ?? null;
  if (!journey || !homeOrigin || !way) return { requirement, homeOrigin, way };

  if (isHubTransferWay(way)) {
    // No first stop yet: the 04:30 night coach and the planning window give the hub departure, without a routing call.
    const departureMinute = await computeCoachHubDepartMinute({ firstStop: null, transport: "MOTORCYCLE", provider, ...(timeoutMs ? { timeoutMs } : {}) });
    return {
      requirement: { ...requirement, transport: "MOTORCYCLE", journey: { origin: haGiangCityHubOrigin(), departureMinute, returnDepartureMinute: null, wayToHaGiang: way } },
      homeOrigin, way,
    };
  }

  if (journey.departureMinute != null && journey.travelerClocks?.includes("DEPARTURE")) return { requirement, homeOrigin, way };
  const driveSeconds = estimateSeconds(homeOrigin, haGiangCityHubOrigin(), requirement.transport);
  const totalMinutes = Math.ceil(driveSeconds / 60) + driveWithRest(driveSeconds, 0, requirement.transport).restMinutes;
  const departureMinute = totalMinutes > SYSTEM_SCHEDULED_DEFAULTS.ownVehicleFarThresholdMinutes
    ? SYSTEM_SCHEDULED_DEFAULTS.ownVehicleOutboundDayDepartMinute
    : Math.min(8 * 60, Math.max(5 * 60, Math.floor((PLANNING_WINDOW.startMinute - totalMinutes) / 5) * 5));
  return { requirement: { ...requirement, journey: { ...journey, departureMinute } }, homeOrigin, way };
}

/** The estimated coach (and flight/train to Hà Nội) around a hub-based plan; null for own vehicle or without an origin. */
export async function accessLegFor(result: Pick<PlannerResult, "requirement" | "journeyPlan">, planning: PlanningJourney, provider: RouteProvider, timeoutMs?: number): Promise<AccessLegPart | null> {
  if (!planning.homeOrigin || !planning.way || !isHubTransferWay(planning.way) || !result.requirement.startDate) return null;
  const multiModal = planning.way === "FLIGHT_COACH" || planning.way === "TRAIN_COACH";
  const road = await routeCoachRoadFromOrigin({ origin: multiModal ? haNoiDefaultOrigin() : planning.homeOrigin, provider, ...(timeoutMs ? { timeoutMs } : {}) });
  const returnLeg = result.journeyPlan?.legs.find(leg => leg.kind === "RETURN");
  const { accessLeg } = buildCoachReturnAndAccessLeg({
    homeOrigin: planning.homeOrigin,
    startDate: result.requirement.startDate,
    sightseeingDays: result.requirement.durationDays,
    arrivalAtHubMinute: returnLeg?.route.status === "VERIFIED" ? returnLeg.endMinute : null,
    wayToHaGiang: planning.way,
    ...(multiModal
      // No flight lookup in the deterministic form: the builder uses its estimated flight duration.
      ? { haNoiToHgRoad: road }
      : { roadDistanceKm: road.distanceKm, roadDurationMinutes: road.durationMinutes }),
  });
  return accessLeg;
}
