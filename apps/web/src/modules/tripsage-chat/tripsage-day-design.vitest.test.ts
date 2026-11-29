import { describe, expect, it } from "vitest";
import { plannerResultSchema } from "../trip-planner/planner-contract";
import { buildDayTimeline } from "./tripsage-timeline";
import { designToSelection } from "./tripsage-chat-tools";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 09 (ADR-59 §1–3): the model designs the day; the server keeps its order, never fills, and keeps soft blocks. */
const persona = PERSONA_CASES.find(p => p.id === "06a4bbcf")!;

describe("day design contract (ticket 09)", () => {
  it("splits a design into visits in order, longer visit wishes and soft blocks after the right visit", () => {
    const out = designToSelection({ days: [{ blocks: [{ kind: "VISIT", ref: "D1", minutes: 120 }, { kind: "MEAL", title: "Ăn trưa", minutes: 60 }, { kind: "VISIT", ref: "D2" }] }] });
    expect(out.selection).toEqual({ days: [["D1", "D2"]] });
    expect(out.minutes).toEqual({ D1: 120 });
    expect(out.dayDesigns[0]!.softBlocks).toEqual([{ kind: "MEAL", title: "Ăn trưa", minutes: 60, afterVisit: 1 }]);
  });

  it("06a4bbcf: keeps the designed order, has Lũng Cú, no Pả Vi Thượng, lunch and rest blocks, and adds nothing", async () => {
    const run = await runPersona(persona);
    const order = run.plan!.days.map(d => d.stops.map(s => s.destination.id));
    expect(order).toEqual([["nui-cam", "quan-ba"], ["nui-doi", "yen-minh", "tham-ma", "sung-la", "nha-vuong"], ["cho-dong-van", "lung-cu", "dong-van"], ["ma-pi-leng", "lung-tam"], ["bac-sum"]]);
    expect(order.flat()).not.toContain("pa-vi-thuong");
    expect(run.plan!.warnings.some(w => w.code === "STOPS_ADDED")).toBe(false);
    const soft = buildDayTimeline(run.plan!).days.flatMap(d => d.items.filter(i => i.kind === "SOFT"));
    expect(soft.map(i => i.softKind)).toEqual(expect.arrayContaining(["MEAL", "REST", "CLOUD", "FREE"]));
    expect(plannerResultSchema.safeParse(run.plan).success).toBe(true);
  });

  it("the legacy id list keeps the model's order too (no server re-ordering, no fill)", async () => {
    const selection = [["nui-doi", "quan-ba"], ["yen-minh"], ["dong-van", "nha-vuong"], ["ma-pi-leng"], ["bac-sum"]];
    const run = await runPersona({ ...persona, design: undefined, selection });
    expect(run.plan!.days.map(d => d.stops.map(s => s.destination.id))).toEqual(selection);
  });

  it("lists featured stops left out of the design with a reason", async () => {
    const run = await runPersona(persona);
    const dropped = (run.proposeResult!.planningBrief as { dropped: { id: string; reason: string }[] }).dropped;
    expect(dropped.map(d => d.id)).toContain("nho-que");
    expect(dropped.every(d => d.reason.length > 0)).toBe(true);
  });

  it("an old saved plan without designs still parses", async () => {
    const run = await runPersona({ ...persona, design: undefined });
    const { dayDesigns: _omit, ...legacy } = run.plan!;
    expect(plannerResultSchema.safeParse(legacy).success).toBe(true);
  });
});
