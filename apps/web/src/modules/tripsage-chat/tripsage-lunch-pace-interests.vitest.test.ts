import { describe, expect, it } from "vitest";
import { createTripsageChatTools, type TripsageToolContext } from "./tripsage-chat-tools";
import { TRIPSAGE_CHAT_INSTRUCTIONS } from "./tripsage-chat-service";
import { buildDayTimeline } from "./tripsage-timeline";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerResult, TravelLeg } from "../trip-planner/planner-contract";
import type { RouteProvider } from "../trip-planner/planner-routes";
import type { TripsageTripInfo } from "./tripsage-chat-context";
import type { TripJourney } from "../trip-origin/trip-origin-contract";

const openRange = (opensAtMinute: number, closesAtMinute: number) =>
  ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
    dayOfWeek,
    status: "OPEN",
    intervals: [{ opensAtMinute, closesAtMinute }],
  }));

const quanBa: PlannerCandidate = {
  id: "hg-seed-cong-troi-quan-ba",
  name: "Cổng trời Quản Bạ",
  description: "Điểm ngắm cảnh Quản Bạ.",
  area: "Quản Bạ",
  category: "thiên nhiên, khám phá",
  interests: ["NATURE", "ADVENTURE"],
  address: "Quản Bạ, Hà Giang",
  latitude: 23.063,
  longitude: 104.992,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 45,
  minimumDurationMinutes: 20,
  isOutdoor: true,
  openingDays: openRange(360, 1110),
};

const docThamMa: PlannerCandidate = {
  id: "hg-seed-doc-tham-ma",
  name: "Dốc Thẩm Mã",
  description: "Dốc đèo nổi tiếng.",
  area: "Đồng Văn",
  category: "thiên nhiên, khám phá",
  interests: ["NATURE", "ADVENTURE"],
  address: "Phố Cáo, Đồng Văn, Hà Giang",
  latitude: 23.1645,
  longitude: 105.2395,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 20,
  minimumDurationMinutes: 10,
  isOutdoor: true,
  isMountainPass: true,
  openingDays: openRange(360, 1110),
};

const phoCoDongVan: PlannerCandidate = {
  id: "cmvtbpn09000108l8y4t9luc2",
  name: "Phố cổ Đồng Văn",
  description: "Khu phố cổ trung tâm Đồng Văn.",
  area: "Đồng Văn",
  category: "văn hóa - lịch sử, thư giãn",
  interests: ["CULTURE_HISTORY", "RELAXATION"],
  address: "Thị trấn Đồng Văn, Hà Giang",
  latitude: 23.2816,
  longitude: 105.3624,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 120,
  minimumDurationMinutes: 60,
  isOutdoor: true,
  openingDays: openRange(420, 1020),
};

const cotCoLungCu: PlannerCandidate = {
  id: "cmvku7fq4000108jss7z5wdil",
  name: "Cột cờ Lũng Cú",
  description: "Cực Bắc Tổ quốc.",
  area: "Đồng Văn",
  category: "thiên nhiên, văn hóa - lịch sử",
  interests: ["NATURE", "CULTURE_HISTORY"],
  address: "Xã Lũng Cú, Đồng Văn, Hà Giang",
  latitude: 23.3635,
  longitude: 105.3177,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 120,
  minimumDurationMinutes: 90,
  isOutdoor: true,
  openingDays: openRange(420, 1020),
};

const thonTha: PlannerCandidate = {
  id: "hg-seed-thon-tha",
  name: "Làng du lịch cộng đồng thôn Tha",
  description: "Làng nhà sàn người Tày.",
  area: "TP Hà Giang",
  category: "bản làng dân tộc, thư giãn",
  interests: ["ETHNIC_VILLAGES", "RELAXATION"],
  address: "Phương Độ, TP Hà Giang",
  latitude: 22.842,
  longitude: 104.961,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 90,
  minimumDurationMinutes: 45,
  isOutdoor: true,
  openingDays: openRange(420, 1080),
};

const loLoChai: PlannerCandidate = {
  id: "hg-seed-lo-lo-chai",
  name: "Làng Lô Lô Chải",
  description: "Làng văn hóa dân tộc Lô Lô ngay dưới chân Cột cờ Lũng Cú.",
  area: "Đồng Văn",
  category: "văn hóa - lịch sử, bản làng dân tộc",
  interests: ["CULTURE_HISTORY", "ETHNIC_VILLAGES"],
  address: "Lũng Cú, Đồng Văn, Hà Giang",
  latitude: 23.361,
  longitude: 105.318,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 90,
  minimumDurationMinutes: 45,
  isOutdoor: true,
  openingDays: openRange(420, 1080),
};

