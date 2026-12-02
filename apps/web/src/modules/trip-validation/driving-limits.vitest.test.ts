import { describe, expect, it } from "vitest";

import type { JourneyPlan } from "../trip-origin/journey-route-contract";
import { drivingLimitChecks, UNAVOIDABLE_DRIVING_CODES } from "./driving-limits";

type Leg = JourneyPlan["legs"][number];
const verified = (minutes: number) => ({ status: "VERIFIED" as const, reason: null, durationSeconds: minutes * 60, distanceMeters: minutes * 500, provider: "GOOGLE_MAPS" as const });
const missing = { status: "INSUFFICIENT_DATA" as const, reason: "UNAVAILABLE" as const, durationSeconds: null, distanceMeters: null, provider: null };
const leg = (day: number, startMinute: number | null, route: Leg["route"], kind: Leg["kind"] = "TRANSFER"): Leg => ({
  kind, day, route, startMinute, endMinute: startMinute === null || route.durationSeconds === null ? null : startMinute + route.durationSeconds / 60, restMinutes: 0,
  from: kind === "OUTBOUND" ? { kind: "ORIGIN" } : { kind: "ATTRACTION", destinationId: `a${day}` },
  to: kind === "RETURN" ? { kind: "ORIGIN" } : { kind: "ATTRACTION", destinationId: `b${day}` },
});
const codes = (items: readonly { reasonCode: string }[]) => items.map(item => item.reasonCode).sort();

describe("drivingLimitChecks", () => {
  it("blocks a motorbike day leaving at 03:00 with almost 9 hours of riding, naming what no reordering can fix", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(1, 180, verified(530), "OUTBOUND")]);
    expect(codes(result.findings)).toEqual(["DRIVING_LEG_TOO_LONG", "NIGHT_DEPARTURE"]);
    expect(result.findings.every(finding => finding.status === "VIOLATION" && finding.group === "travelTime")).toBe(true);
    expect(result.findings.find(f => f.reasonCode === "DRIVING_LEG_TOO_LONG")!.message).toMatch(/8 giờ.*(nghỉ lại|xe khách)/);
  });
  it("calls a day too long when its legs add up past the limit but none does alone", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(1, 420, verified(300)), leg(1, 780, verified(240))]);
    expect(codes(result.findings)).toEqual(["DAILY_DRIVING_LIMIT"]);
  });
  it("calls late driving after a scheduled stop avoidable, unlike the traveler's own night departure", () => {
    expect(codes(drivingLimitChecks("MOTORCYCLE", [leg(1, 1260, verified(90), "RETURN")]).findings)).toEqual(["NIGHT_DRIVING"]);
  });
  it("lists the codes no reordering of stops can remove", () => {
    expect([...UNAVOIDABLE_DRIVING_CODES].sort()).toEqual(["DRIVING_LEG_TOO_LONG", "NIGHT_DEPARTURE"]);
  });
  it("only advises a motorbike day between 6 and 8 hours in daylight", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(1, 420, verified(240)), leg(1, 720, verified(180))]);
    expect(result.findings).toEqual([]);
    expect(codes(result.advisories)).toEqual(["DAILY_DRIVING_LONG"]);
  });
  it("uses the car thresholds: advise above 8 hours, block above 10", () => {
    expect(drivingLimitChecks("CAR", [leg(1, 360, verified(540))]).findings).toEqual([]);
    expect(codes(drivingLimitChecks("CAR", [leg(1, 360, verified(540))]).advisories)).toEqual(["DAILY_DRIVING_LONG"]);
    expect(codes(drivingLimitChecks("CAR", [leg(1, 360, verified(330)), leg(1, 720, verified(330))]).findings)).toEqual(["DAILY_DRIVING_LIMIT"]);
  });
  it("advises, but does not block, night driving by car", () => {
    const result = drivingLimitChecks("CAR", [leg(2, 1260, verified(120), "RETURN")]);
    expect(result.findings).toEqual([]);
    expect(codes(result.advisories)).toEqual(["NIGHT_DRIVING"]);
  });
  it("never counts a day with an unknown leg as within the limit", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(1, 420, verified(60)), leg(1, null, missing)]);
    expect(result.findings).toEqual([expect.objectContaining({ reasonCode: "DRIVING_HOURS_UNKNOWN", status: "INSUFFICIENT_DATA" })]);
  });
  it("names the day of a day-level finding so it can be shown under that day", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(2, 420, verified(270)), leg(2, 720, verified(270)), leg(3, 420, verified(420))]);
    expect(result.findings[0]).toMatchObject({ reasonCode: "DAILY_DRIVING_LIMIT", dayIndex: 2 });
    expect(result.advisories[0]).toMatchObject({ reasonCode: "DAILY_DRIVING_LONG", dayIndex: 3 });
  });
  it("counts each day separately", () => {
    const result = drivingLimitChecks("MOTORCYCLE", [leg(1, 420, verified(300)), leg(2, 420, verified(300))]);
    expect(result.findings).toEqual([]);
    expect(result.advisories).toEqual([]);
  });
});
