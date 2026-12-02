import { describe, expect, it } from "vitest";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { createTripsageChatTools } from "./tripsage-chat-tools";
import { TRIPSAGE_CHAT_INSTRUCTIONS } from "./tripsage-chat-service";

const NHO_QUE: PlannerCandidate = {
  id: "dest-nho-que",
  name: "Sông Nho Quế",
  description: "Trải nghiệm đi thuyền trên sông Nho Quế dưới chân đèo Mã Pì Lèng.",
  area: "khu vực hà giang",
  category: "thiên nhiên – thắng cảnh",
  latitude: 23.1907,
  longitude: 105.4695,
  address: "Khu vực bến thuyền Nho Quế 1, xã Mèo Vạc, tỉnh Tuyên Quang",
  image: null,
  suggestedDurationMinutes: 90,
  minimumDurationMinutes: 60,
  visibility: "VISIBLE",
  revision: "v1",
  isOutdoor: true,
  openingDays: [
    { dayOfWeek: "MONDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "TUESDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "WEDNESDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "THURSDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "FRIDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "SATURDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
    { dayOfWeek: "SUNDAY", status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1020 }] },
  ],
};

const LUNG_CU: PlannerCandidate = {
  ...NHO_QUE,
  id: "dest-lung-cu",
  name: "Cột cờ Lũng Cú",
  ticketPrice: "40.000đ/người lớn",
  openingDays: [
    { dayOfWeek: "SUNDAY", status: "OPEN", intervals: [{ opensAtMinute: 300, closesAtMinute: 1020 }, { opensAtMinute: 420, closesAtMinute: 1020 }] },
    { dayOfWeek: "MONDAY", status: "CLOSED", intervals: [] },
  ],
};

const EMPTY_ROUTES = {
  route: async () => ({
    fromDestinationId: "",
    toDestinationId: "",
    status: "INSUFFICIENT_DATA" as const,
    reason: "NOT_CONFIGURED" as const,
    durationSeconds: null,
    distanceMeters: null,
    provider: null,
  }),
};

