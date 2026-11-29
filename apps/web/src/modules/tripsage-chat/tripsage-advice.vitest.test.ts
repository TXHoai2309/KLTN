import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsageAdviceTab } from "@/components/tripsage-chat/tripsage-advice-tab";
import { pinnedItemSchema, shareablePins } from "../trip-save/trip-pin-contract";
import { buildAdviceSections, buildChecklist } from "./tripsage-advice";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 15 (Q30, Q35–Q40): context-driven advice sections, measured fit, a checklist kept with the trip. */
describe("advice tab (ticket 15)", () => {
  it("a family with a young child gets Chuẩn bị and child food advice; riders get no child prep", async () => {
    const family = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const sections = buildAdviceSections({ plan: family.plan!, tripInfo: { ...family.tripInfo, desiredExperiences: ["CLOUD_SUNRISE"] }, cost: family.cost, renting: true });
    const ids = sections.map(s => s.id);
    expect(ids).toEqual(expect.arrayContaining(["prep", "booking", "food", "weather", "desire-CLOUD_SUNRISE"]));
    expect(sections.find(s => s.id === "prep")!.items.map(i => i.title).join(" ")).toContain("cho bé");
    expect(sections.find(s => s.id === "food")!.items.some(i => i.avoid?.includes("trẻ nhỏ"))).toBe(true);
    expect(sections.flatMap(s => s.items).every(i => i.source === "Dữ liệu điểm" || i.source === "Kiến thức chung")).toBe(true);

    const riders = await runPersona(PERSONA_CASES.find(p => p.id === "moto-riders")!);
    const riderSections = buildAdviceSections({ plan: riders.plan!, tripInfo: riders.tripInfo, cost: riders.cost, renting: false });
    expect(riderSections.map(s => s.id)).not.toContain("prep");
    expect(riderSections.flatMap(s => s.items).map(i => i.title).join(" ")).not.toContain("cho bé");
  });

  it("renders measured facts, real checkboxes with labels, and text plus icon for certainty", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const html = renderToStaticMarkup(createElement(TripsageAdviceTab, { proposal: run.plan!, tripInfo: run.tripInfo, cost: run.cost, renting: true, checklist: null }));
    expect(html).toContain("Lịch hợp với đoàn đến đâu");
    expect(html).toContain("Số liệu tính từ lịch, không phải điểm tự chấm.");
    expect(html).toMatch(/<input id="advice-check-0" type="checkbox"/u);
    expect(html).toMatch(/<label for="advice-check-0">/u);
    expect(html).toContain("Kiến thức chung");
    expect(html).toContain("Mình chủ động không đưa vào");
  });

  it("the checklist is a private pin kept with the trip", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const labels = buildChecklist(buildAdviceSections({ plan: run.plan!, tripInfo: run.tripInfo, cost: run.cost, renting: true }));
    const pin = pinnedItemSchema.parse({ kind: "PREP", items: labels.map((label, i) => ({ label, done: i === 0 })) });
    expect(pin.kind).toBe("PREP");
    expect(shareablePins([pin])).toEqual([]);
  });
});
