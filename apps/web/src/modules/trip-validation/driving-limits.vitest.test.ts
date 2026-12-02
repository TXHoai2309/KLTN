import { describe, expect, it } from "vitest";

import type { JourneyPlan } from "../trip-origin/journey-route-contract";
import { validateItinerary } from "./trip-validation";
import { drivingAdvisories, withDrivingAdvisories } from "./driving-limits";

type Leg = JourneyPlan["legs"][number];
const verified = (minutes: number) => ({ status: "VERIFIED" as const, reason: null, durationSeconds: minutes * 60, distanceMeters: minutes * 500, provider: "GOOGLE_MAPS" as const });
const missing = { status: "INSUFFICIENT_DATA" as const, reason: "UNAVAILABLE" as const, durationSeconds: null, distanceMeters: null, provider: null };
const leg = (day: number, startMinute: number | null, route: Leg["route"], kind: Leg["kind"] = "TRANSFER"): Leg => ({
  kind, day, route, startMinute, endMinute: startMinute === null || route.durationSeconds === null ? null : startMinute + route.durationSeconds / 60, restMinutes: 0,
  from: kind === "OUTBOUND" ? { kind: "ORIGIN" } : { kind: "ATTRACTION", destinationId: `a${day}` },
  to: kind === "RETURN" ? { kind: "ORIGIN" } : { kind: "ATTRACTION", destinationId: `b${day}` },
});
const codes = (items: readonly { reasonCode: string }[]) => items.map(item => item.reasonCode).sort();

describe("drivingAdvisories (owner 2026-12-02: long or night driving is a yellow notice, never a block)", () => {
  it("warns about a motorbike day leaving at 03:00 with almost 9 hours of riding", () => {
    const result = drivingAdvisories("MOTORCYCLE", [leg(1, 180, verified(530), "OUTBOUND")]);
    expect(codes(result)).toEqual(["DAILY_DRIVING_LONG", "NIGHT_DRIVING"]);
    expect(result.find(item => item.reasonCode === "DAILY_DRIVING_LONG")).toMatchObject({ dayIndex: 1 });
    expect(result.find(item => item.reasonCode === "DAILY_DRIVING_LONG")!.message).toContain("6 giờ");
  });
  it("lets a motorbike ride up to 6 hours a day without a notice", () => {
    expect(drivingAdvisories("MOTORCYCLE", [leg(1, 420, verified(180)), leg(1, 720, verified(170))])).toEqual([]);
  });
  it("warns a car day above 8 hours", () => {
    expect(drivingAdvisories("CAR", [leg(1, 360, verified(470))])).toEqual([]);
    expect(codes(drivingAdvisories("CAR", [leg(1, 360, verified(540))]))).toEqual(["DAILY_DRIVING_LONG"]);
  });
  it("counts each day separately and skips legs without data", () => {
    expect(drivingAdvisories("MOTORCYCLE", [leg(1, 420, verified(300)), leg(2, 420, verified(300)), leg(2, null, missing)])).toEqual([]);
  });
  it("never blocks Save: the validation keeps its status and only gains notices", () => {
    const reference = new Date("2026-10-15T00:00:00.000Z");
    const visit = { visitId: "v", dayIndex: 1, order: 1, localDate: "2026-10-20", startMinute: 480, plannedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: [{ dayOfWeek: "TUESDAY" as const, status: "OPEN" as const, intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }] }] };
    const base = validateItinerary([visit], [], reference);
    const merged = withDrivingAdvisories(base, "MOTORCYCLE", [leg(1, 180, verified(600), "OUTBOUND")]);
    expect(merged.canConfirm).toBe(base.canConfirm);
    expect(merged.groups).toEqual(base.groups);
    expect(codes(merged.advisories ?? [])).toEqual(["DAILY_DRIVING_LONG", "NIGHT_DRIVING"]);
  });
});
