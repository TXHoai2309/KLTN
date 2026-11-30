import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { weekdays } from "@/modules/destination/destination-contract";
import { candidate, fakeRoutes } from "@/modules/trip-planner/__fixtures__/planner-fixtures";
import type { PlannerCandidate } from "@/modules/trip-planner/planner-candidates";
import { getReferenceSampleTimeline, sampleOptionsOf } from "@/modules/reference-itinerary/reference-itinerary-service";
import type { ReferenceItinerarySummaryDto } from "@/modules/reference-itinerary/reference-itinerary-contract";
import { SuggestedStopOrder, SuggestedTimeline } from "./[slug]/suggested-timeline";
import SuggestedWorkspace from "./[slug]/suggested-workspace";
import { SuggestedTripsTab, suggestedListHref } from "./suggested-trips-tab";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

// TEST ONLY: synthetic places and itinerary rows (REF-04).
const open = weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 420, closesAtMinute: 1080 }] }));
const places: PlannerCandidate[] = [
  candidate("lung-cu", { name: "Cột cờ Lũng Cú", openingDays: open, suggestedDurationMinutes: 60 }),
  candidate("lo-lo-chai", { name: "Làng Lô Lô Chải", openingDays: open, suggestedDurationMinutes: 90 }),
];
const destination = (name: string) => ({ name, area: "Đồng Văn", visibility: "VISIBLE", deletedAt: null, suggestedDurationMinutes: 60, media: [] });
const row = (publishedValidation: unknown) => ({
  id: "ref-1", slug: "cuc-bac-lung-cu-2-ngay", title: "Cực Bắc Lũng Cú 2 ngày", summary: "Nghỉ đêm dưới chân cột cờ.", durationDays: 2,
  transports: ["MOTORCYCLE", "CAR"], themes: ["FAMOUS"], pace: "MODERATE", bestMonths: [], sourceNote: null, reviewedAt: null,
  visibility: "VISIBLE", publishedAt: new Date("2026-11-30T00:00:00Z"), publishedValidation, updatedAt: new Date("2026-11-30T00:00:00Z"), deletedAt: null,
  days: [
    { dayIndex: 1, overnightTown: "Đồng Văn", note: "Ăn tối ở phố cổ.", startMinute: null, endMinute: null, stops: [{ order: 1, destinationId: "lung-cu", plannedDurationMinutes: null, destination: destination("Cột cờ Lũng Cú") }] },
    { dayIndex: 2, overnightTown: null, note: null, startMinute: null, endMinute: null, stops: [{ order: 1, destinationId: "lo-lo-chai", plannedDurationMinutes: null, destination: destination("Làng Lô Lô Chải") }] },
  ],
});
const depsFor = (record: ReturnType<typeof row>) => {
  const candidates = vi.fn(async (ids: readonly string[]) => places.filter(place => ids.includes(place.id)));
  const routes = {
    ...fakeRoutes,
    coordinateRoute: async () => ({ status: "VERIFIED" as const, reason: null, durationSeconds: 2700, distanceMeters: 25_000, provider: "GOOGLE_MAPS" as const }),
  };
  return {
    candidates,
    deps: {
      database: { referenceItinerary: { findFirst: vi.fn(async () => record) } } as never,
      plan: { candidates, routes },
      now: () => new Date("2026-12-01T03:00:00Z"),
    },
  };
};

describe("sample date for the public timeline (R4)", () => {
  it("uses the date and transport the Admin checked when publishing", () => {
    expect(sampleOptionsOf({ transports: ["MOTORCYCLE", "CAR"], publishedValidation: { sampleStartDate: "2026-12-06", transport: "CAR" } }, new Date("2026-12-01T00:00:00Z")))
      .toEqual({ startDate: "2026-12-06", transport: "CAR", fromPublishCheck: true });
  });
  it("falls back to two weeks out with the first transport when no check was recorded", () => {
    expect(sampleOptionsOf({ transports: ["MOTORCYCLE"], publishedValidation: null }, new Date("2026-12-01T00:00:00Z")))
      .toEqual({ startDate: "2026-12-15", transport: "MOTORCYCLE", fromPublishCheck: false });
    expect(sampleOptionsOf({ transports: ["MOTORCYCLE"], publishedValidation: { sampleStartDate: "2026-12-06", transport: "CAR" } }, new Date("2026-12-01T00:00:00Z")).fromPublishCheck).toBe(false);
  });
});

