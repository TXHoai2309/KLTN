import { describe, expect, it } from "vitest";
import { computeTieredTripCost, costPartSchema, estimateTripCost, PRICE_REFERENCE, SERVER_COST_RATES, vehiclesForGroup } from "./tripsage-cost";

const lines = [
  { category: "lodging", label: "Homestay", amount: 1_200_000, basis: "3 đêm × 1 phòng × 400.000đ" },
  { category: "food", label: "Ăn uống", amount: 1_500_000 },
] as const;

describe("estimateTripCost", () => {
  it("computes fuel from the distance and sums every line; result passes the part schema", () => {
    const cost = estimateTripCost({ transport: "MOTORCYCLE", travelers: 2, days: 4, distanceKm: 800, lines });
    // 800 km × 2.5 L/100 km × PRICE_REFERENCE.fuelVndPerLiter đ/L × 1 bike for 2 people.
    expect(cost.lines[0]).toMatchObject({ category: "transport", label: "Xăng", amount: Math.round(800 * 2.5 / 100 * PRICE_REFERENCE.fuelVndPerLiter), computed: true });
    expect(cost.total).toBe(Math.round(800 * 2.5 / 100 * PRICE_REFERENCE.fuelVndPerLiter) + 1_200_000 + 1_500_000);
    expect(cost.perPersonPerDay).toBe(Math.round(cost.total / 8));
    expect(cost.withinCap).toBeNull();
    expect(cost.priceReferenceDate).toBe(PRICE_REFERENCE.updatedAt);
    expect(costPartSchema.safeParse(cost).success).toBe(true);
  });

  it("uses one bike per two travelers, one car per 14 travelers, and a user fuel price", () => {
    expect(estimateTripCost({ transport: "MOTORCYCLE", travelers: 3, days: 2, distanceKm: 100, lines }).lines[0]!.amount).toBe(Math.round(2.5 * PRICE_REFERENCE.fuelVndPerLiter * 2));
    expect(estimateTripCost({ transport: "CAR", travelers: 5, days: 2, distanceKm: 100, fuelVndPerLiter: 25_000, lines }).lines[0]!.amount).toBe(8 * 25_000);
  });

  it("drops a model-written fuel line so fuel is never counted twice", () => {
    const cost = estimateTripCost({ transport: "CAR", travelers: 2, days: 2, distanceKm: 100, lines: [...lines, { category: "transport", label: "Tiền xăng", amount: 9_999_999 }] });
    expect(cost.lines.filter(line => /x[aă]ng/i.test(line.label))).toHaveLength(1);
    expect(cost.total).toBe(8 * PRICE_REFERENCE.fuelVndPerLiter + 1_200_000 + 1_500_000);
  });

  it("without a verified distance it adds no fuel and says so", () => {
    const cost = estimateTripCost({ transport: "CAR", travelers: 2, days: 2, distanceKm: null, lines });
    expect(cost.lines.some(line => line.label === "Xăng")).toBe(false);
    expect(cost.assumptions[0]).toContain("chưa tính tiền xăng");
  });

  it("compares with a stated budget, never claiming a pass without one", () => {
    expect(estimateTripCost({ transport: "CAR", travelers: 2, days: 2, distanceKm: null, budgetCap: 2_000_000, lines })).toMatchObject({ withinCap: false, overBy: 700_000 });
    expect(estimateTripCost({ transport: "CAR", travelers: 2, days: 2, distanceKm: null, budgetCap: 5_000_000, lines })).toMatchObject({ withinCap: true, overBy: 0 });
  });
});

describe("S9: group size up to 99, one 16-seat car per 14 travelers", () => {
  it("counts cars and bikes per group", () => {
    expect([1, 14, 15, 28, 29, 30, 99].map(n => vehiclesForGroup("CAR", n))).toEqual([1, 1, 2, 2, 3, 3, 8]);
    expect([1, 2, 3, 30, 99].map(n => vehiclesForGroup("MOTORCYCLE", n))).toEqual([1, 1, 2, 15, 50]);
  });

  it("30 travelers by car pay fuel and car hire for 3 cars", () => {
    const cost = computeTieredTripCost({
      transport: "CAR", travelers: 30, startDate: "2027-01-04", durationDays: 3, distanceKm: 400, usesLocalRental: true,
      lodgingTier: "STANDARD", mealTier: "STANDARD", rentalTier: "CAR_DRIVER", fuelVndPerLiter: 20_000,
    });
    const fuel = cost.lines.find(line => line.label === "Xăng")!;
    expect(fuel.amount).toBe(Math.round(400 * 8 / 100 * 20_000 * 3));
    expect(fuel.basis).toContain("× 3 xe");
    const hire = cost.lines.find(line => line.label === SERVER_COST_RATES.rental.CAR_DRIVER.label)!;
    expect(hire.amount).toBe(3 * 3 * SERVER_COST_RATES.rental.CAR_DRIVER.perVehiclePerDay);
    expect(hire.basis).toMatch(/^3 xe/);
    expect(cost.assumptions.join(" ")).toContain("1 xe 16 chỗ cho mỗi 14 người");
    expect(costPartSchema.safeParse(cost).success).toBe(true);
  });

  it("the per-person average changes with the group: cars and rooms are shared", () => {
    const perPerson = (travelers: number) => {
      const cost = computeTieredTripCost({ transport: "CAR", travelers, startDate: "2027-01-04", durationDays: 3, distanceKm: 400, usesLocalRental: false, lodgingTier: "STANDARD", mealTier: "STANDARD", fuelVndPerLiter: 20_000 });
      return cost.total / travelers;
    };
    // Fuel for one car split by more people; rooms of two.
    expect(perPerson(2)).toBeLessThan(perPerson(1));
    expect(perPerson(14)).toBeLessThan(perPerson(2));
    // The 15th traveler needs a second car, so the average rises again.
    expect(perPerson(15)).toBeGreaterThan(perPerson(14));
  });

  it("accepts 99 travelers and rejects 100", () => {
    const cost = estimateTripCost({ transport: "MOTORCYCLE", travelers: 99, days: 2, distanceKm: 100, lines });
    expect(costPartSchema.safeParse(cost).success).toBe(true);
    expect(costPartSchema.safeParse({ ...cost, travelers: 100 }).success).toBe(false);
  });
});

describe("homestay segments replace the hotel tier", () => {
  it("reads tiers saved before the change as the matching homestay segment", async () => {
    const { costPersistedSelectionsSchema } = await import("./tripsage-cost");
    const read = (lodgingTier: string) => costPersistedSelectionsSchema.parse({ lodgingTier, mealTier: "STANDARD", rentalTier: "OWN_VEHICLE" }).lodgingTier;
    expect([read("DORM"), read("HOMESTAY"), read("HOTEL"), read("PREMIUM")]).toEqual(["BUDGET", "STANDARD", "PREMIUM", "PREMIUM"]);
    expect(() => read("RESORT")).toThrow();
  });
});
