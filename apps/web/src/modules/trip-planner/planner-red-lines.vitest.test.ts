import { describe, expect, it } from "vitest";
import type { PlannerResult } from "./planner-contract";
import { derivePlanningPolicy, profileFromFlags } from "./planning-policy";
import { validateMealDaylightDrive, type DayLunch } from "./planner-red-lines";
import { validatePlannerDays } from "./planner-validator";
import { candidate, requirement as baseRequirement } from "./__fixtures__/planner-fixtures";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { buildDayTimeline } from "../tripsage-chat/tripsage-timeline";
import { PERSONA_CASES, runPersona } from "../tripsage-chat/__fixtures__/persona-cases";

const kids = derivePlanningPolicy(profileFromFlags(["YOUNG_CHILDREN"]), "CAR");
const adults = derivePlanningPolicy(profileFromFlags([]), "CAR");

describe("planning policy from the party profile (ticket 06, ADR-60 §3)", () => {
  it("gives a young child lower thresholds than adults", () => {
    expect(kids.pace).toBe("RELAXED");
    expect(adults.pace).toBe("PACKED");
    expect(kids.maxDailyDriveMinutes).toBeLessThan(adults.maxDailyDriveMinutes);
    expect(kids.maxLegMinutes).toBeLessThan(adults.maxLegMinutes);
    expect(kids.lunchWindow.latestStartMinute).toBeLessThan(adults.lunchWindow.latestStartMinute);
    expect(kids.darkBufferMinutes).toBeGreaterThan(adults.darkBufferMinutes);
    expect(kids.avoidTags).toContain("HIKE_STEEP");
  });
});

const stop = (id: string, arrival: number, departure: number, inboundMinutes: number | null) => ({
  destination: { id, latitude: 23.1, longitude: 105.2 }, arrivalMinute: arrival, departureMinute: departure,
  inbound: inboundMinutes === null ? null : { durationSeconds: inboundMinutes * 60 },
});
const leg = (day: number, kind: string, start: number, end: number, rest = 0) => ({ day, kind, startMinute: start, endMinute: end, restMinutes: rest, route: { status: "VERIFIED", durationSeconds: (end - start - rest) * 60 } });
/** The 06a4bbcf v1 shape: day 1 lunch 16:05, day 3 back at 20:14 (report 19 §3.2). */
const case06a4 = {
  requirement: { journey: { origin: { latitude: 22.8, longitude: 104.98 } } },
  days: [
    { day: 1, date: "2026-12-05", stops: [stop("a", 495, 600, 60), stop("b", 620, 740, 20), stop("c", 905, 965, 110)] },
    { day: 2, date: "2026-12-06", stops: [stop("d", 540, 660, 60), stop("e", 780, 900, 60)] },
    { day: 3, date: "2026-12-07", stops: [stop("f", 540, 600, 30), stop("g", 600, 780, 20), stop("h", 840, 900, 30)] },
  ],
  journeyPlan: { legs: [
    leg(1, "OUTBOUND", 420, 480), leg(1, "TRANSFER", 600, 620), leg(1, "TRANSFER", 795, 905),
    leg(2, "TRANSFER", 480, 540), leg(2, "TRANSFER", 720, 780),
    leg(3, "TRANSFER", 510, 540), leg(3, "TRANSFER", 780, 800), leg(3, "RETURN", 1000, 1214, 30),
  ] },
} as unknown as PlannerResult;
const lunches = (entries: [number, DayLunch][]) => new Map(entries);

