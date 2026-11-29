import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsagePlanPanel } from "@/components/tripsage-chat/tripsage-plan-panel";
import { deriveAccessLegSchedule, type AccessLegPart } from "./tripsage-access-leg";
import { buildDayTimeline } from "./tripsage-timeline";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 10 (ADR-59 §2): arrival and departure days are days of the plan, bounded by the bus clocks. */
const leg = (out: string, back: string): AccessLegPart => ({
  hubName: "TP Hà Giang (bến xe phía Nam)", homeCity: "Hà Nội", travelers: 3, outboundMinutes: 390, returnMinutes: 390, totalVnd: 0,
  outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", departTime: out, durationMinutes: 390, priceVndPerPerson: 0 }],
  return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", departTime: back, durationMinutes: 390, priceVndPerPerson: 0 }],
});

describe("access leg bounds the first and last day (ticket 10)", () => {
  it("03:30 → 10:00 and back at 13:30: day 1 is the arrival day from 10:45, the last day ends by 12:00", () => {
    expect(deriveAccessLegSchedule(leg("03:30", "13:30"), { startDate: "2026-12-05", durationDays: 3, tripStartDate: "2026-12-04", tripEndDate: "2026-12-08" }))
      .toEqual({ startDate: "2026-12-04", durationDays: 5, tripStartDate: "2026-12-04", tripEndDate: "2026-12-08", departureMinute: 645, returnDeadlineMinute: 720 });
  });
  it("a 21:00 night bus both ways adds no empty day", () => {
    expect(deriveAccessLegSchedule(leg("21:00", "21:00"), { startDate: "2026-12-19", durationDays: 3 }))
      .toEqual({ startDate: "2026-12-19", durationDays: 3, tripStartDate: "2026-12-18", tripEndDate: "2026-12-22", departureMinute: 420, returnDeadlineMinute: 1080 });
  });
  it("an early-morning return leaves the departure day out", () => {
    expect(deriveAccessLegSchedule(leg("21:00", "06:00"), { startDate: "2026-12-19", durationDays: 3, tripEndDate: "2026-12-21" })).toMatchObject({ durationDays: 2 });
  });
});

describe("06a4bbcf travel days (ticket 10)", () => {
  it("day 1 has at least 2 blocks after 10:30 and the last day ends before 12:00", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.tripInfo).toMatchObject({ startDate: "2026-12-04", durationDays: 5, departureMinute: 645, returnDeadlineMinute: 720 });
    const timeline = buildDayTimeline(run.plan!);
    const day1 = timeline.days[0]!.items.filter(i => (i.kind === "VISIT" || i.kind === "SOFT" || i.kind === "LUNCH") && (i.startMinute ?? 0) >= 630);
    expect(day1.length).toBeGreaterThanOrEqual(2);
    const lastDay = run.plan!.days.at(-1)!;
    const lastEnd = run.plan!.journeyPlan?.legs.find(l => l.day === lastDay.day && l.kind === "RETURN")?.endMinute ?? lastDay.stops.at(-1)!.departureMinute!;
    expect(lastEnd).toBeLessThanOrEqual(720);
    expect(run.metrics.accessLeg).toMatchObject({ arrivalDayUsed: true, departureDayUsed: true });
  });

  it("the panel shows the bus card inside day 1, without a separate travel tab", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const html = renderToStaticMarkup(createElement(TripsagePlanPanel, {
      proposal: run.plan!, cost: run.cost, accessLeg: run.accessLeg, tripInfo: run.tripInfo, suggestions: [], chosenLodgings: {}, pinnedItems: [], drawerOpen: false,
      onCloseDrawer: () => {}, onToggleChosenLodging: () => {}, onRequestMeals: () => {}, onAskAccess: () => {}, onSelectSavingsOption: () => {}, onSaved: () => {}, onSaveStateChange: () => {},
    }));
    expect(html).not.toContain("Ngày đi 4/12");
    expect(html).toContain("03:30");
  });
});
