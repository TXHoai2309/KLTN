import { haGiangCityHubOrigin, isHubTransferWay } from "../trip-origin/trip-origin-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Client-safe check that a planner result answers this request. Exact match, or exactly the server's ADR-64 planning step
 * (`planningRequirement`): a coach way is planned from the TP Hà Giang hub on a rented motorbike with a system departure;
 * an own vehicle keeps its origin and only gains a system departure when the traveler chose none.
 */
export function isPlanningOf(request: TripRequirementInput, planned: TripRequirementInput): boolean {
  if (same(request, planned)) return true;
  const asked = request.journey, got = planned.journey;
  const way = asked?.wayToHaGiang;
  if (!asked || !got || !way || got.wayToHaGiang !== way || got.departureMinute == null) return false;
  const { journey: _a, transport: requestTransport, ...requestRest } = request;
  const { journey: _b, transport: plannedTransport, ...plannedRest } = planned;
  if (!same(requestRest, plannedRest)) return false;
  if (isHubTransferWay(way)) {
    return plannedTransport === "MOTORCYCLE" && same(got.origin, haGiangCityHubOrigin()) && got.returnDepartureMinute === null;
  }
  const chose = asked.travelerClocks?.includes("DEPARTURE") && asked.departureMinute != null;
  return !chose && plannedTransport === requestTransport && same({ ...got, departureMinute: asked.departureMinute }, asked);
}
