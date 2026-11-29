import { describe, expect, it } from "vitest";
import type { PlannerResult } from "./planner-contract";
import { validateAccessLegFit, validateBacktrack, validateOvernightFit } from "./planner-red-lines";
import { PERSONA_CATALOG } from "../tripsage-chat/__fixtures__/persona-catalog";
import { PERSONA_CASES, runPersona } from "../tripsage-chat/__fixtures__/persona-cases";

/** Ticket 07 (ADR-59 §4): ACCESS_LEG_FIT, OVERNIGHT_FIT, BACKTRACK. */
const byId = new Map(PERSONA_CATALOG.map(c => [c.id, c]));
// Real-road minutes from the persona catalog's routed model (the same one DestinationTravelTime caches), never straight lines.
const travel = (a: string, b: string) => {
  const from = byId.get(a), to = byId.get(b);
  if (!from || !to) return null;
  const km = Math.max(2, Math.hypot((from.latitude - to.latitude) * 111, (from.longitude - to.longitude) * 102) * 2.0);
  return Math.max(5, (km / 35) * 60);
};
const stop = (id: string, arrival = 540, departure = 600) => ({ destination: { id, name: byId.get(id)?.name ?? id }, arrivalMinute: arrival, departureMinute: departure });
const plan = (days: string[][], dates: string[] = ["2026-12-05", "2026-12-06", "2026-12-07"], extra: Partial<PlannerResult> = {}) => ({
  days: days.map((ids, i) => ({ day: i + 1, date: dates[i] ?? null, stops: ids.map(id => stop(id)) })), ...extra,
}) as unknown as PlannerResult;

describe("BACKTRACK on real road time (ticket 07)", () => {
  it("06a4bbcf day 2 (Sủng Là → Mã Pì Lèng → Đồng Văn → Sà Phìn) goes back on itself and gets a better order", () => {
    const result = plan([["quan-ba", "sung-la"], ["ma-pi-leng", "dong-van", "nha-vuong"], ["nho-que"]]);
    const check = validateBacktrack({ result, travel }).list(["BACKTRACK"])[0]!;
    expect(check.status).toBe("VIOLATION");
    expect(check.issues[0]).toMatchObject({ day: 2, code: "BACKTRACK", order: ["nha-vuong", "dong-van", "ma-pi-leng"] });
    expect(check.issues[0]!.hint).toContain("Dinh thự họ Vương → Phố cổ Đồng Văn → Đèo Mã Pì Lèng");
  });
  it("a forward loop passes, and unknown road times are not a pass", () => {
    const forward = plan([["quan-ba", "sung-la"], ["nha-vuong", "dong-van", "ma-pi-leng"], ["nho-que"]]);
    expect(validateBacktrack({ result: forward, travel }).list(["BACKTRACK"])[0]!.status).toBe("PASS");
    expect(validateBacktrack({ result: forward, travel: null }).list(["BACKTRACK"])[0]!.status).toBe("INSUFFICIENT_DATA");
  });
});

describe("ACCESS_LEG_FIT (ticket 07)", () => {
  it("flags a 07:00 start when the bus arrives at 10:00 that day", () => {
    const result = plan([["quan-ba"], ["dong-van"]], ["2026-12-04", "2026-12-05"]);
    (result.days[0]!.stops[0] as { arrivalMinute: number }).arrivalMinute = 420;
    const check = validateAccessLegFit({ result, arrival: { date: "2026-12-04", minute: 600 }, departure: { date: "2026-12-05", minute: 1200 }, pickupMinutes: 45, bufferMinutes: 60 }).list(["ACCESS_LEG_FIT"])[0]!;
    expect(check.status).toBe("VIOLATION");
    expect(check.issues.map(i => i.code)).toContain("STARTS_BEFORE_ARRIVAL");
  });
  it("nights between the bus arrival and departure that the plan does not cover are flagged", () => {
    const result = plan([["quan-ba"], ["dong-van"], ["ma-pi-leng"]], ["2026-12-05", "2026-12-06", "2026-12-07"]);
    const fit = validateAccessLegFit({ result, arrival: { date: "2026-12-04", minute: 600 }, departure: { date: "2026-12-08", minute: 810 }, pickupMinutes: 45, bufferMinutes: 90 }).list(["ACCESS_LEG_FIT"])[0]!;
    expect(fit.issues.filter(i => i.code === "NIGHT_NOT_PLANNED").map(i => i.message.slice(0, 9))).toEqual(["Đêm 4/12 ", "Đêm 7/12 "]);
  });
  it("06a4bbcf after ticket 10: arrival and departure days are in the plan, so every night has a bed", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const fit = run.plan!.redLines!.find(r => r.key === "ACCESS_LEG_FIT")!;
    expect(fit.issues.filter(i => i.code === "NIGHT_NOT_PLANNED")).toEqual([]);
  });
  it("missing clocks are INSUFFICIENT_DATA", () => {
    expect(validateAccessLegFit({ result: plan([["quan-ba"]]), arrival: null, departure: null, pickupMinutes: 45, bufferMinutes: 60 }).list(["ACCESS_LEG_FIT"])[0]!.status).toBe("INSUFFICIENT_DATA");
  });
});

describe("OVERNIGHT_FIT (ticket 07)", () => {
  const towns = new Set(["Yên Minh", "Đồng Văn"]);
  it("flags 'khu vực Sủng Là' when the bed is in Yên Minh, 21.6 km back", () => {
    const result = plan([["quan-ba", "sung-la"], ["dong-van"]], undefined, {
      journeyPlan: { legs: [], totals: {}, overnightStays: [{ day: 1, area: "Yên Minh", latitude: 23.11, longitude: 105.14, fromDestinationId: "sung-la", distanceFromLastStopKm: 21.6, checkinRoute: { status: "VERIFIED", reason: null, durationSeconds: 2400, distanceMeters: 21600, provider: "GOOGLE_MAPS" } }] },
    } as never);
    const check = validateOvernightFit({ result, lodgingTowns: towns }).list(["OVERNIGHT_FIT"])[0]!;
    expect(check.status).toBe("VIOLATION");
    expect(check.issues[0]).toMatchObject({ code: "LODGING_FAR", day: 1 });
  });
  it("a nearby town with a routed check-in passes; a missing anchor is not a pass", () => {
    const near = plan([["quan-ba", "dong-van"], ["ma-pi-leng"]], undefined, {
      journeyPlan: { legs: [], totals: {}, overnightStays: [{ day: 1, area: "Đồng Văn", latitude: 23.27, longitude: 105.36, fromDestinationId: "dong-van", distanceFromLastStopKm: 0.4 }] },
    } as never);
    expect(validateOvernightFit({ result: near, lodgingTowns: towns }).list(["OVERNIGHT_FIT"])[0]!.status).toBe("PASS");
    expect(validateOvernightFit({ result: plan([["quan-ba"], ["dong-van"]]), lodgingTowns: towns }).list(["OVERNIGHT_FIT"])[0]!.status).toBe("INSUFFICIENT_DATA");
  });
});

describe("red lines never take away Save (ticket 07)", () => {
  it("the 06a4bbcf plan keeps the same five checks and eligibility rule", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.plan!.redLines!.map(r => r.key)).toEqual(["MEAL_WINDOW", "DAYLIGHT", "DAILY_DRIVE", "ACCESS_LEG_FIT", "OVERNIGHT_FIT", "BACKTRACK"]);
    expect(run.plan!.eligibleForFinalConfirmation).toBe(run.plan!.checks.every(c => c.status === "PASS") && Boolean(run.plan!.requirement.startDate));
  });
});