describe("public sample timeline (R4)", () => {
  it("schedules the written days without sign-in, returns the full days, and caches per revision", async () => {
    const { deps, candidates } = depsFor(row({ sampleStartDate: "2026-12-06", transport: "MOTORCYCLE" }));
    const first = await getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps);
    expect(first?.sampleStartDate).toBe("2026-12-06");
    expect(first?.fromPublishCheck).toBe(true);
    expect(first?.timeline.days.map(day => day.stops.map(stop => stop.destination.id))).toEqual([["lung-cu"], ["lo-lo-chai"]]);
    expect(first?.timeline.days[0]?.stops[0]?.arrivalMinute).not.toBeNull();
    await getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps);
    expect(candidates).toHaveBeenCalledTimes(1);
  });

  it("returns null instead of throwing when planning fails", async () => {
    const record = { ...row(null), id: "ref-2", updatedAt: new Date("2026-11-29T00:00:00Z") };
    const { deps } = depsFor(record);
    deps.plan.candidates.mockRejectedValueOnce(new Error("db down"));
    await expect(getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps)).resolves.toBeNull();
  });
});

describe("suggested trip timeline cards (R8/R9 + ADR-63)", () => {
  it("shows clocks, DayTimeline stop cards, coach access cards, the day note and the night's town", async () => {
    const { deps } = depsFor({ ...row({ sampleStartDate: "2026-12-06", transport: "MOTORCYCLE" }), id: "ref-3" });
    const sample = (await getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps))!;
    const html = renderToStaticMarkup(createElement(SuggestedTimeline, {
      timeline: sample.timeline,
      wayToHaGiang: sample.wayToHaGiang,
      coach: sample.coach,
      dayInfo: [{ dayIndex: 1, note: "Ăn tối ở phố cổ.", overnightTown: "Đồng Văn" }, { dayIndex: 2, note: null, overnightTown: null }],
      dayOffset: 0,
      origin: sample.coach ? { label: sample.coach.hubLabel, departureMinute: null } : null,
      issues: [{ day: 2, message: "Ngày 2: lưu ý thử" }],
    }));
    expect(html).toContain("Cột cờ Lũng Cú");
    expect(html).toContain("dt-visit-time");
    expect(html).toContain("Xe khách lên TP Hà Giang");
    expect(html).toContain("Giờ xe dự kiến, kiểm tra với nhà xe");
    expect(html).toContain("Ăn tối ở phố cổ.");
    expect(html).toContain("Nhận phòng · Đồng Văn");
    expect(html).toContain("Ngày 2: lưu ý thử");
    expect(html).not.toContain("Hạn");
  });

  it("falls back to the written stop order and says there is no route data", () => {
    const html = renderToStaticMarkup(createElement(SuggestedStopOrder, { days: [{ dayIndex: 1, note: null, overnightTown: "Đồng Văn", stops: [{ destinationId: "lung-cu", name: "Cột cờ Lũng Cú" }] }] }));
    expect(html).toContain("Chưa có dữ liệu tuyến");
    expect(html).toContain("/destinations/lung-cu");
  });
});

