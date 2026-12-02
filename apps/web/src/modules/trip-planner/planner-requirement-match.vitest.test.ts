import { describe, expect, it } from "vitest";

import { haGiangCityHubOrigin } from "../trip-origin/trip-origin-contract";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { isPlanningOf } from "./planner-requirement-match";

const HOME = { label: "Cầu Rồng, Đà Nẵng", latitude: 16.0611, longitude: 108.2277, source: "MANUAL" as const, confirmed: true };
const asked = (journey: unknown, transport: "CAR" | "MOTORCYCLE" = "CAR") => tripRequirementInputSchema.parse({ startDate: "2030-03-12", durationDays: 3, transport, journey });

describe("isPlanningOf (client check that a plan answers the request)", () => {
  it("accepts the same requirement", () => {
    const request = asked({ origin: HOME, departureMinute: 360, returnDepartureMinute: null });
    expect(isPlanningOf(request, structuredClone(request))).toBe(true);
  });
  it("accepts a coach way planned from the TP Hà Giang hub on a motorbike with a system clock", () => {
    const request = asked({ origin: HOME, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "FLIGHT_COACH" });
    const planned = { ...request, transport: "MOTORCYCLE" as const, journey: { origin: haGiangCityHubOrigin(), departureMinute: 315, returnDepartureMinute: null, wayToHaGiang: "FLIGHT_COACH" as const } };
    expect(isPlanningOf(request, planned)).toBe(true);
  });
  it("accepts an own-vehicle way with a system departure clock from the same origin", () => {
    const request = asked({ origin: HOME, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" });
    expect(isPlanningOf(request, { ...request, journey: { ...request.journey!, departureMinute: 360 } })).toBe(true);
  });
  it("rejects anything else: another way, another origin, another duration, or a changed chosen clock", () => {
    const coach = asked({ origin: HOME, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" });
    const hub = { origin: haGiangCityHubOrigin(), departureMinute: 315, returnDepartureMinute: null };
    expect(isPlanningOf(coach, { ...coach, transport: "MOTORCYCLE", journey: { ...hub, wayToHaGiang: "TRAIN_COACH" } })).toBe(false);
    expect(isPlanningOf(coach, { ...coach, transport: "MOTORCYCLE", journey: { ...hub, origin: HOME, wayToHaGiang: "COACH" } })).toBe(false);
    expect(isPlanningOf(coach, { ...coach, durationDays: 4, transport: "MOTORCYCLE", journey: { ...hub, wayToHaGiang: "COACH" } })).toBe(false);
    const own = asked({ origin: HOME, departureMinute: 600, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE", travelerClocks: ["DEPARTURE"] });
    expect(isPlanningOf(own, { ...own, journey: { ...own.journey!, departureMinute: 360 } })).toBe(false);
    expect(isPlanningOf(own, { ...own, transport: "MOTORCYCLE" })).toBe(false);
  });
});