const leg = (from: string, to: string, distanceMeters: number, durationSeconds: number): TravelLeg => ({
  fromDestinationId: from,
  toDestinationId: to,
  status: "VERIFIED",
  reason: null,
  distanceMeters,
  durationSeconds,
  provider: "STADIA_MAPS",
});

const routes: RouteProvider = {
  route: async (pair) => {
    const k = `${pair.from.id}->${pair.to.id}`;
    if (k === `${quanBa.id}->${docThamMa.id}`) return leg(pair.from.id, pair.to.id, 62_200, 112 * 60);
    if (k === `${quanBa.id}->${phoCoDongVan.id}`) return leg(pair.from.id, pair.to.id, 97_000, 175 * 60);
    if (k === `${quanBa.id}->${cotCoLungCu.id}`) return leg(pair.from.id, pair.to.id, 123_000, 228 * 60);
    if (k === `${docThamMa.id}->${phoCoDongVan.id}` || k === `${phoCoDongVan.id}->${docThamMa.id}`) return leg(pair.from.id, pair.to.id, 34_800, 63 * 60);
    if (k === `${phoCoDongVan.id}->${cotCoLungCu.id}` || k === `${cotCoLungCu.id}->${phoCoDongVan.id}`) return leg(pair.from.id, pair.to.id, 25_900, 53 * 60);
    if (k === `${docThamMa.id}->${cotCoLungCu.id}` || k === `${cotCoLungCu.id}->${docThamMa.id}`) return leg(pair.from.id, pair.to.id, 60_700, 116 * 60);
    return leg(pair.from.id, pair.to.id, 20_000, 35 * 60);
  },
  coordinateRoute: async (pair) => {
    const isToDocThamMa = Math.abs(pair.to.latitude - docThamMa.latitude) < 0.01 && Math.abs(pair.to.longitude - docThamMa.longitude) < 0.01;
    const isToDongVan = Math.abs(pair.to.latitude - phoCoDongVan.latitude) < 0.01 && Math.abs(pair.to.longitude - phoCoDongVan.longitude) < 0.01;
    const isToLungCu = Math.abs(pair.to.latitude - cotCoLungCu.latitude) < 0.01 && Math.abs(pair.to.longitude - cotCoLungCu.longitude) < 0.01;
    const fromQuanBa = Math.abs(pair.from.latitude - quanBa.latitude) < 0.08;
    if (fromQuanBa && isToDocThamMa) return { status: "VERIFIED", reason: null, distanceMeters: 62_200, durationSeconds: 112 * 60, provider: "STADIA_MAPS" };
    if (fromQuanBa && isToDongVan) return { status: "VERIFIED", reason: null, distanceMeters: 97_000, durationSeconds: 175 * 60, provider: "STADIA_MAPS" };
    if (fromQuanBa && isToLungCu) return { status: "VERIFIED", reason: null, distanceMeters: 123_000, durationSeconds: 228 * 60, provider: "STADIA_MAPS" };
    return {
      status: "VERIFIED",
      reason: null,
      distanceMeters: 25_000,
      durationSeconds: 40 * 60,
      provider: "STADIA_MAPS",
    };
  },
};

const haGiangJourney: TripJourney = {
  origin: { label: "TP Hà Giang", latitude: 22.8036, longitude: 104.9783, confirmed: true, source: "MANUAL" },
  wayToHaGiang: "COACH",
  departureMinute: 480,
  returnDepartureMinute: null,
};

const toolExecOpts = (id: string) => ({ toolCallId: id, messages: [], context: {} as never });

