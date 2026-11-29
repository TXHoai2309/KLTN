import { describe, expect, it } from "vitest";
import { cloudChance, extractDesiredExperiences } from "./tripsage-desires";
import { buildDayTimeline } from "./tripsage-timeline";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 13 (Q16): every wish has a block in the plan, or the reason it cannot. */
const persona = PERSONA_CASES.find(p => p.id === "06a4bbcf")!;
type Brief = { desires: { desire: string; met: boolean; by?: string; reason?: string; certainty?: string }[] };

describe("desired experiences (ticket 13)", () => {
  it("reads wishes from the traveler's words", () => {
    expect(extractDesiredExperiences(["muốn săn mây, đi được nhiều nơi, văn hóa"])).toEqual(["CLOUD_SUNRISE", "CULTURE"]);
    expect(extractDesiredExperiences(["có chợ phiên không, đi thuyền sông Nho Quế"])).toEqual(["MARKET_DAY", "BOAT"]);
    expect(cloudChance("2026-12-06")?.level).toBe("CAO");
  });

  it("06a4bbcf: at least 2 sunrise cloud windows and the Sunday 6/12 market", async () => {
    const run = await runPersona(persona);
    expect(run.tripInfo.desiredExperiences).toEqual(expect.arrayContaining(["CLOUD_SUNRISE", "CULTURE"]));
    expect(run.metrics.cloudSunriseBlocks).toBeGreaterThanOrEqual(2);
    const clouds = buildDayTimeline(run.plan!).days.flatMap(d => d.items.filter(i => i.softKind === "CLOUD"));
    expect(clouds.every(c => c.startMinute === 360)).toBe(true);
    const market = run.plan!.days.find(d => d.stops.some(s => s.destination.id === "cho-dong-van"));
    expect(market?.date).toBe("2026-12-06");
    const brief = run.proposeResult!.planningBrief as Brief;
    expect(brief.desires.find(d => d.desire === "CLOUD_SUNRISE")).toMatchObject({ met: true, certainty: expect.stringContaining("CAO") });
  });

  it("a trip that misses Sunday explains why the market wish is not met", async () => {
    const run = await runPersona({ ...persona, userTexts: [...persona.userTexts, "muốn đi chợ phiên"], accessLeg: undefined,
      tripInfo: { ...persona.tripInfo, startDate: "2026-12-08", durationDays: 3, tripStartDate: "2026-12-08", tripEndDate: "2026-12-10" },
      design: undefined, selection: [["quan-ba"], ["dong-van", "nha-vuong"], ["ma-pi-leng"]] });
    const market = (run.proposeResult!.planningBrief as Brief).desires.find(d => d.desire === "MARKET_DAY")!;
    expect(market.met).toBe(false);
    expect(market.reason).toContain("Chủ nhật");
    expect(String(run.proposeResult!.note)).toContain("Chợ phiên");
  });
});
