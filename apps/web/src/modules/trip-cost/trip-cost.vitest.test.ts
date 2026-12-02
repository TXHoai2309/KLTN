import { describe, expect, it, vi } from "vitest";

import { haGiangCityHubOrigin } from "../trip-origin/trip-origin-contract";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { compareBudget, parseBudgetVnd, tripCostRequestSchema, type TripCostRequest } from "./trip-cost-contract";
import { estimateTripCost, type CostDeps } from "./trip-cost";

const NOW = new Date("2026-12-02T06:00:00.000Z");
const HOME = { label: "Định Công, Hà Nội", latitude: 20.9817, longitude: 105.8325, source: "MANUAL" as const, confirmed: true };
const PLACES = [
  { id: "d1", name: "Cổng trời Quản Bạ", latitude: 23.07, longitude: 104.98, ticketPrice: "Miễn phí" },
  { id: "d2", name: "Dinh thự họ Vương", latitude: 23.2, longitude: 105.2, ticketPrice: "25.000đ/người" },
  { id: "d3", name: "Cột cờ Lũng Cú", latitude: 23.36, longitude: 105.32, ticketPrice: "Liên hệ ban quản lý" },
  { id: "d4", name: "Dốc Thẩm Mã", latitude: 23.1, longitude: 105.1, ticketPrice: null },
];
const FUEL = { vndPerLiter: 20_000, fuelName: "Xăng E5 RON 92-II", asOf: "2026-11-26", source: "Petrolimex vùng 2" as const };