describe("Ticket 04: chat tools wire per-day lunch shifting, pace, and Explore interest alignment", () => {
  it("resolves destination name/code in recordTripInfo dayWindows.lunchAfterDestinationId and merges sibling day windows", async () => {
    const emitted: TripsageTripInfo[] = [];
    const ctx: TripsageToolContext = {
      planning: {
        candidates: async () => [quanBa, docThamMa, phoCoDongVan, cotCoLungCu],
        routes,
        now: () => new Date("2026-12-02T10:00:00Z"),
      },
      emitItinerary: () => undefined,
      emitTripInfo: (info) => { emitted.push(info); },
      journey: haGiangJourney,
      tripInfo: {
        transport: "MOTORCYCLE",
        durationDays: 2,
        startDate: "2026-12-05",
        pace: "PACKED",
        dayWindows: [{ day: 1, startMinute: 810 }],
      },
      latestUserText: "hợp lí đấy, sau dốc thẩm mã thì nghỉ ăn",
    };

    const tools = createTripsageChatTools(ctx);
    const rec = await tools.recordTripInfo.execute!(
      { dayWindows: [{ day: 2, lunchAfterDestinationId: "Dốc Thẩm Mã" }] },
      toolExecOpts("t1"),
    ) as { ok: boolean };

    expect(rec.ok).toBe(true);
    expect(emitted.at(-1)?.dayWindows).toEqual([
      { day: 1, startMinute: 810 },
      { day: 2, lunchAfterDestinationId: docThamMa.id },
    ]);

    // OpenAI strict-schema null sub-fields must be stripped cleanly without overwriting sibling/unset bounds.
    const recNullable = await tools.recordTripInfo.execute!(
      {
        dayWindows: [
          {
            day: 2,
            startMinute: null,
            endMinute: null,
            lunchStartMinute: null,
            lunchAfterDestinationId: "Phố cổ Đồng Văn",
          },
        ],
      },
      toolExecOpts("t1b"),
    ) as { ok: boolean };
    expect(recNullable.ok).toBe(true);
    expect(emitted.at(-1)?.dayWindows).toEqual([
      { day: 1, startMinute: 810 },
      { day: 2, lunchAfterDestinationId: phoCoDongVan.id },
    ]);
  });

  it("shifts Day 2 lunch right after Dốc Thẩm Mã even on an unchanged-stops edit, trims Đồng Văn gently, and stays 5/5 PASS & saveable", async () => {
    let latestPlan: PlannerResult | null = null;
    const ctx: TripsageToolContext = {
      planning: {
        candidates: async () => [quanBa, docThamMa, phoCoDongVan, cotCoLungCu],
        routes,
        now: () => new Date("2026-12-02T10:00:00Z"),
      },
      emitItinerary: (res) => { latestPlan = res; },
      journey: haGiangJourney,
      tripInfo: {
        transport: "MOTORCYCLE",
        durationDays: 2,
        startDate: "2026-12-05",
        pace: "PACKED",
        mustIncludeDestinationIds: [cotCoLungCu.id],
      },
      currentItinerary: {
        days: [
          { day: 1, stops: [{ id: quanBa.id, name: quanBa.name, arrivalMinute: 480, departureMinute: 525 }] },
          {
            day: 2,
            stops: [
              { id: docThamMa.id, name: docThamMa.name, arrivalMinute: 600, departureMinute: 620 },
              { id: phoCoDongVan.id, name: phoCoDongVan.name, arrivalMinute: 700, departureMinute: 820 },
              { id: cotCoLungCu.id, name: cotCoLungCu.name, arrivalMinute: 885, departureMinute: 1005 },
            ],
          },
        ],
      },
      latestUserText: "hợp lí đấy, ngày 2 sau dốc thẩm mã thì nghỉ ăn",
    };

    const tools = createTripsageChatTools(ctx);
    const rec = await tools.recordTripInfo.execute!(
      { dayWindows: [{ day: 2, lunchAfterDestinationId: "Dốc Thẩm Mã" }] },
      toolExecOpts("t1"),
    ) as { ok: boolean };
    expect(rec.ok).toBe(true);

    const proposed = await tools.proposeItinerary.execute!(
      {
        selection: {
          days: [[quanBa.id], [docThamMa.id, phoCoDongVan.id, cotCoLungCu.id]],
        },
        lockedDays: [2],
      },
      toolExecOpts("t2"),
    ) as {
      ok: boolean;
      eligibleForFinalConfirmation: boolean;
      lunchByDay?: Array<{ day: number; start: string; end: string; afterStop?: string }>;
      trimmedVisits?: Array<{ destinationId: string; fromMinutes: number; toMinutes: number }>;
    };

    expect(proposed.ok).toBe(true);
    expect(proposed.eligibleForFinalConfirmation).toBe(true);
    expect(latestPlan).not.toBeNull();
    expect(latestPlan!.checks.every(c => c.status === "PASS")).toBe(true);

    const tl = buildDayTimeline(latestPlan!);
    const day2Items = tl.days[1]!.items;
    const lunchIdx = day2Items.findIndex(i => i.kind === "LUNCH");
    const firstVisitIdx = day2Items.findIndex(i => i.slotId === "d2-visit-1");
    const secondVisitIdx = day2Items.findIndex(i => i.slotId === "d2-visit-2");
    expect(lunchIdx).toBeGreaterThan(firstVisitIdx);
    expect(lunchIdx).toBeLessThan(secondVisitIdx);
    expect(proposed.lunchByDay?.find(l => l.day === 2)?.afterStop).toBe("Dốc Thẩm Mã");
    expect(proposed.trimmedVisits?.some(v => v.destinationId === phoCoDongVan.id)).toBe(true);
  }, 15_000);

  it("ranks Explore-matched destinations first in listDestinations and returns interestAlignment in proposeItinerary", async () => {
    const ctx: TripsageToolContext = {
      planning: {
        candidates: async () => [quanBa, docThamMa, phoCoDongVan, cotCoLungCu, thonTha, loLoChai],
        routes,
        now: () => new Date("2026-12-02T10:00:00Z"),
      },
      emitItinerary: () => undefined,
      journey: haGiangJourney,
      tripInfo: {
        transport: "MOTORCYCLE",
        durationDays: 2,
        startDate: "2026-12-05",
        pace: "MODERATE",
        interests: ["ETHNIC_VILLAGES"],
      },
      latestUserText: "mình thích bản làng dân tộc",
    };

    const tools = createTripsageChatTools(ctx);
    const listed = await tools.listDestinations.execute!(
      {},
      toolExecOpts("t1"),
    ) as {
      ok: boolean;
      destinations: Array<{ id: string; matchesInterests?: boolean; matchedInterests?: string[] }>;
    };

    expect(listed.ok).toBe(true);
    // First 2 destinations in listDestinations must be the 2 ETHNIC_VILLAGES stops!
    const topTwo = listed.destinations.slice(0, 2);
    expect(topTwo.every(d => d.matchesInterests === true)).toBe(true);
    expect(topTwo.map(d => d.id).sort()).toEqual([loLoChai.id, thonTha.id].sort());

    const proposed = await tools.proposeItinerary.execute!(
      {
        selection: { days: [[thonTha.id], [loLoChai.id, cotCoLungCu.id]] },
        lockedDays: [1, 2],
      },
      toolExecOpts("t2"),
    ) as {
      ok: boolean;
      interestAlignment?: {
        requestedInterests: string[];
        matchedStops: string[];
        supplementedStops: string[];
      };
    };

    expect(proposed.ok).toBe(true);
    expect(proposed.interestAlignment).toEqual({
      requestedInterests: ["Bản làng dân tộc"],
      matchedStops: ["Làng du lịch cộng đồng thôn Tha", "Làng Lô Lô Chải"],
      supplementedStops: ["Cột cờ Lũng Cú"],
    });
  });

  it("exposes 5W1H transparency metadata (dayScheduleSummary, timingBasis, uncheckedReasons) and 5W1H prompt rules", async () => {
    const missingMinStop: PlannerCandidate = {
      ...thonTha,
      id: "hg-missing-min",
      name: "Điểm thiếu mức tối thiểu",
      minimumDurationMinutes: null,
      suggestedDurationMinutes: 60,
    };
    const ctx: TripsageToolContext = {
      planning: {
        candidates: async () => [quanBa, missingMinStop],
        routes,
        now: () => new Date("2026-12-02T10:00:00Z"),
      },
      emitItinerary: () => undefined,
      journey: haGiangJourney,
      tripInfo: {
        transport: "MOTORCYCLE",
        durationDays: 1,
        startDate: "2026-12-05",
        pace: "MODERATE",
      },
      latestUserText: "lập lịch 1 ngày",
    };

    const tools = createTripsageChatTools(ctx);
    const proposed = await tools.proposeItinerary.execute!(
      { selection: { days: [[quanBa.id, missingMinStop.id]] }, lockedDays: [1] },
      toolExecOpts("t-5w1h"),
    ) as {
      ok: boolean;
      dayScheduleSummary?: Array<{
        day: number;
        distanceKm: number | null;
        drivingMinutes: number | null;
        restMinutes: number;
        stops: Array<{ name: string; arrival: string | null; departure: string | null; visitMinutes: number }>;
      }>;
      timingBasis?: { vehicle: string; maxAverageSpeedKmh: number; restPolicy: string; includesScenicPhotoBuffer: boolean };
      uncheckedReasons?: Array<{ check: string; code: string; message: string }>;
    };

    expect(proposed.ok).toBe(true);
    expect(proposed.dayScheduleSummary).toHaveLength(1);
    const quanBaSummary = proposed.dayScheduleSummary![0]!.stops.find(s => s.name === quanBa.name);
    expect(quanBaSummary).toMatchObject({
      name: quanBa.name,
      visitMinutes: 45,
    });
    expect(quanBaSummary?.arrival).toMatch(/^\d{2}:\d{2}$/);
    expect(proposed.timingBasis).toMatchObject({
      vehicle: "Xe máy",
      maxAverageSpeedKmh: 40,
      includesScenicPhotoBuffer: true,
    });
    expect(proposed.uncheckedReasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          check: "MINIMUM_DURATION",
          code: "MINIMUM_UNKNOWN",
        }),
      ]),
    );
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("5W1H");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("40 km/h");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("uncheckedReasons");
  });
});
