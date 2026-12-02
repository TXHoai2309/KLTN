import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { TripCostEstimate } from "@/modules/trip-cost/trip-cost-contract";
import { costPlanDays, requestTripCost } from "@/modules/trip-cost/trip-cost-client";
import { TripCostRangeView, TripCostView } from "./trip-cost-panel";

const estimate: TripCostEstimate = {
  mode: "PLAN", travelers: 2, vehicle: "RENT_HA_GIANG", lodgingTier: "HOTEL", mealTier: "STANDARD", range: null, computedAt: "2026-12-02T07:30:00.000Z",
  items: [
    { id: "fuel-1", day: 1, category: "transport", label: "Xăng Ngày 1", amountVnd: 120_000, basis: "120 km", source: "Petrolimex vùng 2", fetchedAt: "2026-11-26" },
    { id: "lodging-1", day: 1, category: "lodging", label: "Lưu trú đêm 1", amountVnd: null, basis: "Chưa tra được giá phòng", source: "Google Hotels qua SerpAPI", fetchedAt: null, referenceVnd: 750_000 },
  ],
  totalVnd: 120_000, missing: ["Lưu trú đêm 1 (Ngày 1)"],
  savings: [{ id: "lodging-HOMESTAY", label: "Đổi sang homestay phòng riêng", savesVnd: 300_000, tradeOff: "Ít tiện nghi.", apply: { lodgingTier: "HOMESTAY" } }],
};
const view = (budgetVnd: number | null = null) => renderToStaticMarkup(createElement(TripCostView, {
  estimate, status: "ready", lodgingTier: "HOTEL", mealTier: "STANDARD", travelers: 2, budgetVnd,
  onLodgingTier: () => {}, onMealTier: () => {}, onTravelers: () => {}, onBudget: () => {}, onApply: () => {},
}));

describe("TripCostView", () => {
  it("shows priced items with their source and time, and a missing price as 'chưa có dữ liệu', never 0", () => {
    const html = view();
    expect(html).toContain("120.000");
    expect(html).toContain("Petrolimex vùng 2");
    expect(html).toContain("26/11/2026");
    expect(html).toContain("chưa có dữ liệu");
    expect(html).toContain("Còn thiếu");
    expect(html).toContain("Lưu trú đêm 1 (Ngày 1)");
    expect(html).toContain("ước tính");
  });
  it("offers the cheaper option with its saving and trade-off, applied only on click", () => {
    const html = view();
    expect(html).toContain("Đổi sang homestay phòng riêng");
    expect(html).toContain("300.000");
    expect(html).toContain("Ít tiện nghi.");
    expect(html).toMatch(/<button[^>]*>Áp dụng<\/button>/);
  });
  it("does not call an incomplete total within budget", () => {
    expect(view(5_000_000)).toContain("Chưa kết luận");
    expect(view(100_000)).toContain("Vượt ngân sách");
  });
  it("shows the form range", () => {
    const html = renderToStaticMarkup(createElement(TripCostRangeView, { estimate: { ...estimate, mode: "FORM", range: { lowVnd: 2_000_000, highVnd: 5_500_000 } }, status: "ready" }));
    expect(html).toContain("2.000.000");
    expect(html).toContain("5.500.000");
    expect(html).toContain("Lưu trú đêm 1 (Ngày 1)");
  });
});

describe("cost client helpers", () => {
  it("sums each day's checked km and keeps a day without distances unknown", () => {
    expect(costPlanDays(
      [{ dayIndex: 1, visits: [{ destinationId: "a" }] }, { dayIndex: 2, visits: [] }, { dayIndex: 3, visits: [{ destinationId: "b" }] }],
      [{ day: 1, distanceMeters: 300_000 }, { day: 1, distanceMeters: 15_400 }, { day: 3, distanceMeters: null }],
    )).toEqual([{ day: 1, distanceKm: 315.4, destinationIds: ["a"] }, { day: 2, distanceKm: 0, destinationIds: [] }, { day: 3, distanceKm: null, destinationIds: ["b"] }]);
    expect(costPlanDays([{ dayIndex: 1, visits: [] }], null)[0]!.distanceKm).toBeNull();
  });
  it("returns a message instead of throwing when the server fails, and caches a success", async () => {
    const request = { requirement: { startDate: "2030-01-01", durationDays: 2, transport: "CAR" as const } };
    expect(await requestTripCost(request, undefined, vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toMatchObject({ ok: false });
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: true, data: estimate }), { status: 200 }));
    await requestTripCost(request, undefined, fetcher as unknown as typeof fetch);
    await requestTripCost(request, undefined, fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
