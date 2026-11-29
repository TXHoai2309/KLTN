import { describe, expect, it } from "vitest";
import type { AccessLegPart } from "./tripsage-access-leg";
import { computeCostDateSpan, computeTieredTripCost } from "./tripsage-cost";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 03 (ADR-60 §4): nights follow the real bus clocks; rooms and meals follow the party profile. */
const leg = (outDepart: string, outMinutes: number, backDepart: string, backMinutes = 390): AccessLegPart => ({
  hubName: "TP Hà Giang", homeCity: "Hà Nội", travelers: 3,
  outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", departTime: outDepart, durationMinutes: outMinutes, priceVndPerPerson: 325_000 }],
  return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", departTime: backDepart, durationMinutes: backMinutes, priceVndPerPerson: 325_000 }],
  outboundMinutes: outMinutes, returnMinutes: backMinutes, totalVnd: 1_950_000,
});
const span = (accessLeg: AccessLegPart) => computeCostDateSpan({ startDate: "2026-12-05", durationDays: 3, tripStartDate: "2026-12-04", tripEndDate: "2026-12-08", accessLeg });

describe("lodging nights from bus clocks (ticket 03)", () => {
  it("a 03:30 bus arriving 10:00 still needs a bed that night", () => {
    expect(span(leg("03:30", 390, "13:30")).lodgingNights).toBe(4);
  });
  it("a 21:00 overnight bus is the night of travel, so it is not a lodging night", () => {
    expect(span(leg("21:00", 390, "13:30")).lodgingNights).toBe(3);
  });
  it("a 07:00 day bus arriving 13:30 needs a bed that night", () => {
    expect(span(leg("07:00", 390, "13:30")).lodgingNights).toBe(4);
  });
});

const base = {
  transport: "CAR" as const, startDate: "2026-12-05", durationDays: 3, tripStartDate: "2026-12-04", tripEndDate: "2026-12-08",
  distanceKm: 300, usesLocalRental: true, lodgingTier: "HOMESTAY" as const, mealTier: "BUDGET" as const, rentalTier: "CAR_SELF_DRIVE" as const,
  accessLeg: leg("03:30", 390, "13:30"),
};

describe("rooms and meals from the party profile (ticket 03)", () => {
  it("family 2+1 (bé 4 tuổi): 1 room, 2,5 portions, notes kept out of the total", () => {
    const cost = computeTieredTripCost({ ...base, travelers: 3, youngChildren: 1 });
    const lodging = cost.lines.find(l => l.category === "lodging")!;
    expect(lodging.basis).toContain("4 đêm × 1 phòng");
    const food = cost.lines.find(l => l.category === "food")!;
    expect(food.basis).toContain("2,5 suất");
    expect(food.basis).toContain("bé tính nửa suất");
    expect(food.amount).toBe(5 * 2.5 * 190_000);
    const labels = cost.notIncluded?.map(n => n.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining(["Ghế trẻ em", "Tiền cọc thuê xe", "Dự phòng 5–10%"]));
    expect(cost.total).toBe(cost.lines.reduce((sum, l) => sum + l.amount, 0));
  });

  it("an explicit room plan wins", () => {
    const cost = computeTieredTripCost({ ...base, travelers: 3, youngChildren: 1, rooms: 2 });
    expect(cost.lines.find(l => l.category === "lodging")!.basis).toContain("× 2 phòng");
  });

  it("group of 8 adults: 4 rooms, 8 portions, no child seat note", () => {
    const cost = computeTieredTripCost({ ...base, travelers: 8, rentalTier: "CAR_DRIVER" });
    expect(cost.lines.find(l => l.category === "lodging")!.basis).toContain("× 4 phòng");
    expect(cost.lines.find(l => l.category === "food")!.basis).toContain("8 người");
    expect(cost.notIncluded?.map(n => n.label)).not.toContain("Ghế trẻ em");
  });

  it("missing ticket prices still allow 'within budget' (Q4)", () => {
    const cost = computeTieredTripCost({ ...base, travelers: 3, youngChildren: 1, budgetCap: 20_000_000 });
    expect(cost.withinCap).toBe(true);
  });
});

describe("06a4bbcf cost (ticket 03)", () => {
  it("gives 4 nights × 1 room", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.metrics.nights).toBe(4);
    expect(run.metrics.rooms).toBe(1);
  });

  it("a saving style picks the low tiers when the model did not choose", async () => {
    const persona = PERSONA_CASES.find(p => p.id === "06a4bbcf")!;
    const run = await runPersona({ ...persona, costs: {} as never, userTexts: [...persona.userTexts, "đi tiết kiệm thôi"] });
    expect(run.cost!.selections?.mealTier).toBe("BUDGET");
    expect(run.cost!.budgetCap).toBe(10_000_000);
  });
});