describe("MEAL_WINDOW, DAYLIGHT, DAILY_DRIVE (ticket 06, ADR-59 §4)", () => {
  it("06a4bbcf: lunch 16:05 and back at 20:14 give exactly two violations", () => {
    const checks = validateMealDaylightDrive({ result: case06a4, policy: kids, lunchByDay: lunches([[1, { startMinute: 965, endMinute: 1025 }], [2, { startMinute: 660, endMinute: 720 }], [3, { startMinute: 780, endMinute: 840 }]]) })
      .list(["MEAL_WINDOW", "DAYLIGHT", "DAILY_DRIVE"]);
    const violations = checks.flatMap(c => c.issues.filter(() => c.status === "VIOLATION").map(i => `${c.key}:${i.code}:${i.day}`));
    expect(violations).toEqual(["MEAL_WINDOW:LUNCH_LATE:1", "DAYLIGHT:ARRIVE_AFTER_DARK:3"]);
    expect(checks.find(c => c.key === "DAILY_DRIVE")?.status).toBe("PASS");
  });

  it("a standard plan passes all three", () => {
    const standard = { ...case06a4, days: case06a4.days.map(d => (d.day === 1 ? { ...d, stops: d.stops.slice(0, 2) } : d)),
      journeyPlan: { legs: case06a4.journeyPlan!.legs.map(l => (l.kind === "RETURN" ? { ...l, startMinute: 900, endMinute: 990 } : l)) } } as unknown as PlannerResult;
    const checks = validateMealDaylightDrive({ result: standard, policy: kids, lunchByDay: lunches([[1, { startMinute: 740, endMinute: 800 }], [2, { startMinute: 660, endMinute: 720 }], [3, { startMinute: 780, endMinute: 840 }]]) })
      .list(["MEAL_WINDOW", "DAYLIGHT", "DAILY_DRIVE"]);
    expect(checks.map(c => c.status)).toEqual(["PASS", "PASS", "PASS"]);
  });

  it("missing route or date is INSUFFICIENT_DATA, never PASS", () => {
    const noDate = { ...case06a4, days: case06a4.days.map(d => ({ ...d, date: null })), journeyPlan: undefined } as unknown as PlannerResult;
    const checks = validateMealDaylightDrive({ result: noDate, policy: adults, lunchByDay: lunches([]) }).list(["DAYLIGHT"]);
    expect(checks[0]!.status).toBe("INSUFFICIENT_DATA");
  });

  it("the same day is fine for adults and too long for a young child", () => {
    const long = { ...case06a4, days: [case06a4.days[2]!], journeyPlan: { legs: [leg(3, "TRANSFER", 480, 560), leg(3, "RETURN", 900, 1150, 20)] } } as unknown as PlannerResult;
    const verdict = (policy: typeof kids) => validateMealDaylightDrive({ result: long, policy, lunchByDay: lunches([[3, { startMinute: 780, endMinute: 840 }]]) }).list(["DAILY_DRIVE"])[0]!.status;
    expect(verdict(adults)).toBe("PASS");
    expect(verdict(kids)).toBe("VIOLATION");
  });
});

describe("MOBILITY needs effort data for children and seniors (ticket 06, ADR-60 §5)", () => {
  const day = (effortLevel?: "EASY") => [{ day: 1, date: "2027-01-01", stops: [{ order: 1, destination: { id: "a" }, arrivalMinute: 480, departureMinute: 540, visitDurationMinutes: 60, scheduleState: "PLANNED", inbound: null }] }] as never;
  const withKids = tripRequirementInputSchema.parse({ ...baseRequirement, mobilityConstraints: { flags: ["YOUNG_CHILDREN"] } });
  it("is INSUFFICIENT_DATA when the stop has no effort level", () => {
    const { checks } = validatePlannerDays(withKids, day(), [candidate("a")]);
    expect(checks.find(c => c.key === "MOBILITY")).toMatchObject({ status: "INSUFFICIENT_DATA", issues: [{ code: "EFFORT_UNKNOWN" }] });
  });
  it("passes once the stop has an effort level", () => {
    const { checks } = validatePlannerDays(withKids, day(), [candidate("a", { effortLevel: "EASY" })]);
    expect(checks.find(c => c.key === "MOBILITY")?.status).toBe("PASS");
  });
});

describe("chat proposals carry red lines without losing Save (ticket 06)", () => {
  it("06a4bbcf proposal has the three red lines and the same five checks", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.plan!.redLines?.map(r => r.key)).toEqual(expect.arrayContaining(["MEAL_WINDOW", "DAYLIGHT", "DAILY_DRIVE"]));
    expect(run.plan!.checks).toHaveLength(5);
    expect(buildDayTimeline(run.plan!).days.flatMap(d => d.items).some(i => i.description === "Nghỉ trưa muộn (lịch liên tục qua trưa)")).toBe(false);
  });
});
