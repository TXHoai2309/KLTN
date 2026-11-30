import { describe, expect, it } from "vitest";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { dayWindow, earliestDepartureMinute, morningDepartureMinute, schedulePlannerDays, selectPlannerDays } from "./planner-engine";
import { validatePlannerDays } from "./planner-validator";
import { candidate, requirement } from "./__fixtures__/planner-fixtures";

// ADR-62: per-day visit windows (05:00–21:00), default 08:00 to the trip's day end.
const rhythm = (days: { day: number; startMinute?: number; endMinute?: number }[]) => ({ lunchMinutes: 60, dayEndMinute: 1080, days });
const opens = (opensAtMinute: number, closesAtMinute: number) => ({
  openingDays: (["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const)
    .map(dayOfWeek => ({ dayOfWeek, status: "OPEN" as const, intervals: [{ opensAtMinute, closesAtMinute }] })),
});

describe("ADR-62 day windows", () => {
  it("keeps 08:00 to the trip day end when no window is set", () => {
    expect(dayWindow(requirement, 0)).toEqual({ startMinute: 480, endMinute: 1080 });
    expect(dayWindow({ ...requirement, pace: "RELAXED" }, 1)).toEqual({ startMinute: 480, endMinute: 1020 });
    expect(morningDepartureMinute(requirement, 1)).toBe(450);
    expect(earliestDepartureMinute(requirement, 1)).toBe(360);
  });

  it("applies a per-day override only to that day", () => {
    const early = { ...requirement, dayRhythm: rhythm([{ day: 2, startMinute: 300, endMinute: 1200 }]) };
    expect(dayWindow(early, 0)).toEqual({ startMinute: 480, endMinute: 1080 });
    expect(dayWindow(early, 1)).toEqual({ startMinute: 300, endMinute: 1200 });
    expect(morningDepartureMinute(early, 1)).toBe(270);
    expect(earliestDepartureMinute(early, 1)).toBe(180);
  });

  it("lets ADR-60's Day 1 start open the window before 08:00", () => {
    expect(dayWindow({ ...requirement, dayRhythm: { lunchMinutes: 60, dayEndMinute: 1080, firstDayStartMinute: 330 } }, 0).startMinute).toBe(330);
  });

  it("rejects windows outside 05:00–21:00, inverted windows and duplicate days", () => {
    const parse = (days: unknown) => tripRequirementInputSchema.safeParse({ ...requirement, dayRhythm: { lunchMinutes: 60, dayEndMinute: 1080, days } }).success;
    expect(parse([{ day: 1, startMinute: 300, endMinute: 1260 }])).toBe(true);
    expect(parse([{ day: 1, startMinute: 299 }])).toBe(false);
    expect(parse([{ day: 1, endMinute: 1261 }])).toBe(false);
    expect(parse([{ day: 1, startMinute: 900, endMinute: 600 }])).toBe(false);
    expect(parse([{ day: 1, startMinute: 300 }, { day: 1, endMinute: 1200 }])).toBe(false);
    expect(parse([{ day: 1 }])).toBe(false);
  });

  it("schedules a sunrise stop at 05:30 when the day opens at 05:00 and the place is open", () => {
    const viewpoint = candidate("cloud", { suggestedDurationMinutes: 60, minimumDurationMinutes: 30, ...opens(300, 1110) });
    const early = { ...requirement, durationDays: 1, dayRhythm: rhythm([{ day: 1, startMinute: 330 }]) };
    const days = schedulePlannerDays(early, [[viewpoint]], new Map());
    expect(days[0]!.stops[0]!.arrivalMinute).toBe(330);
    expect(validatePlannerDays(early, days, [viewpoint]).checks.find(check => check.key === "SCHEDULE_CONFLICTS")?.status).toBe("PASS");
  });

  it("never places a visit before the place opens, even in an early window", () => {
    const museum = candidate("museum", { ...opens(420, 1020) });
    const early = { ...requirement, durationDays: 1, dayRhythm: rhythm([{ day: 1, startMinute: 300 }]) };
    expect(schedulePlannerDays(early, [[museum]], new Map())[0]!.stops[0]!.arrivalMinute).toBe(420);
  });

  it("allows a visit to end after 18:00 only inside a later window", () => {
    const night = candidate("night", { suggestedDurationMinutes: 120, minimumDurationMinutes: 60, ...opens(1020, 1260) });
    const base = { ...requirement, durationDays: 1 };
    expect(schedulePlannerDays(base, [[night]], new Map())[0]!.stops[0]!.scheduleState).toBe("UNSCHEDULED");
    const late = { ...base, dayRhythm: rhythm([{ day: 1, endMinute: 1260 }]) };
    const days = schedulePlannerDays(late, [[night]], new Map());
    expect(days[0]!.stops[0]).toMatchObject({ arrivalMinute: 1020, departureMinute: 1140, scheduleState: "PLANNED" });
    expect(validatePlannerDays(late, days, [night]).checks.find(check => check.key === "SCHEDULE_CONFLICTS")?.status).toBe("PASS");
  });

  it("selects an early-only place for the day whose window reaches it", () => {
    const dawn = candidate("dawn", { suggestedDurationMinutes: 60, minimumDurationMinutes: 30, ...opens(300, 420) });
    expect(selectPlannerDays({ ...requirement, durationDays: 1 }, [dawn]).flat()).toEqual([]);
    expect(selectPlannerDays({ ...requirement, durationDays: 1, dayRhythm: rhythm([{ day: 1, startMinute: 300 }]) }, [dawn]).flat().map(c => c.id)).toEqual(["dawn"]);
  });

  it("uses the trip day index when a single day is scheduled as a slice", () => {
    const viewpoint = candidate("cloud", { ...opens(300, 1110) });
    const early = { ...requirement, durationDays: 2, dayRhythm: rhythm([{ day: 2, startMinute: 300 }]) };
    expect(schedulePlannerDays(early, [[viewpoint]], new Map())[0]!.stops[0]!.arrivalMinute).toBe(480);
    expect(schedulePlannerDays(early, [[viewpoint]], new Map(), undefined, 1)[0]!.stops[0]!.arrivalMinute).toBe(300);
  });
});