describe("Point 5 — getDestinationInfo tool for catalog opening hours & ticket price (L8)", () => {
  it("returns Sunday opening hours (06:00–17:00) and explicit 'chưa có giá vé trong dữ liệu' for Sông Nho Quế", async () => {
    const tools = createTripsageChatTools({
      planning: { candidates: async () => [NHO_QUE, LUNG_CU], routes: EMPTY_ROUTES, now: () => new Date("2026-11-23T05:00:00Z") },
      emitItinerary: () => {},
    });

    // Resolve by short code D1 after listDestinations or directly by catalog id / name
    const byId = await tools.getDestinationInfo.execute!(
      { destinationId: "dest-nho-que", dayOfWeek: "SUNDAY" },
      { toolCallId: "g1", messages: [], context: {} },
    ) as {
      ok: boolean;
      name: string;
      source: string;
      requestedDay?: { dayOfWeek: string; labelVi: string; status: string; intervals: string[]; summary: string };
      ticketPrice: string | null;
      ticketPriceNote: string;
      note: string;
    };

    expect(byId.ok).toBe(true);
    expect(byId.name).toBe("Sông Nho Quế");
    expect(byId.source).toContain("dữ liệu điểm đến");
    expect(byId.requestedDay).toMatchObject({
      dayOfWeek: "SUNDAY",
      labelVi: "Chủ Nhật",
      status: "OPEN",
      intervals: ["06:00–17:00"],
    });
    expect(byId.requestedDay!.summary).toContain("Chủ Nhật");
    expect(byId.requestedDay!.summary).toContain("06:00–17:00");
    expect(byId.ticketPrice).toBeNull();
    expect(byId.ticketPriceNote).toContain("chưa có giá vé trong dữ liệu");
  });

  it("resolves weekday from ISO date (2026-12-20 = Sunday), merges overlapping intervals, and returns catalog ticketPrice when present", async () => {
    const tools = createTripsageChatTools({
      planning: { candidates: async () => [NHO_QUE, LUNG_CU], routes: EMPTY_ROUTES, now: () => new Date("2026-11-23T05:00:00Z") },
      emitItinerary: () => {},
    });

    const byDate = await tools.getDestinationInfo.execute!(
      { destinationId: "Cột cờ Lũng Cú", date: "2026-12-20" },
      { toolCallId: "g2", messages: [], context: {} },
    ) as {
      ok: boolean;
      name: string;
      requestedDay?: { dayOfWeek: string; intervals: string[]; summary: string };
      ticketPrice: string | null;
    };

    expect(byDate.ok).toBe(true);
    expect(byDate.name).toBe("Cột cờ Lũng Cú");
    expect(byDate.requestedDay!.dayOfWeek).toBe("SUNDAY");
    expect(byDate.requestedDay!.intervals).toEqual(["05:00–17:00"]);
    expect(byDate.ticketPrice).toBe("40.000đ/người lớn");
  });

  it("resolves short code D1 and returns CLOSED when destination is closed on that weekday", async () => {
    const tools = createTripsageChatTools({
      planning: { candidates: async () => [NHO_QUE, LUNG_CU], routes: EMPTY_ROUTES, now: () => new Date("2026-11-23T05:00:00Z") },
      emitItinerary: () => {},
    });

    await tools.listDestinations.execute!({}, { toolCallId: "l1", messages: [], context: {} });
    const res = await tools.getDestinationInfo.execute!(
      { destinationId: "D2", dayOfWeek: "MONDAY" },
      { toolCallId: "g3", messages: [], context: {} },
    ) as { ok: boolean; requestedDay?: { status: string; summary: string } };

    expect(res.ok).toBe(true);
    expect(res.requestedDay!.status).toBe("CLOSED");
    expect(res.requestedDay!.summary).toContain("Đóng cửa");
  });

  it("instructs persona to use getDestinationInfo for opening hours/tickets and disambiguate references like 'điểm thứ 2'", () => {
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("getDestinationInfo");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("chưa có giá vé trong dữ liệu");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toMatch(/điểm thứ 2|mơ hồ/iu);
  });

  it("ADR-71: exposes scheduleRules/timeWindows in getDestinationInfo, specialEventsOnTrip/bestMonths in listDestinations, and stopAdvisory in proposeItinerary", async () => {
    const CLOSED_WEEK = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
      dayOfWeek,
      status: "CLOSED",
      intervals: [],
    }));
    const KHAU_VAI: PlannerCandidate = {
      ...NHO_QUE,
      id: "dest-khau-vai",
      name: "Chợ tình Khâu Vai",
      latitude: 23.167,
      longitude: 105.475,
      bestMonths: [4, 5],
      openingDays: CLOSED_WEEK,
      scheduleRules: [
        {
          kind: "LUNAR_YEARLY",
          effect: "ONLY_OPEN",
          label: "Chợ tình Khâu Vai",
          intervalDays: null,
          anchorDate: null,
          month: 3,
          day: 26,
          durationDays: 2,
          start: null,
          end: null,
          note: "Chiều và đêm 26/3 âm lịch đông vui nhất.",
        },
      ],
    };
    const PHO_CAO: PlannerCandidate = {
      ...NHO_QUE,
      id: "dest-pho-cao",
      name: "Làng Phố Cáo",
      latitude: 23.22,
      longitude: 105.235,
      bestMonths: [10, 11, 12],
      isMountainPass: true,
      visitNotes: "Nên dạo bộ trong bản để xem nhà trình tường đất.",
      timeWindows: [
        { kind: "BEST", start: "07:00", end: "11:00", months: [], reason: "Sương tan bớt, nắng sáng đẹp" },
        { kind: "AVOID", start: "17:00", end: "24:00", months: [], reason: "Trời tối nhanh, sương mù dày" },
      ],
      scheduleRules: [
        {
          kind: "EVERY_N_DAYS",
          effect: "HIGHLIGHT",
          label: "Chợ phiên Phố Cáo",
          intervalDays: 6,
          anchorDate: "2026-12-02",
          month: null,
          day: null,
          durationDays: 1,
          start: "05:00",
          end: "11:00",
          note: "Chợ lùi họp ngày Thìn và Tuất, đông vui buổi sáng.",
        },
      ],
    };

    const OK_ROUTES = {
      route: async ({ from, to }: { from: { id: string }; to: { id: string } }) => ({
        fromDestinationId: from.id,
        toDestinationId: to.id,
        status: "VERIFIED" as const,
        reason: null,
        durationSeconds: 1800,
        distanceMeters: 12000,
        provider: "STADIA_MAPS" as const,
      }),
      coordinateRoute: async () => ({
        status: "VERIFIED" as const,
        reason: null,
        durationSeconds: 3600,
        distanceMeters: 25000,
        provider: "STADIA_MAPS" as const,
      }),
    };

    const tools = createTripsageChatTools({
      planning: { candidates: async () => [KHAU_VAI, PHO_CAO, NHO_QUE], routes: OK_ROUTES, now: () => new Date("2026-11-23T05:00:00Z") },
      tripInfo: { startDate: "2026-12-07", durationDays: 2, transport: "MOTORCYCLE", interests: [] },
      emitItinerary: () => {},
    });

    // 1. getDestinationInfo resolves ONLY_OPEN on lunar date 2026-05-12 & exposes scheduleRules / matchingEventsOnDate
    const kvOnFestival = await tools.getDestinationInfo.execute!(
      { destinationId: "dest-khau-vai", date: "2026-05-12" },
      { toolCallId: "kv1", messages: [], context: {} },
    ) as {
      ok: boolean;
      requestedDay?: { status: string; intervals: string[] };
      matchingEventsOnDate?: { label: string; effect: string; note: string | null }[];
      scheduleRules?: unknown[];
    };
    expect(kvOnFestival.ok).toBe(true);
    expect(kvOnFestival.requestedDay?.status).toBe("OPEN");
    expect(kvOnFestival.requestedDay?.intervals).toEqual(["00:00–24:00"]);
    expect(kvOnFestival.matchingEventsOnDate?.[0]?.label).toBe("Chợ tình Khâu Vai");
    expect(kvOnFestival.scheduleRules).toHaveLength(1);

    const kvOffFestival = await tools.getDestinationInfo.execute!(
      { destinationId: "dest-khau-vai", date: "2026-05-15" },
      { toolCallId: "kv2", messages: [], context: {} },
    ) as { ok: boolean; requestedDay?: { status: string } };
    expect(kvOffFestival.requestedDay?.status).toBe("CLOSED");

    // dayOfWeek-only query on ONLY_OPEN returns UNKNOWN (requires exact calendar date), and invalid date 2026-02-30 is rejected
    const kvWeekdayOnly = await tools.getDestinationInfo.execute!(
      { destinationId: "dest-khau-vai", dayOfWeek: "TUESDAY" },
      { toolCallId: "kv3", messages: [], context: {} },
    ) as { ok: boolean; requestedDay?: { status: string }; weeklyHours?: string[] };
    expect(kvWeekdayOnly.ok).toBe(true);
    expect(kvWeekdayOnly.requestedDay?.status).toBe("UNKNOWN");
    expect(kvWeekdayOnly.weeklyHours?.[0]).toContain("scheduleRules");

    const kvBadDate = await tools.getDestinationInfo.execute!(
      { destinationId: "dest-khau-vai", date: "2026-02-30" },
      { toolCallId: "kv4", messages: [], context: {} },
    ) as { ok: boolean; code?: string };
    expect(kvBadDate.ok).toBe(false);
    expect(kvBadDate.code).toBe("INVALID_DATE");

    // 2. listDestinations exposes bestMonths, inBestSeason, isMountainPass, specialEventsOnTrip
    const listed = await tools.listDestinations.execute!(
      {},
      { toolCallId: "ld1", messages: [], context: {} },
    ) as {
      ok: boolean;
      destinations: {
        id: string;
        bestMonths?: number[];
        inBestSeason?: boolean;
        isMountainPass?: boolean;
        specialEventsOnTrip?: { day: number; date: string; label: string; effect: string }[];
      }[];
    };
    const phoCaoItem = listed.destinations.find(d => d.id === "dest-pho-cao");
    expect(phoCaoItem?.bestMonths).toEqual([10, 11, 12]);
    expect(phoCaoItem?.inBestSeason).toBe(true);
    expect(phoCaoItem?.isMountainPass).toBe(true);
    expect(phoCaoItem?.specialEventsOnTrip).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ day: 2, date: "2026-12-08", label: "Chợ phiên Phố Cáo", effect: "HIGHLIGHT" }),
      ]),
    );

    // 3. proposeItinerary enriches dayScheduleSummary stops with deterministic stopAdvisory
    const proposed = await tools.proposeItinerary.execute!(
      {
        selection: { days: [["dest-nho-que"], ["dest-pho-cao"]] },
      },
      { toolCallId: "p1", messages: [], context: {} },
    ) as {
      ok: boolean;
      dayScheduleSummary?: {
        day: number;
        date: string | null;
        stops: {
          name: string;
          stopAdvisory?: {
            bestWindowReason?: string;
            avoidWindowWarning?: string;
            specialEvent?: { label: string; clockRange: string | null; note: string | null };
            visitNote?: string;
          };
        }[];
      }[];
    };
    expect(proposed.ok).toBe(true);
    const phoCaoStop = proposed.dayScheduleSummary
      ?.flatMap(d => d.stops)
      .find(s => s.name === "Làng Phố Cáo");
    expect(phoCaoStop?.stopAdvisory?.bestWindowReason).toContain("Sương tan bớt");
    expect(phoCaoStop?.stopAdvisory?.specialEvent?.label).toBe("Chợ phiên Phố Cáo");
    expect(phoCaoStop?.stopAdvisory?.visitNote).toContain("nhà trình tường");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("stopAdvisory");
  });
});
