import { describe, expect, it } from "vitest";
import { weekdays } from "../destination/destination-contract";
import { candidate, requirement as baseRequirement } from "../trip-planner/__fixtures__/planner-fixtures";
import { schedulePlannerDays, skippedLunch } from "../trip-planner/planner-engine";
import type { TravelLeg } from "../trip-planner/planner-contract";
import type { RouteProvider } from "../trip-planner/planner-routes";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { planJourney } from "./journey-planner";
import { COMPLETE_JOURNEY_FIXTURE } from "./trip-origin-fixtures";

// Day 3 of the reported trip (Thư thả): Phố cổ Đồng Văn 2 h, Mã Pì Lèng 1 h 30, Sông Nho Quế 3 h; drives 24 and 57 min.
const allDay = (id: string, minutes: number) => candidate(id, {
  suggestedDurationMinutes: minutes, minimumDurationMinutes: minutes,
  openingDays: weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN" as const, intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }] })),
});
const DRIVE: Record<string, number> = { a: 24, b: 24, c: 57 };
const leg = (from: string, to: string): TravelLeg => ({ fromDestinationId: from, toDestinationId: to, status: "VERIFIED", reason: null, durationSeconds: (DRIVE[to] ?? 30) * 60, distanceMeters: 10_000, provider: "STADIA_MAPS" });
const provider: RouteProvider = {
  route: async pair => leg(pair.from.id, pair.to.id),
  coordinateRoute: async () => ({ status: "VERIFIED", durationSeconds: 3600, distanceMeters: 40_000, provider: "STADIA_MAPS", reason: null }),
};
const relaxed = { ...baseRequirement, pace: "RELAXED" as const };
const [e, a, b, c] = [allDay("e", 60), allDay("a", 120), allDay("b", 90), allDay("c", 180)];

describe("lunch counts when splitting days", () => {
  it("flags a day where lunch was due but the next stop could not move (the reported Day 3)", () => {
    const [day] = schedulePlannerDays(relaxed, [[a, b, c]], new Map([["b", leg("a", "b")], ["c", leg("b", "c")]]), { starts: new Map([[1, 520]]), restBefore: new Map() });
    expect(day!.stops.map(stop => [stop.arrivalMinute, stop.departureMinute])).toEqual([[520, 640], [670, 760], [835, 1015]]);
    expect(skippedLunch(day!)).toBe(true);
    const [short] = schedulePlannerDays(relaxed, [[a, b]], new Map([["b", leg("a", "b")]]), { starts: new Map([[1, 520]]), restBefore: new Map() });
    expect(skippedLunch(short!)).toBe(false);
  });
  it("moves a stop to another day instead of dropping lunch", async () => {
    const trip = tripRequirementInputSchema.parse({ startDate: "2027-01-02", durationDays: 2, transport: "MOTORCYCLE", pace: "RELAXED", journey: { ...COMPLETE_JOURNEY_FIXTURE, departureMinute: 420 } });
    const planned = await planJourney(trip, [[e], [a, b, c]], provider, undefined, true);
    // Without the lunch cost this trip kept a, b and c together on Day 2 and skipped lunch.
    expect(planned.days.some(day => ["a", "b", "c"].every(id => day.stops.some(stop => stop.destination.id === id)))).toBe(false);
    expect(planned.days.some(skippedLunch)).toBe(false);
    expect(planned.check.status).toBe("PASS");
  });
});
