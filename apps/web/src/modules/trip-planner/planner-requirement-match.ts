import { haGiangCityHubOrigin, isHubTransferWay } from "../trip-origin/trip-origin-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { hubOrigin } from "../tripsage-chat/trip-hubs";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Client-safe check that a planner result answers this request. Exact match, or exactly the server's ADR-64 planning step
 * (`planningRequirement`): a coach way is planned from the TP Hà Giang hub on a rented motorbike with a system departure;
 * a flight/train way with a vehicle rented in Hà Nội is an own-vehicle trip from Hà Nội on that vehicle; an own vehicle
 * keeps its origin and only gains a system departure when the traveler chose none.
 */
export function isPlanningOf(request: TripRequirementInput, planned: TripRequirementInput): boolean {
  if (same(request, planned)) return true;
  const asked = request.journey, got = planned.journey;
  const way = asked?.wayToHaGiang;
  if (!asked || !got || !way || got.departureMinute == null) return false;
  const { journey: _a, transport: requestTransport, ...requestRest } = request;
  const { journey: _b, transport: plannedTransport, ...plannedRest } = planned;
  if (!same(requestRest, plannedRest)) return false;
  const chose = asked.travelerClocks?.includes("DEPARTURE") && asked.departureMinute != null;
  if (asked.rentInHaNoi && (way === "FLIGHT_COACH" || way === "TRAIN_COACH")) {
    const { rentInHaNoi: _form, ...rest } = asked;
    return plannedTransport === requestTransport && got.wayToHaGiang === "OWN_VEHICLE"
      && same({ ...got, departureMinute: chose ? got.departureMinute : asked.departureMinute }, { ...rest, origin: hubOrigin("HA_NOI"), wayToHaGiang: "OWN_VEHICLE" });
  }
  if (got.wayToHaGiang !== way) return false;
  if (isHubTransferWay(way)) {
    return plannedTransport === "MOTORCYCLE" && same(got.origin, haGiangCityHubOrigin()) && got.returnDepartureMinute === null;
  }
  return !chose && plannedTransport === requestTransport && same({ ...got, departureMinute: asked.departureMinute }, asked);
}
