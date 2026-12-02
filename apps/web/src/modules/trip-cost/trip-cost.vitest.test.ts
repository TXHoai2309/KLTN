import { describe, expect, it, vi } from "vitest";

import { haGiangCityHubOrigin } from "../trip-origin/trip-origin-contract";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { compareBudget, tripCostRequestSchema, type TripCostRequest } from "./trip-cost-contract";
import { estimateTripCost, type CostDeps } from "./trip-cost";

const NOW = new Date("2026-12-02T06:00:00.000Z");
const HOME = { label: "Định Công, Hà Nội", latitude: 20.9817, longitude: 105.8325, source: "MANUAL" as const, confirmed: true };
const PLACES = [
  { id: "d1", name: "Cổng trời Quản Bạ", latitude: 23.07, longitude: 104.98, ticketPrice: "Miễn phí" },
  { id: "d2", name: "Dinh thự họ Vương", latitude: 23.2, longitude: 105.2, ticketPrice: "25.000đ/người" },
  { id: "d3", name: "Cột cờ Lũng Cú", latitude: 23.36, longitude: 105.32, ticketPrice: null },
];
const FUEL = { vndPerLiter: 20_000, fuelName: "Xăng E5 RON 92-II", asOf: "2026-11-26", source: "Petrolimex vùng 2" as const };

function deps(overrides: Partial<CostDeps> = {}): CostDeps {
  return {
    fuel: async () => FUEL,
    hotelNightly: async query => ({ perNightVnd: query.kind === "HOTEL" ? 800_000 : 500_000, fetchedAt: NOW.toISOString() }),
    destinations: async ids => PLACES.filter(place => ids.includes(place.id)),
    now: () => NOW,
    lookupTimeoutMs: 50,
    ...overrides,
  };
}
const request = (input: Partial<TripCostRequest> & { journey?: unknown; transport?: "CAR" | "MOTORCYCLE" } = {}) => {
  const { journey, transport, ...rest } = input;
  return tripCostRequestSchema.parse({
    requirement: { startDate: "2027-01-03", durationDays: 3, transport: transport ?? "MOTORCYCLE", journey: journey ?? { origin: HOME, departureMinute: 360, returnDepartureMinute: null }, companions: { type: "FRIENDS", groupSize: 4 } },
    ...rest,
  });
};
const plan = { days: [
  { day: 1, distanceKm: 320, destinationIds: ["d1"] },
  { day: 2, distanceKm: 120, destinationIds: ["d2"] },
  { day: 3, distanceKm: null, destinationIds: ["d3"] },
] };

describe("estimateTripCost on an itinerary", () => {
  it("prices each day and item from its source, and sums only what is priced", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps());
    expect(estimate.mode).toBe("PLAN");
    expect(estimate.travelers).toBe(4);
    const fuel1 = estimate.items.find(item => item.id === "fuel-1")!;
    // 320 km × 2.5 L/100 km × 20.000đ × 2 motorbikes
    expect(fuel1).toMatchObject({ day: 1, amountVnd: 320_000, source: expect.stringContaining("Petrolimex"), fetchedAt: "2026-11-26" });
    const lodging1 = estimate.items.find(item => item.id === "lodging-1")!;
    expect(lodging1).toMatchObject({ amountVnd: 1_000_000, source: expect.stringContaining("Google Hotels"), fetchedAt: NOW.toISOString() });
    expect(estimate.items.find(item => item.id === "lodging-3")).toBeUndefined();
    expect(estimate.items.find(item => item.id === "food-2")).toMatchObject({ amountVnd: 4 * 270_000, source: expect.stringContaining("tham khảo") });
    expect(estimate.items.find(item => item.id === "tickets-2")).toMatchObject({ amountVnd: 100_000, source: expect.stringContaining("quản trị") });
    expect(estimate.items.find(item => item.id === "tickets-1")).toMatchObject({ amountVnd: 0 });
    expect(estimate.items.find(item => item.id === "rental-1")).toBeUndefined();
    expect(estimate.totalVnd).toBe(estimate.items.reduce((sum, item) => sum + (item.amountVnd ?? 0), 0));
  });
  it("never counts a missing price as 0 and names what is missing", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps());
    expect(estimate.items.find(item => item.id === "fuel-3")!.amountVnd).toBeNull();
    expect(estimate.items.find(item => item.id === "tickets-3")!.amountVnd).toBeNull();
    expect(estimate.missing).toEqual(expect.arrayContaining([expect.stringContaining("Xăng Ngày 3"), expect.stringContaining("Vé: 1 điểm chưa có giá (Ngày 3)")]));
  });
  it("marks lodging as missing when Google Hotels fails, with the reference figure only as a hint", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps({ hotelNightly: async () => null }));
    const lodging = estimate.items.find(item => item.id === "lodging-1")!;
    expect(lodging.amountVnd).toBeNull();
    expect(lodging.referenceVnd).toBe(2 * 450_000);
    expect(estimate.missing).toEqual(expect.arrayContaining([expect.stringContaining("Lưu trú đêm 1")]));
  });
  it("gives up on a lookup that times out instead of blocking", async () => {
    const hang = () => new Promise<never>(() => {});
    const started = Date.now();
    const estimate = await estimateTripCost(request({ plan }), deps({ hotelNightly: hang, fuel: hang }));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(estimate.items.filter(item => item.category === "lodging").every(item => item.amountVnd === null)).toBe(true);
    expect(estimate.items.filter(item => item.id.startsWith("fuel")).every(item => item.amountVnd === null)).toBe(true);
    expect(estimate.missing.length).toBeGreaterThan(0);
  });
  it("survives a lookup that throws", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps({ fuel: async () => { throw new Error("boom"); } }));
    expect(estimate.items.find(item => item.id === "fuel-1")!.amountVnd).toBeNull();
  });
  it("uses the reference table for dorm beds, without calling Google Hotels", async () => {
    const hotelNightly = vi.fn();
    const estimate = await estimateTripCost(request({ plan, lodgingTier: "DORM" }), deps({ hotelNightly }));
    expect(hotelNightly).not.toHaveBeenCalled();
    expect(estimate.items.find(item => item.id === "lodging-1")).toMatchObject({ amountVnd: 4 * 125_000 });
  });
  it("is deterministic for the same input", async () => {
    expect(await estimateTripCost(request({ plan }), deps())).toEqual(await estimateTripCost(request({ plan }), deps()));
  });
});