describe("suggested trips tab (R3/R10)", () => {
  const item: ReferenceItinerarySummaryDto = {
    id: "ref-1", slug: "cuc-bac-lung-cu-2-ngay", title: "Cực Bắc Lũng Cú 2 ngày", summary: "Nghỉ đêm dưới chân cột cờ.", durationDays: 2,
    transports: ["MOTORCYCLE"], themes: ["FAMOUS", "CULTURE"], pace: "MODERATE", bestMonths: [], visibility: "VISIBLE", updatedAt: "2026-11-30T00:00:00.000Z",
    stopCount: 5, areas: ["Lũng Cú"], coverImage: { url: "https://res.cloudinary.com/demo/lung-cu.jpg", alt: "Cột cờ" },
  };
  it("renders three dropdown filters and cards linking to the new detail address", () => {
    const html = renderToStaticMarkup(createElement(SuggestedTripsTab, { items: [item], query: {} }));
    expect((html.match(/<select/g) ?? []).length).toBe(3);
    expect(html).not.toContain("it-chip");
    expect(html).not.toContain("Xóa lọc");
    expect(html).toContain('href="/trips/suggested/cuc-bac-lung-cu-2-ngay"');
    expect(html).toContain("lung-cu.jpg");
    expect(html).toContain("2 ngày · 5 điểm");
  });
  it("REF-05: shows unchecked lunch, nearby and evening suggestions and the day's sun and season notes", async () => {
    const { deps } = depsFor({ ...row({ sampleStartDate: "2026-12-06", transport: "MOTORCYCLE" }), id: "ref-5" });
    const sample = (await getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps))!;
    const html = renderToStaticMarkup(createElement(SuggestedTimeline, {
      timeline: sample.timeline,
      wayToHaGiang: sample.wayToHaGiang,
      coach: sample.coach,
      dayInfo: [{ dayIndex: 1, note: null, overnightTown: "Đồng Văn" }, { dayIndex: 2, note: null, overnightTown: null }],
      dayOffset: 0,
      origin: null,
      issues: [],
      suggestions: [
        { day: 1, slot: "visit-1", kind: "ACTIVITY", placeId: "p1", name: "Quán cà phê thử", distanceKm: 0.4 },
        { day: 1, slot: "lunch", kind: "MEAL", placeId: "p2", name: "Quán ăn thử", distanceKm: 0.8 },
        { day: 1, slot: "overnight", kind: "EVENING", placeId: "p3", name: "Chợ đêm thử", distanceKm: 1.2 },
        { day: 2, slot: "overnight", kind: "EVENING", placeId: "p4", name: "Không hiện ngày cuối", distanceKm: 1 },
      ],
      advisories: {
        planning: [{ kind: "OUT_OF_SEASON", day: 1, destinationId: "lung-cu", month: 12, bestMonths: [9, 10] }],
        sunTimes: [{ day: 1, sunriseMinute: 390, sunsetMinute: 1035 }],
        sun: [],
      },
    }));
    for (const text of ["Gần đây:", "Quán cà phê thử", "Nghỉ trưa", "Quán ăn thử", "Ăn tối gần chỗ nghỉ", "Chợ đêm thử", "Bình minh 06:30 · Hoàng hôn 17:15", "đẹp nhất"]) expect(html).toContain(text);
    expect(html).not.toContain("Không hiện ngày cuối");
  });

  it("offers to clear filters only when one is active, and keeps the tab in the URL", () => {
    expect(renderToStaticMarkup(createElement(SuggestedTripsTab, { items: [], query: { theme: "FAMOUS" } }))).toContain("Xóa lọc");
    expect(suggestedListHref({ theme: "FAMOUS", days: "2-3" })).toBe("/trips?tab=suggested&theme=FAMOUS&days=2-3");
  });

  it("ADR-63 T1: SuggestedWorkspace renders Cách lên Hà Giang (COACH default) without clock inputs or travel-day toggles", async () => {
    const { deps } = depsFor({ ...row({ sampleStartDate: "2026-12-06", transport: "MOTORCYCLE" }), id: "ref-ws" });
    const sample = (await getReferenceSampleTimeline("cuc-bac-lung-cu-2-ngay", deps))!;
    const html = renderToStaticMarkup(createElement(SuggestedWorkspace, {
      slug: "cuc-bac-lung-cu-2-ngay",
      transports: ["MOTORCYCLE", "CAR"],
      signedIn: true,
      loginHref: "/login",
      sample,
      suggestions: [],
      fuel: null,
      dayInfo: [{ dayIndex: 1, note: null, overnightTown: "Đồng Văn" }, { dayIndex: 2, note: null, overnightTown: null }],
      stopOrder: [],
      stopMeta: {},
      side: null,
    }));
    expect(html).toContain("Cách lên Hà Giang");
    expect(html).toContain("Xe khách tới TP Hà Giang");
    expect(html).toContain("Tự đi xe từ nhà");
    expect(html).not.toContain("Bắt đầu tham quan ngày 1");
    expect(html).not.toContain("Thêm 1 ngày đi");
    expect(html).not.toContain("Thêm 1 ngày về");
    expect(html).not.toContain("Giờ khởi hành ngày đầu");
    expect(html).toContain("Vé xe khách (đi và về)");
  });
});
