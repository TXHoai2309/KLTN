import { driveWithRest } from "../trip-origin/rest-policy";
import { buildCoachReturnAndAccessLeg, computeCoachHubDepartMinute, estimateTrainToHaNoi, routeCoachRoadFromOrigin } from "../trip-origin/system-scheduled-journey";
import {
  haGiangCityHubOrigin,
  haNoiDefaultOrigin,
  isHubTransferWay,
  SYSTEM_SCHEDULED_DEFAULTS,
  type OriginSelection,
  type WayToHaGiang,
} from "../trip-origin/trip-origin-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { buildAccessLeg, type AccessLegInput, type AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { distanceToHaNoiKm, findEligibleDepartureAirport } from "../tripsage-chat/vietnam-airports";
import type { PlannerResult } from "./planner-contract";
import { PLANNING_WINDOW } from "./planner-engine";
import { estimateSeconds } from "./planner-geography";
import type { RouteProvider } from "./planner-routes";

export type PlanningJourney = { requirement: TripRequirementInput; homeOrigin: OriginSelection | null; way: WayToHaGiang | null; rentInHaNoi?: boolean };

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
    // No first stop yet: the 04:30 night coach and the planning window give the hub departure, without a routing call.
    const departureMinute = await computeCoachHubDepartMinute({ firstStop: null, transport: "MOTORCYCLE", provider, ...(timeoutMs ? { timeoutMs } : {}) });
    return {
      requirement: { ...requirement, transport: "MOTORCYCLE", journey: { origin: haGiangCityHubOrigin(), departureMinute, returnDepartureMinute: null, wayToHaGiang: way } },
      homeOrigin, way,
    };
  }

  if (chosenClock) return { requirement, homeOrigin, way };
  return { requirement: { ...requirement, journey: { ...journey, departureMinute: systemDepartureFrom(homeOrigin, requirement.transport) } }, homeOrigin, way };
}

/** The estimated coach (and flight/train to Hà Nội) around a hub-based plan; null for own vehicle or without an origin. */
export async function accessLegFor(result: Pick<PlannerResult, "requirement" | "journeyPlan">, planning: PlanningJourney, provider: RouteProvider, timeoutMs?: number): Promise<AccessLegPart | null> {
  if (planning.rentInHaNoi && planning.homeOrigin) return rentalAccessLeg(planning.homeOrigin, planning.way === "FLIGHT_COACH" ? "FLIGHT" : "TRAIN", result.requirement.companions?.groupSize ?? 1);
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

/**
 * Đợt B: the flight or train between home and Hà Nội around a drive on a vehicle rented in Hà Nội. Estimated duration;
 * the price comes from the approved table or is "chưa có giá" (`buildAccessLeg`), never invented. The traveler should
 * reach Hà Nội the evening before the 06:00 drive, so no clock is suggested here.
 */
function rentalAccessLeg(home: OriginSelection, mode: "FLIGHT" | "TRAIN", travelers: number): AccessLegPart {
  let there: AccessLegInput["outbound"][number], back: AccessLegInput["outbound"][number];
  if (mode === "TRAIN") {
    const train = estimateTrainToHaNoi(home);
    there = { mode, from: home.label, to: "Ga Hà Nội", durationMinutes: train.durationMinutes, priceVndPerPerson: 0, distanceKm: train.distanceKm };
    back = { ...there, from: "Ga Hà Nội", to: home.label };
  } else {
    const geo = findEligibleDepartureAirport(home);
    const code = (geo.eligible ? geo.airport : geo.nearestAirport).code;
    // Same estimated flight duration as the flight + coach way (no live flight lookup in the deterministic form).
    const durationMinutes = Math.max(70, Math.min(150, Math.round((distanceToHaNoiKm(home) / 700) * 60 + 35)));
    there = { mode, from: `${home.label} (${code})`, to: "Sân bay Nội Bài (HAN)", durationMinutes, priceVndPerPerson: 0, originAirport: code, destinationAirport: "HAN" };
    back = { ...there, from: there.to, to: there.from, originAirport: "HAN", destinationAirport: code };
  }
  return buildAccessLeg({ hubId: "HA_NOI", outbound: [there], return: [back] }, home.label, travelers);
}

/**
 * Bước 3 (form cost range): the estimated access leg straight from the form, without any routing call; null for a drive
 * from home or without an origin/date. Same builders as the planner, so the form and the plan agree.
 */
export function estimatedAccessLeg(requirement: TripRequirementInput, travelers: number): AccessLegPart | null {
  const journey = requirement.journey;
  const home = journey?.origin?.confirmed ? journey.origin : null;
  const way = journey?.wayToHaGiang;
  if (!home || !way || !isHubTransferWay(way) || !requirement.startDate) return null;
  if (rentsInHaNoi(journey)) return rentalAccessLeg(home, way === "FLIGHT_COACH" ? "FLIGHT" : "TRAIN", travelers);
  return buildCoachReturnAndAccessLeg({ homeOrigin: home, startDate: requirement.startDate, sightseeingDays: requirement.durationDays, arrivalAtHubMinute: null, wayToHaGiang: way, travelers }).accessLeg;
}