function deps(overrides: Partial<CostDeps> = {}): CostDeps {
  return {
    fuel: async () => FUEL,
    lodgingNightly: async query => ({ perNightVnd: { BUDGET: 200_000, STANDARD: 500_000, PREMIUM: 800_000 }[query.tier], places: 5, asOf: "2026-12-02", source: "Homestay KLTN thu thập" }),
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
    expect(estimate.travelers).toBe(4);
    const fuel1 = estimate.items.find(item => item.id === "fuel-1")!;
    // 320 km × 2.5 L/100 km × 20.000đ × 2 motorbikes
    expect(fuel1).toMatchObject({ day: 1, amountVnd: 320_000, source: expect.stringContaining("Petrolimex"), fetchedAt: "2026-11-26" });
    const lodging1 = estimate.items.find(item => item.id === "lodging-1")!;
    expect(lodging1).toMatchObject({ amountVnd: 1_000_000, source: "Homestay KLTN thu thập", fetchedAt: "2026-12-02", basis: expect.stringContaining("5 homestay") });
    expect(estimate.items.find(item => item.id === "lodging-3")).toBeUndefined();
    expect(estimate.items.find(item => item.id === "food-2")).toMatchObject({ amountVnd: 4 * 270_000, source: expect.stringContaining("tham khảo") });
    expect(estimate.items.find(item => item.id === "tickets-2")).toMatchObject({ amountVnd: 100_000, source: "Bảng giá tham khảo" });
    expect(estimate.items.find(item => item.id === "tickets-1")).toMatchObject({ amountVnd: 0 });
    expect(estimate.items.find(item => item.id === "rental-1")).toBeUndefined();
    expect(estimate.totalVnd).toBe(estimate.items.reduce((sum, item) => sum + (item.amountVnd ?? 0), 0));
  });
  it("counts a stop with no ticket entered as free, and says so", async () => {
    const estimate = await estimateTripCost(request({ plan: { days: [{ day: 1, distanceKm: 100, destinationIds: ["d2", "d4"] }] } }), deps());
    const tickets = estimate.items.find(item => item.id === "tickets-1")!;
    expect(tickets).toMatchObject({ amountVnd: 4 * 25_000, basis: expect.stringContaining("miễn phí: Dốc Thẩm Mã") });
    expect(tickets.basis).not.toContain("chưa có thông tin");
    expect(estimate.missing.some(item => item.startsWith("Vé"))).toBe(false);
  });
  it("never counts a missing price as 0 and names what is missing", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps());
    expect(estimate.items.find(item => item.id === "fuel-3")!.amountVnd).toBeNull();
    expect(estimate.items.find(item => item.id === "tickets-3")!.amountVnd).toBeNull();
    expect(estimate.missing).toEqual(expect.arrayContaining([expect.stringContaining("Xăng Ngày 3"), expect.stringContaining("Vé: 1 điểm chưa có giá (Ngày 3)")]));
  });
  it("uses the segment's reference rate, said plainly, when too few priced homestays are near", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps({ lodgingNightly: async () => null }));
    const lodging = estimate.items.find(item => item.id === "lodging-1")!;
    expect(lodging).toMatchObject({ amountVnd: 2 * 350_000, source: "Bảng giá tham khảo", basis: expect.stringContaining("giá tham khảo") });
    expect(estimate.missing.some(item => item.includes("Lưu trú"))).toBe(false);
  });
  it("prices a night from the homestay the traveler chose, and the area elsewhere", async () => {
    const chosenLodgingNightly = vi.fn<NonNullable<CostDeps["chosenLodgingNightly"]>>(async () => ({ perNightVnd: 300_000, name: "Nhà của Pao", asOf: "2026-12-03", source: "Giá homestay đã thu thập" }));
    const estimate = await estimateTripCost(request({ plan: { ...plan, chosenLodgings: [{ nightIndex: 1, placeId: "crawled:lodging:dong-van:pao" }] } }), deps({ chosenLodgingNightly }));
    expect(chosenLodgingNightly).toHaveBeenCalledWith({ placeId: "crawled:lodging:dong-van:pao", tier: "STANDARD" }, expect.anything());
    expect(estimate.items.find(item => item.id === "lodging-1")).toMatchObject({ amountVnd: 2 * 300_000, basis: expect.stringContaining("Nhà của Pao, nơi bạn đã chọn") });
    expect(estimate.items.find(item => item.id === "lodging-2")).toMatchObject({ amountVnd: 2 * 500_000, basis: expect.stringContaining("5 homestay") });
  });
  it("falls back to the area price when the chosen homestay has none", async () => {
    const estimate = await estimateTripCost(request({ plan: { ...plan, chosenLodgings: [{ nightIndex: 1, placeId: "crawled:lodging:x" }] } }), deps({ chosenLodgingNightly: async () => null }));
    expect(estimate.items.find(item => item.id === "lodging-1")).toMatchObject({ amountVnd: 2 * 500_000 });
  });
  it("lists each day in trip order and rounds fuel to the nearest 1.000đ", async () => {
    const accessLeg = {
      hubName: "TP Hà Giang (bến xe phía Nam)", homeCity: "Hà Nội", travelers: 1, outboundMinutes: 420, returnMinutes: 420, totalVnd: 325_000,
      outbound: [{ mode: "SLEEPER_BUS" as const, from: "Hà Nội", to: "TP Hà Giang", durationMinutes: 420, priceVndPerPerson: 325_000, priceSource: "ESTIMATE" as const }],
      return: [{ mode: "SLEEPER_BUS" as const, from: "TP Hà Giang", to: "Hà Nội", durationMinutes: 420, priceVndPerPerson: 325_000, priceSource: "ESTIMATE" as const }],
    };
    const odd = { days: [{ day: 1, distanceKm: 122, destinationIds: ["d1"] }, { day: 2, distanceKm: 50, destinationIds: [] }, { day: 3, distanceKm: 80, destinationIds: [] }], accessLeg };
    const estimate = await estimateTripCost(request({ plan: odd, journey: { origin: haGiangCityHubOrigin(), departureMinute: 300, returnDepartureMinute: null, wayToHaGiang: "COACH" } }), deps({ fuel: async () => ({ ...FUEL, vndPerLiter: 18_750 }) }));
    expect(estimate.items.filter(item => item.day === 1).map(item => item.id)).toEqual(["access-out-0", "rental-1", "fuel-1", "tickets-1", "food-1", "lodging-1", "parking-1"]);
    expect(estimate.items.filter(item => item.day === 3).map(item => item.id).at(-1)).toBe("access-back-0");
    // 122 km × 2.5 L/100 km × 18.750đ × 2 bikes = 114.375đ
    expect(estimate.items.find(item => item.id === "fuel-1")!.amountVnd).toBe(114_000);
  });
  it("gives up on a lookup that times out instead of blocking", async () => {
    const hang = () => new Promise<never>(() => {});
    const started = Date.now();
    const estimate = await estimateTripCost(request({ plan }), deps({ lodgingNightly: hang, fuel: hang }));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(estimate.items.filter(item => item.category === "lodging").every(item => item.source === "Bảng giá tham khảo")).toBe(true);
    expect(estimate.items.filter(item => item.id.startsWith("fuel")).every(item => item.amountVnd === null)).toBe(true);
    expect(estimate.missing.length).toBeGreaterThan(0);
  });
  it("survives a lookup that throws", async () => {
    const estimate = await estimateTripCost(request({ plan }), deps({ fuel: async () => { throw new Error("boom"); } }));
    expect(estimate.items.find(item => item.id === "fuel-1")!.amountVnd).toBeNull();
  });
  it("asks for the chosen homestay segment, per room", async () => {
    const lodgingNightly = vi.fn<CostDeps["lodgingNightly"]>(async () => ({ perNightVnd: 150_000, places: 3, asOf: "2026-12-02", source: "x" }));
    const estimate = await estimateTripCost(request({ plan, lodgingTier: "BUDGET" }), deps({ lodgingNightly }));
    expect(lodgingNightly.mock.calls[0]![0]).toMatchObject({ tier: "BUDGET", destinationId: "d1" });
    expect(estimate.items.find(item => item.id === "lodging-1")).toMatchObject({ amountVnd: 2 * 150_000, label: expect.stringContaining("homestay tiết kiệm") });
  });
  it("uses the crawled fuel price only when the live price is unavailable", async () => {
    const crawled = { ...FUEL, vndPerLiter: 25_000, source: "Petrolimex vùng 2 (bản thu thập)" };
    const fallback = await estimateTripCost(request({ plan }), deps({ fuel: async () => null, fuelFallback: async () => crawled }));
    expect(fallback.items.find(item => item.id === "fuel-1")).toMatchObject({ amountVnd: 400_000, source: expect.stringContaining("bản thu thập") });
    const fuelFallback = vi.fn(async () => crawled);
    await estimateTripCost(request({ plan }), deps({ fuelFallback }));
    expect(fuelFallback).not.toHaveBeenCalled();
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
  it("prices a TP Hà Giang motorbike from crawled shops, falling back to the reference table", async () => {
    const journey = { origin: haGiangCityHubOrigin(), departureMinute: 300, returnDepartureMinute: null, wayToHaGiang: "COACH" };
    const shops = { vndPerDay: 200_000, shops: 9, asOf: "2026-12-02", source: "Cửa hàng thuê xe KLTN thu thập" };
    const crawled = await estimateTripCost(request({ plan, journey }), deps({ motorbikeRentalHaGiang: async () => shops }));
    expect(crawled.items.find(item => item.id === "rental-1")).toMatchObject({ amountVnd: 2 * 200_000, source: shops.source, basis: expect.stringContaining("9 cửa hàng") });
    const none = await estimateTripCost(request({ plan, journey }), deps({ motorbikeRentalHaGiang: async () => null }));
    expect(none.items.find(item => item.id === "rental-1")).toMatchObject({ amountVnd: 2 * 175_000, source: expect.stringContaining("tham khảo") });
  });
  it("never uses Hà Giang motorbike shops for a Hà Nội or car rental", async () => {
    const motorbikeRentalHaGiang = vi.fn(async () => ({ vndPerDay: 200_000, shops: 9, asOf: "2026-12-02", source: "x" }));
    const estimate = await estimateTripCost(request({ plan, transport: "CAR", journey: { origin: hubOrigin("HA_NOI"), departureMinute: 360, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } }), deps({ motorbikeRentalHaGiang }));
    expect(motorbikeRentalHaGiang).not.toHaveBeenCalled();
    expect(estimate.items.find(item => item.id === "rental-1")).toMatchObject({ amountVnd: 900_000 });
  });
  it("rents in Hà Nội when the planned trip starts at the Hà Nội hub", async () => {
    const estimate = await estimateTripCost(request({ plan, transport: "CAR", journey: { origin: hubOrigin("HA_NOI"), departureMinute: 360, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } }), deps());
    expect(estimate.vehicle).toBe("RENT_HA_NOI");
    expect(estimate.items.find(item => item.id === "rental-2")).toMatchObject({ amountVnd: 900_000 });
  });
});

