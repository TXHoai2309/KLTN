import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsagePlanPanel } from "@/components/tripsage-chat/tripsage-plan-panel";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { summarizeItinerary, type TripsageItinerarySummary, type TripsageTripInfo } from "./tripsage-chat-context";
import { createTripsageChatTools } from "./tripsage-chat-tools";
import { personaPlanningDeps } from "./__fixtures__/persona-catalog";

/** Ticket 08 (ADR-59 §4): red lines go back to the model for at most 2 proposals; the traveler may keep them knowingly. */
const tripInfo: TripsageTripInfo = { homeCity: "Hà Nội", travelers: 3, transport: "CAR", startDate: "2026-12-05", durationDays: 3, interests: ["NATURE"], party: { adults: 2, children: [{ age: 4 }] } };
const journey = { origin: { label: "TP Hà Giang (bến xe phía Nam)", latitude: 22.8036, longitude: 104.9783, source: "MANUAL" as const, confirmed: true }, departureMinute: 420, returnDeadlineMinute: 1080, returnDepartureMinute: null };
const heavy = [["quan-ba", "nui-doi", "nam-dam", "sung-la"], ["yen-minh", "lung-cu", "ma-pi-leng", "dong-van", "nha-vuong"], ["nho-que", "meo-vac"]];
const light = [["bac-sum", "quan-ba"], ["nha-vuong", "dong-van"], ["nui-cam"]];

function turn(options: { latest?: string; info?: TripsageTripInfo; current?: TripsageItinerarySummary | null } = {}) {
  const plans: PlannerResult[] = []; const replies: string[][] = []; let info = options.info ?? tripInfo;
  const tools = createTripsageChatTools({
    planning: personaPlanningDeps(), journey, tripInfo: info, latestUserText: options.latest ?? "lập lịch giúp mình", currentItinerary: options.current ?? null,
    emitItinerary: r => plans.push(r), emitQuickReplies: r => replies.push(r), emitTripInfo: next => { info = next; },
  });
  const propose = async (days: string[][]) => (await tools.proposeItinerary.execute!({ selection: { days } }, { toolCallId: "t", messages: [] } as never)) as Record<string, unknown> & { violations?: { check: string; day: number | null; hint?: string }[] };
  return { propose, plans, replies, get info() { return info; } };
}

describe("repair loop (ticket 08)", () => {
  it("round 1 returns violations with repair hints and the two chips; a repaired round 2 clears the chips", async () => {
    const t = turn();
    const first = await t.propose(heavy);
    expect(first.ok).toBe(true);
    expect(first.violations?.length).toBeGreaterThan(0);
    expect(first.violations!.every(v => typeof v.hint === "string")).toBe(true);
    expect(String(first.redLineRepair)).toContain("gọi proposeItinerary lại");
    expect(t.replies.at(-1)).toEqual([expect.stringMatching(/^Rút gọn ngày \d$/u), "Giữ, mình đã biết"]);
    const daylightFirst = first.violations!.filter(v => v.check === "DAYLIGHT").length;
    const second = await t.propose(light);
    expect((second.violations ?? []).filter(v => v.check === "DAYLIGHT").length).toBeLessThan(Math.max(1, daylightFirst));
    expect(t.plans.at(-1)!.checks).toHaveLength(5);
  });

  it("a plan still broken after 2 proposals tells the model to explain and keeps the chips", async () => {
    const t = turn();
    await t.propose(heavy);
    const second = await t.propose(heavy);
    expect(String(second.redLineRepair)).toContain("Đã hết lượt tự sửa");
    expect(t.replies.at(-1)).toContain("Giữ, mình đã biết");
    expect(await t.propose(heavy)).toMatchObject({ ok: false, code: "PROPOSAL_LIMIT" });
  });

  it("'Giữ, mình đã biết' records the shown violations and they are not raised again until that day changes", async () => {
    const first = turn();
    await first.propose(heavy);
    const shown = summarizeItinerary(first.plans.at(-1)!);
    expect(shown.violations?.length).toBeGreaterThan(0);
    const keep = turn({ latest: "Giữ, mình đã biết", current: shown, info: first.info });
    expect(keep.info.acceptedRedLines?.length).toBe(shown.violations!.length);
    const again = await keep.propose(heavy);
    expect(again.violations).toBeUndefined();
    expect(keep.plans.at(-1)!.redLines!.flatMap(c => c.issues).filter(i => c_isViolation(keep.plans.at(-1)!, i)).every(i => i.accepted)).toBe(true);
    const changed = turn({ latest: "đổi ngày 3", info: keep.info });
    const changedResult = await changed.propose([heavy[0]!, heavy[1]!, ["du-gia"]]);
    expect((changedResult.violations ?? []).some(v => v.day === 1)).toBe(false);
  });
});

function c_isViolation(plan: PlannerResult, issue: { code: string }) {
  return plan.redLines!.some(c => c.status === "VIOLATION" && c.issues.some(i => i === issue || i.code === issue.code));
}

describe("panel state C (ticket 08)", () => {
  it("shows open red lines as an alert with two buttons, and kept ones as a status note", async () => {
    const t = turn();
    await t.propose(heavy);
    const plan = t.plans.at(-1)!;
    const props = { proposal: plan, cost: null, accessLeg: null, tripInfo: t.info, suggestions: [], chosenLodgings: {}, pinnedItems: [], drawerOpen: false,
      onCloseDrawer: () => {}, onToggleChosenLodging: () => {}, onRequestMeals: () => {}, onAskAccess: () => {}, onSelectSavingsOption: () => {}, onSaved: () => {}, onSaveStateChange: () => {} };
    const open = renderToStaticMarkup(createElement(TripsagePlanPanel, props));
    expect(open).toMatch(/role="alert"[^>]*data-testid="plan-panel-redlines"/u);
    expect(open).toMatch(/Rút gọn ngày \d/u);
    expect(open).toContain("Giữ, mình đã biết");
    const keep = turn({ latest: "Giữ, mình đã biết", current: summarizeItinerary(plan), info: t.info });
    const kept = renderToStaticMarkup(createElement(TripsagePlanPanel, { ...props, tripInfo: keep.info }));
    expect(kept).toContain('data-testid="plan-panel-redlines-kept"');
    expect(kept).not.toContain('data-testid="plan-panel-redlines"');
  });
});
