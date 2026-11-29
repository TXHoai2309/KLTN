import { describe, expect, it } from "vitest";
import { seasonalSunsetMinute } from "../trip-planner/planner-daylight";
import {
  accessLegClocks, afterDarkDays, buildPersonaJudgePrompt, lateLunchDays, lodgingNightsAndRooms, PERSONA_JUDGE_CRITERIA, questionField, repeatedQuestions,
} from "./persona-metrics";
import type { TimelinePart } from "./tripsage-timeline";
import type { AccessLegPart } from "./tripsage-access-leg";
import type { CostPart } from "./tripsage-cost";
import { PERSONA_CASES, PERSONA_REPORT_HEADER, personaReportRow, runPersona } from "./__fixtures__/persona-cases";

const day = (dayNo: number, date: string, items: TimelinePart["days"][number]["items"]): TimelinePart["days"][number] => ({ day: dayNo, date, items });
const item = (slotId: string, kind: TimelinePart["days"][number]["items"][number]["kind"], startMinute: number | null, endMinute: number | null) => ({ slotId, kind, startMinute, endMinute, label: kind });

describe("persona metrics (ticket 01)", () => {
  it("flags a 16:05 lunch and accepts a 12:00 lunch", () => {
    const timeline: TimelinePart = { days: [
      day(1, "2026-12-05", [item("d1-visit-1", "VISIT", 495, 600), item("d1-visit-2", "VISIT", 900, 965), item("d1-lunch", "LUNCH", 965, 1025)]),
      day(2, "2026-12-06", [item("d2-visit-1", "VISIT", 480, 700), item("d2-lunch", "LUNCH", 720, 780), item("d2-visit-2", "VISIT", 820, 900)]),
    ] };
    expect(lateLunchDays(timeline)).toEqual([1]);
  });

  it("flags arriving after the seasonal sunset (early December ≈ 17:16)", () => {
    expect(seasonalSunsetMinute("2026-12-07")).toBe(1036);
    expect(seasonalSunsetMinute("bad")).toBeNull();
    const timeline: TimelinePart = { days: [
      day(3, "2026-12-07", [item("d3-visit-1", "VISIT", 600, 780), item("d3-drive-9", "DRIVE", 840, 1214), item("d3-home", "ARRIVE_HOME", 1214, null)]),
      day(2, "2026-12-06", [item("d2-visit-1", "VISIT", 600, 900)]),
    ] };
    expect(afterDarkDays(timeline)).toEqual([3]);
  });

  it("derives bus arrival and departure dates from segment clocks", () => {
    const leg = { outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", departTime: "21:00", durationMinutes: 390, priceVndPerPerson: 0 }],
      return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", departTime: "21:00", durationMinutes: 390, priceVndPerPerson: 0 }] } as unknown as AccessLegPart;
    expect(accessLegClocks(leg, "2026-12-18", "2026-12-23")).toEqual({ arrivalDate: "2026-12-19", arrivalMinute: 210, departureDate: "2026-12-22", departureMinute: 1260 });
  });

  it("classifies repeated questions against known fields", () => {
    expect(questionField("Anh muốn tự lái hay thuê xe có tài xế?")).toBe("rentalTier");
    expect(repeatedQuestions(["Anh muốn tự lái hay thuê xe có tài xế?", "Xem bảng chi phí"], ["rentalTier"])).toHaveLength(1);
    expect(repeatedQuestions(["Bé mấy tuổi?"], ["rentalTier"])).toHaveLength(0);
  });

  it("reads nights and rooms from the lodging basis", () => {
    const cost = { lines: [{ category: "lodging", label: "Homestay", amount: 1, basis: "2 đêm × 2 phòng × 450.000đ" }] } as unknown as CostPart;
    expect(lodgingNightsAndRooms(cost)).toEqual({ nights: 2, rooms: 2 });
    expect(lodgingNightsAndRooms(null)).toEqual({ nights: null, rooms: null });
  });

  it("builds a judge prompt with the seven criteria of report 19", () => {
    expect(PERSONA_JUDGE_CRITERIA).toHaveLength(7);
    expect(buildPersonaJudgePrompt({ request: "r", itineraryText: "i", costText: "c" })).toContain("7. Trình bày");
  });
});

describe("persona harness (ticket 01): runs offline on every persona", () => {
  it.each(PERSONA_CASES.map(p => [p.id, p] as const))("%s produces a plan, a cost and finite metrics", async (_id, persona) => {
    const run = await runPersona(persona);
    expect(run.plan, JSON.stringify(run.proposeResult)).not.toBeNull();
    expect(run.cost).not.toBeNull();
    expect(run.metrics.maxDailyDriveMinutes).toBeGreaterThan(0);
    expect(personaReportRow(run)).toMatch(/^\| /u);
  });

  it.runIf(process.env.PERSONA_REPORT === "1")("prints the persona report table", async () => {
    const rows: string[] = [];
    for (const persona of PERSONA_CASES) rows.push(personaReportRow(await runPersona(persona)));
    console.log(`\n${PERSONA_REPORT_HEADER}\n${rows.join("\n")}\n`);
  });
});

// Live LLM judge: trend only, never gates a release. Off unless TRIPSAGE_PERSONA_LIVE=1 and OPENAI_API_KEY are set.
describe.runIf(process.env.TRIPSAGE_PERSONA_LIVE === "1" && Boolean(process.env.OPENAI_API_KEY))("persona LLM judge (live, opt-in)", () => {
  it("scores each persona on the 7 criteria without failing the suite", async () => {
    const { createOpenAI } = await import("@ai-sdk/openai");
    const { generateText } = await import("ai");
    const model = createOpenAI({ apiKey: process.env.OPENAI_API_KEY })(process.env.TRIPSAGE_PERSONA_MODEL ?? "gpt-4.1-mini");
    for (const persona of PERSONA_CASES) {
      const run = await runPersona(persona);
      const itineraryText = run.plan?.days.map(d => `Ngày ${d.day}: ${d.stops.map(s => `${s.destination.name} ${s.arrivalMinute}-${s.departureMinute}`).join(", ")}`).join("\n") ?? "";
      const costText = run.cost?.lines.map(l => `${l.label}: ${l.amount} (${l.basis ?? ""})`).join("\n") ?? "";
      try {
        const { text } = await generateText({ model, prompt: buildPersonaJudgePrompt({ request: persona.request, itineraryText, costText }) });
        console.log(`[judge] ${persona.id}: ${text.slice(0, 400)}`);
      } catch (error) {
        console.log(`[judge] ${persona.id}: skipped (${(error as Error).message})`);
      }
    }
  }, 300_000);
});