describe("cheaper options and budget", () => {
  it("offers one step down in lodging and meals, with the saving and the trade-off", async () => {
    const estimate = await estimateTripCost(request({ plan, lodgingTier: "PREMIUM", mealTier: "COMFORT" }), deps());
    const lodging = estimate.savings.find(saving => saving.apply.lodgingTier === "STANDARD")!;
    // Savings compare reference segment rates (cao cấp 600k → tầm trung 350k), 2 nights × 2 rooms
    expect(lodging.savesVnd).toBe(2 * 2 * (600_000 - 350_000));
    expect(lodging.tradeOff.length).toBeGreaterThan(0);
    expect(estimate.savings.find(saving => saving.apply.mealTier === "STANDARD")!.savesVnd).toBe(3 * 4 * (400_000 - 270_000));
  });
  it("has nothing cheaper at the lowest tiers", async () => {
    expect((await estimateTripCost(request({ plan, lodgingTier: "BUDGET", mealTier: "BUDGET" }), deps())).savings).toEqual([]);
  });
  it("never concludes 'within budget' while items are missing", () => {
    expect(compareBudget({ totalVnd: 1_000_000, missing: ["Vé"] }, 2_000_000)).toEqual({ status: "UNKNOWN", overByVnd: null });
    expect(compareBudget({ totalVnd: 3_000_000, missing: ["Vé"] }, 2_000_000)).toEqual({ status: "OVER", overByVnd: 1_000_000 });
    expect(compareBudget({ totalVnd: 1_000_000, missing: [] }, 2_000_000)).toEqual({ status: "WITHIN", overByVnd: 0 });
    expect(compareBudget({ totalVnd: 1_000_000, missing: [] }, null)).toBeNull();
  });
});

describe("parseBudgetVnd (form budget, whole group)", () => {
  it("reads plain numbers with separators and millions", () => {
    expect(parseBudgetVnd("")).toEqual({ ok: true, value: null });
    expect(parseBudgetVnd("5.000.000")).toEqual({ ok: true, value: 5_000_000 });
    expect(parseBudgetVnd("5 000 000đ")).toEqual({ ok: true, value: 5_000_000 });
    expect(parseBudgetVnd("5tr")).toEqual({ ok: true, value: 5_000_000 });
    expect(parseBudgetVnd("5,5 triệu")).toEqual({ ok: true, value: 5_500_000 });
  });
  it("rejects text, too little and too much, without guessing", () => {
    expect(parseBudgetVnd("khoảng 5 triệu")).toMatchObject({ ok: false });
    expect(parseBudgetVnd("-5000000")).toMatchObject({ ok: false });
    expect(parseBudgetVnd("50000")).toMatchObject({ ok: false, message: expect.stringContaining("tối thiểu") });
    expect(parseBudgetVnd("2000000000")).toMatchObject({ ok: false, message: expect.stringContaining("tối đa") });
  });
});
