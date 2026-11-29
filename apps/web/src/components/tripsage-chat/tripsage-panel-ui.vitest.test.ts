import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsagePlanPanel } from "./tripsage-plan-panel";
import { TripsageDayHeader, mapsLinkForPlace } from "./tripsage-day-header";
import { PERSONA_CASES, runPersona } from "@/modules/tripsage-chat/__fixtures__/persona-cases";

/** Ticket 16 (ADR-61 §2): profile chips, day summary with three metrics and a labelled daylight bar, plan B, soft blocks. */
async function panel() {
  const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
  const html = renderToStaticMarkup(createElement(TripsagePlanPanel, {
    proposal: run.plan!, cost: run.cost, accessLeg: run.accessLeg, tripInfo: run.tripInfo, suggestions: [], chosenLodgings: {}, pinnedItems: [], drawerOpen: false,
    onCloseDrawer: () => {}, onToggleChosenLodging: () => {}, onRequestMeals: () => {}, onAskAccess: () => {}, onSelectSavingsOption: () => {}, onSaved: () => {}, onSaveStateChange: () => {},
  }));
  return { run, html };
}

describe("panel UI (ticket 16)", () => {
  it("shows party chips and the wishes line with text, not colour only", async () => {
    const { html } = await panel();
    for (const chip of ["2 người lớn", "Bé 4 tuổi", "1 phòng", "Tối đa 10 tr", "Nhịp thong thả"]) expect(html).toContain(chip);
    expect(html).toMatch(/Mong muốn: .*Săn mây \(đã có trong lịch\)/u);
  });

  it("day 1 has theme, why, three metrics, a labelled daylight bar, plan B and dashed soft blocks", async () => {
    const { html } = await panel();
    expect(html).toContain("Tới nơi, đi nhẹ");
    for (const label of ["Giờ lái", "Chặng dài nhất", "Tới nơi / trời tối"]) expect(html).toContain(label);
    expect(html).toMatch(/role="img" aria-label="Trời sáng \d\d:\d\d–\d\d:\d\d; hoạt động/u);
    expect(html).toContain("Nếu mưa, sương dày hoặc bé mệt:");
    expect(html).toContain("Gợi ý · Ăn uống");
    expect(html).toContain('role="tab"');
    expect(html).toContain("Hỏi trợ lý");
  });

  it("a day without a design still shows measured metrics (empty state)", async () => {
    const { run } = await panel();
    const plain = { ...run.plan!, dayDesigns: undefined };
    const html = renderToStaticMarkup(createElement(TripsageDayHeader, { proposal: plain, day: plain.days[1]! }));
    expect(html).not.toContain("tripsage-day-theme");
    expect(html).toContain("Giờ lái");
  });

  it("builds the Maps link from the place id in the UI", () => {
    expect(mapsLinkForPlace("ChIJ_abc")).toBe("https://www.google.com/maps/place/?q=place_id:ChIJ_abc");
  });
});
