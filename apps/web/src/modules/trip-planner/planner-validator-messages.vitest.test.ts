import { describe, expect, it } from "vitest";

import { candidates, fakeRoutes, referenceTime, requirement } from "./__fixtures__/planner-fixtures";
import { createPlannerService } from "./planner-service";
import { validatePlannerDays } from "./planner-validator";

describe("a stop that does not fit the day", () => {
  it("reports why it does not fit, and does not claim the date or opening hours are missing", async () => {
    const service = createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes: fakeRoutes, now: () => referenceTime });
    const result = await service.propose("u", "no-slot-message", requirement);
    const days = structuredClone(result.days);
    const stop = days[0]!.stops[0]!;
    // The traveler asked for 13:40 + 299 minutes: the scheduler could not place it inside the day.
    Object.assign(stop, { scheduleState: "UNSCHEDULED", arrivalMinute: null, departureMinute: null, visitDurationMinutes: 299 });

    const issues = validatePlannerDays(result.requirement, days, candidates).checks.flatMap(check => check.issues).filter(issue => issue.destinationId === stop.destination.id);
    expect(issues.map(issue => issue.code)).toContain("NO_TIME_SLOT");
    expect(issues.map(issue => issue.code)).not.toContain("OPENING_UNKNOWN");
    expect(issues.map(issue => issue.code)).not.toContain("OUTSIDE_OPENING_HOURS");
    const noSlot = issues.find(issue => issue.code === "NO_TIME_SLOT")!;
    expect(noSlot.message).toMatch(/\d{2}:\d{2}–\d{2}:\d{2}/);
    expect(noSlot.message).toMatch(/thời lượng dừng|bắt đầu sớm hơn/);
    // The window the scheduler used, not a fixed 18:00: a relaxed trip ends at 17:00.
    const relaxed = validatePlannerDays({ ...result.requirement, pace: "RELAXED", dayRhythm: undefined }, days, candidates).checks.flatMap(check => check.issues).find(issue => issue.code === "NO_TIME_SLOT")!;
    expect(relaxed.message).toContain("08:00–17:00");
  });
});