describe("vehicle rental follows the way to Hà Giang", () => {
  it("rents in TP Hà Giang for a coach trip, prices the access leg per segment", async () => {
    const accessLeg = {
      hubName: "TP Hà Giang (bến xe phía Nam)", homeCity: "Hà Nội", travelers: 1, outboundMinutes: 420, returnMinutes: 420, totalVnd: 325_000,
      outbound: [{ mode: "SLEEPER_BUS" as const, from: "Hà Nội", to: "TP Hà Giang", durationMinutes: 420, priceVndPerPerson: 325_000, priceSource: "ESTIMATE" as const }],
      return: [{ mode: "SLEEPER_BUS" as const, from: "TP Hà Giang", to: "Đà Nẵng", durationMinutes: 900, priceVndPerPerson: 0, priceSource: "MISSING" as const }],
    };
    const estimate = await estimateTripCost(request({ plan: { ...plan, accessLeg }, journey: { origin: haGiangCityHubOrigin(), departureMinute: 300, returnDepartureMinute: null, wayToHaGiang: "COACH" } }), deps());
    expect(estimate.vehicle).toBe("RENT_HA_GIANG");
    expect(estimate.items.find(item => item.id === "rental-1")).toMatchObject({ amountVnd: 2 * 175_000 });
    expect(estimate.items.find(item => item.id === "access-out-0")).toMatchObject({ day: 1, amountVnd: 4 * 325_000 });
    expect(estimate.items.find(item => item.id === "access-back-0")).toMatchObject({ day: 3, amountVnd: null });
  });
  it("rents in Hà Nội when the planned trip starts at the Hà Nội hub", async () => {
    const estimate = await estimateTripCost(request({ plan, transport: "CAR", journey: { origin: hubOrigin("HA_NOI"), departureMinute: 360, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } }), deps());
    expect(estimate.vehicle).toBe("RENT_HA_NOI");
    expect(estimate.items.find(item => item.id === "rental-2")).toMatchObject({ amountVnd: 900_000 });
  });
});

describe("estimateTripCost on the form (no itinerary yet)", () => {
  it("gives a low–high range without Google Hotels, and says what waits for the itinerary", async () => {
    const hotelNightly = vi.fn();
    const estimate = await estimateTripCost(request({ journey: { origin: HOME, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } }), deps({ hotelNightly }));
    expect(hotelNightly).not.toHaveBeenCalled();
    expect(estimate.mode).toBe("FORM");
    expect(estimate.range!.lowVnd).toBeLessThan(estimate.range!.highVnd);
    expect(estimate.items.find(item => item.id === "fuel-access")!.amountVnd).toBeGreaterThan(0);
    expect(estimate.missing).toEqual(expect.arrayContaining([expect.stringContaining("Xăng đi lại trong Hà Giang"), expect.stringContaining("Vé tham quan")]));
  });
  it("estimates the coach to Hà Giang from the approved price table", async () => {
    const estimate = await estimateTripCost(request({ journey: { origin: HOME, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" } }), deps());
    expect(estimate.vehicle).toBe("RENT_HA_GIANG");
    expect(estimate.items.some(item => item.id.startsWith("access-") && item.amountVnd === 4 * 325_000)).toBe(true);
  });
});

describe("cheaper options and budget", () => {
  it("offers one step down in lodging and meals, with the saving and the trade-off", async () => {
    const estimate = await estimateTripCost(request({ plan, lodgingTier: "HOTEL", mealTier: "COMFORT" }), deps());
    const lodging = estimate.savings.find(saving => saving.apply.lodgingTier === "HOMESTAY")!;
    expect(lodging.savesVnd).toBe(2 * 2 * (750_000 - 450_000));
    expect(lodging.tradeOff.length).toBeGreaterThan(0);
    expect(estimate.savings.find(saving => saving.apply.mealTier === "STANDARD")!.savesVnd).toBe(3 * 4 * (400_000 - 270_000));
  });
  it("has nothing cheaper at the lowest tiers", async () => {
    expect((await estimateTripCost(request({ plan, lodgingTier: "DORM", mealTier: "BUDGET" }), deps())).savings).toEqual([]);
  });
  it("never concludes 'within budget' while items are missing", () => {
    expect(compareBudget({ totalVnd: 1_000_000, range: null, missing: ["Vé"] }, 2_000_000)).toEqual({ status: "UNKNOWN", overByVnd: null });
    expect(compareBudget({ totalVnd: 3_000_000, range: null, missing: ["Vé"] }, 2_000_000)).toEqual({ status: "OVER", overByVnd: 1_000_000 });
    expect(compareBudget({ totalVnd: 1_000_000, range: null, missing: [] }, 2_000_000)).toEqual({ status: "WITHIN", overByVnd: 0 });
    expect(compareBudget({ totalVnd: 1_000_000, range: null, missing: [] }, null)).toBeNull();
  });
});
