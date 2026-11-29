import { describe, expect, it } from "vitest";
import { buildDayTimeline } from "./tripsage-timeline";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/**
 * Ticket 20 (spec Testing Decisions): regression for conversation 06a4bbcf-15df-4ed9-9708-f16cd8409a64, run offline with
 * the persona catalog and a designer-style day design (what a model sends under ADR-59).
 */
describe("06a4bbcf regression (ticket 20)", () => {
  it("meets every acceptance point of the spec", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const plan = run.plan!;
    const timeline = buildDayTimeline(plan);

    // không ăn trưa sau 14:00
    const lunches = timeline.days.flatMap(d => d.items.filter(i => i.kind === "LUNCH" || (i.kind === "SOFT" && i.softKind === "MEAL")));
    expect(lunches.every(l => l.startMinute === null || l.startMinute <= 14 * 60)).toBe(true);
    expect(run.metrics.lateLunchDays).toEqual([]);
    // không lái sau khi tối
    expect(run.metrics.afterDarkDays).toEqual([]);
    expect(plan.redLines!.find(r => r.key === "DAYLIGHT")!.issues.filter(i => i.code === "ARRIVE_AFTER_DARK")).toEqual([]);
    // có Lũng Cú
    expect(plan.days.flatMap(d => d.stops.map(s => s.destination.id))).toContain("lung-cu");
    // ít nhất 2 khung săn mây
    expect(run.metrics.cloudSunriseBlocks).toBeGreaterThanOrEqual(2);
    // chợ phiên CN 6/12
    expect(plan.days.find(d => d.stops.some(s => s.destination.id === "cho-dong-van"))?.date).toBe("2026-12-06");
    // ngày đến có hoạt động
    expect(run.metrics.accessLeg).toMatchObject({ arrivalDayUsed: true, startsAfterArrival: true, departureDayUsed: true, endsBeforeDeparture: true });
    // 4 đêm × 1 phòng
    expect([run.metrics.nights, run.metrics.rooms]).toEqual([4, 1]);
    // không hỏi lại "tự lái hay tài xế"
    expect(run.metrics.repeatedQuestions).toEqual([]);
    // hồ sơ đoàn và nhịp
    expect(plan.requirement.pace).toBe("RELAXED");
    expect(plan.requirement.mobilityConstraints?.flags).toContain("YOUNG_CHILDREN");
  });
});
