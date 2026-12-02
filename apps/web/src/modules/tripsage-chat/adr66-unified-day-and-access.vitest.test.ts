import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import {
  haGiangCityHubOrigin,
  haNoiDefaultOrigin,
  type OriginSelection,
} from "../trip-origin/trip-origin-contract";
import { selectReturnCoachDeparture } from "../trip-origin/system-scheduled-contract";
import {
  buildCoachReturnAndAccessLeg,
  routeCoachRoadFromOrigin,
} from "../trip-origin/system-scheduled-journey";
import type { RouteProvider } from "../trip-planner/planner-routes";
import { computeCostDateSpan } from "./tripsage-cost";
import { findEligibleDepartureAirport } from "./vietnam-airports";
import {
  checkDepartureAirportAvailability,
  clearAirportAvailabilityCache,
} from "./airport-availability";
import type { FlightLookup } from "./tripsage-serpapi-flights";
import { createTripsageExtraTools } from "./tripsage-extra-tools";
import { sanitizeStoredParts } from "./assistant-conversation-contract";
import { createTripsageChatTools } from "./tripsage-chat-tools";
import { buildAccessLegBookingLinks, vexereBusUrl } from "../../components/tripsage-chat/booking-links";
import { TripsageAccessLegCard } from "../../components/tripsage-chat/tripsage-access-leg-card";
import { DayTimeline } from "../../components/trip-timeline/day-timeline";
import { buildDaySuggestionMarkers } from "../../components/trip-timeline/suggestion-markers";
import { fixtureRoutes, planningCandidate } from "../../test/planning-fixtures";
import type { PlannerResult } from "../trip-planner/planner-contract";

const THAI_BINH: OriginSelection = {
  label: "Thái Bình",
  latitude: 20.4463,
  longitude: 106.3366,
  source: "NOMINATIM",
  confirmed: true,
};

const HCMC: OriginSelection = {
  label: "TP Hồ Chí Minh",
  latitude: 10.8231,
  longitude: 106.6297,
  source: "MANUAL",
  confirmed: true,
};

const CA_MAU: OriginSelection = {
  label: "Cà Mau",
  latitude: 9.1768,
  longitude: 105.1524,
  source: "NOMINATIM",
  confirmed: true,
};

describe("ADR-66: unified Day 1..N, flexible late return, province routing, airport check & links", () => {
  beforeEach(() => {
    clearAirportAvailabilityCache();
  });

  it("selectReturnCoachDeparture keeps late returns inside Day N with advisory instead of forcing nextMorning", () => {
    // Fits standard evening window (20:52 + 60m = 21:52 -> 22:00)
    const normal = selectReturnCoachDeparture(20 * 60 + 52);
    expect(normal).toMatchObject({
      departMinute: 22 * 60,
      nextMorning: false,
      departNextDay: false,
      spillsPastMidnight: false,
      label: "Tối 22:00",
      lateReturnAdvisory: null,
    });

    // Late evening 22:30 (21:15 + 60m = 22:15 -> 22:30)
    const lateEvening = selectReturnCoachDeparture(21 * 60 + 15);
    expect(lateEvening.departMinute).toBe(22 * 60 + 30);
    expect(lateEvening.nextMorning).toBe(false);
    expect(lateEvening.lateReturnAdvisory).toContain("22:30");

    // Past midnight within 02:00 (23:20 + 60m = 24:20 -> 00:30 rạng sáng hôm sau)
    const pastMidnight = selectReturnCoachDeparture(23 * 60 + 20);
    expect(pastMidnight).toMatchObject({
      departMinute: 30,
      nextMorning: false,
      departNextDay: true,
      spillsPastMidnight: true,
      spillsPast2Am: false,
      label: "Rạng sáng hôm sau (00:30)",
    });
    expect(pastMidnight.lateReturnAdvisory).toContain("00:30");

    // Past 02:00 (25:20 + 60m = 26:20 -> 02:30 rạng sáng hôm sau) — STILL schedules with advisory asking to return earlier
    const past2Am = selectReturnCoachDeparture(25 * 60 + 20);
    expect(past2Am).toMatchObject({
      departMinute: 150,
      nextMorning: false,
      departNextDay: true,
      spillsPastMidnight: true,
      spillsPast2Am: true,
      label: "Rạng sáng hôm sau (02:30)",
    });
    expect(past2Am.lateReturnAdvisory).toContain("về sớm hơn");
  });

  it("routes province road distance (km) and realistic coach duration from Thái Bình → TP Hà Giang", async () => {
    const provider: RouteProvider = {
      route: vi.fn(),
      coordinateRoute: vi.fn(async () => ({
        status: "VERIFIED" as const,
        reason: null,
        distanceMeters: 372_400,
        durationSeconds: 410 * 60, // 6h50 car
        provider: "STADIA_MAPS" as const,
      })),
    };

    const routed = await routeCoachRoadFromOrigin({ origin: THAI_BINH, provider });
    expect(routed.distanceKm).toBe(372);
    // 410 * 1.15 = 471.5 -> rounded to 15-min step = 465 or 480 min (~7h45–8h)
    expect(routed.durationMinutes).toBeGreaterThanOrEqual(465);
    expect(routed.durationMinutes).toBeLessThanOrEqual(480);

    const { coach, accessLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: THAI_BINH,
      startDate: "2026-12-05",
      sightseeingDays: 4,
      arrivalAtHubMinute: 20 * 60 + 30,
      travelers: 2,
      roadDistanceKm: routed.distanceKm,
      roadDurationMinutes: routed.durationMinutes,
    });
    expect(coach.outbound.distanceKm).toBe(372);
    expect(accessLeg.outbound[0]?.distanceKm).toBe(372);
    // Crawled Zero-API TRANSIT catalog includes Thái Bình ⇄ TP Hà Giang coach fares -> ESTIMATE (never invented).
    expect(accessLeg.outbound[0]?.priceSource).toBe("ESTIMATE");
    expect(accessLeg.outbound[0]?.priceVndPerPerson).toBeGreaterThan(0);
  });

  it("computeCostDateSpan charges exactly 4 meal days and 3 lodging nights for a 4-day sleeper-coach round trip", () => {
    const { accessLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: haNoiDefaultOrigin(),
      startDate: "2026-12-05",
      sightseeingDays: 4,
      arrivalAtHubMinute: 20 * 60 + 52,
      travelers: 2,
    });

    // Even if legacy tripStartDate was 1 day before Day 1 (04/12), overnight sleeper bus never adds a meal day or hotel night.
    const span = computeCostDateSpan({
      startDate: "2026-12-05",
      durationDays: 4,
      tripStartDate: "2026-12-04",
      tripEndDate: "2026-12-08",
      accessLeg,
    });
    expect(span.wholeTripDays).toBe(4);
    expect(span.mealDays).toBe(4);
    expect(span.lodgingNights).toBe(3);
    expect(span.rentalDays).toBe(4);
  });

  it("two-layer airport check verifies geographic radius and caches SerpApi flight results / NO_RESULTS", async () => {
    expect(findEligibleDepartureAirport(haNoiDefaultOrigin()).eligible).toBe(false);
    expect(findEligibleDepartureAirport(HCMC)).toMatchObject({ eligible: true, airport: { code: "SGN" } });

    const flightLookup = vi.fn<FlightLookup>(async (query) => {
      if (query.origin === "CAH") return { status: "NO_RESULTS" };
      return {
        status: "RESULTS",
        roundTrip: true,
        offers: [
          {
            price: { total: "3200000", currency: "VND" },
            totalDurationMinutes: 130,
            itineraries: [
              {
                connections: 0,
                segments: [
                  {
                    from: "SGN",
                    to: "HAN",
                    departAt: "2026-12-05T15:00:00",
                    arriveAt: "2026-12-05T17:10:00",
                    airline: "Vietnam Airlines",
                    flight: "VN216",
                  },
                ],
              },
            ],
          },
        ],
      };
    });

    // Cà Mau has CAH nearby, but SerpApi returns NO_RESULTS -> canFly: false!
    const caMauRes1 = await checkDepartureAirportAvailability({
      origin: CA_MAU,
      departureDate: "2026-12-05",
      returnDate: "2026-12-08",
      flightLookup,
      now: () => new Date("2026-12-01T10:00:00Z"),
    });
    expect(caMauRes1).toMatchObject({ canFly: false, status: "NO_RESULTS", airport: { code: "CAH" } });
    // Second call hits cache -> no extra SerpApi call
    await checkDepartureAirportAvailability({
      origin: CA_MAU,
      departureDate: "2026-12-05",
      returnDate: "2026-12-08",
      flightLookup,
      now: () => new Date("2026-12-01T10:05:00Z"),
    });
    expect(flightLookup).toHaveBeenCalledTimes(1);

    // TP.HCM has SGN + SerpApi RESULTS -> canFly: true with cached price & duration
    const hcmcRes = await checkDepartureAirportAvailability({
      origin: HCMC,
      departureDate: "2026-12-05",
      returnDate: "2026-12-08",
      flightLookup,
      now: () => new Date("2026-12-01T10:00:00Z"),
    });
    expect(hcmcRes).toMatchObject({
      canFly: true,
      status: "AVAILABLE",
      airport: { code: "SGN" },
      cheapestRoundTripVnd: 3_200_000,
      flightDurationMinutes: 130,
    });
    expect(flightLookup).toHaveBeenCalledTimes(2);
  });

  it("searchFlights resolves departure airport from homeCity even after northern hub is confirmed", async () => {
    const mockLookup = vi.fn<FlightLookup>(async (query) => ({
      status: "RESULTS",
      roundTrip: true,
      offers: [
        {
          price: { total: "2900000", currency: "VND" },
          totalDurationMinutes: 125,
          itineraries: [
            {
              connections: 0,
              segments: [
                {
                  from: query.origin,
                  to: query.destination,
                  departAt: `${query.departureDate}T14:00:00`,
                  arriveAt: `${query.departureDate}T16:05:00`,
                  airline: "Vietjet Air",
                  flight: "VJ144",
                },
              ],
            },
          ],
        },
      ],
    }));

    const emitted: unknown[] = [];
    const tools = createTripsageExtraTools({
      features: new Set(["flights"]),
      flights: () => mockLookup,
      confirmedOrigin: () => haGiangCityHubOrigin(),
      homeCity: () => "TP Hồ Chí Minh",
      emitFlights: data => emitted.push(data),
      now: () => new Date("2026-12-01T08:00:00Z"),
    });

    const res = await tools.searchFlights!.execute!(
      { departureDate: "2026-12-10", returnDate: "2026-12-14", adults: 2, originAirport: null, nonStop: null },
      { toolCallId: "t1", messages: [], context: {} },
    );
    expect(res).toMatchObject({ ok: true, originAirport: "SGN", destinationAirport: "HAN", count: 1 });
    expect(emitted).toHaveLength(1);
  });

  it("sanitizeStoredParts persists data-flights and data-hotels across reloads", () => {
    const stored = sanitizeStoredParts([
      {
        type: "data-flights",
        id: "flights-1",
        data: {
          roundTrip: true,
          originAirport: "SGN",
          departureDate: "2026-12-10",
          returnDate: "2026-12-14",
          adults: 2,
          lookupDate: "2026-12-01",
          offers: [
            {
              price: { total: "5800000", currency: "VND" },
              totalDurationMinutes: 130,
              itineraries: [
                {
                  connections: 0,
                  segments: [
                    {
                      from: "SGN",
                      to: "HAN",
                      departAt: "2026-12-10T14:00:00",
                      arriveAt: "2026-12-10T16:10:00",
                      airline: "Vietnam Airlines",
                      flight: "VN216",
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        type: "data-hotels",
        id: "hotels-1",
        data: {
          near: "Đồng Văn",
          nights: 1,
          hotels: [
            {
              name: "Homestay Phố Cổ",
              distanceKm: 0.4,
              price: { total: "450000", perNight: "450000", currency: "VND" },
              checkInDate: "2026-12-10",
              checkOutDate: "2026-12-11",
            },
          ],
        },
      },
    ]);
    expect(stored.map(p => p.type)).toEqual(["data-flights", "data-hotels"]);
  });

  it("recordTripInfo ignores strict zero-filled 0 clocks and clears clocks on resetClocks: true", async () => {
    const emittedInfos: Record<string, unknown>[] = [];
    const tools = createTripsageChatTools({
      planning: {
        candidates: async () => [],
        routes: { route: vi.fn() },
        now: () => new Date("2026-12-01T08:00:00Z"),
      },
      tripInfo: {
        durationDays: 4,
        startDate: "2026-12-05",
        departureMinute: 450,
        returnDepartureMinute: 420,
      },
      latestUserText: "Xe về tối ngày 4, hệ thống tự xếp giờ",
      emitItinerary: vi.fn(),
      emitTripInfo: info => emittedInfos.push({ ...info }),
    });

    // Simulate OpenAI .strict() sending resetClocks: true together with zero-filled 0 clocks
    const res = await tools.recordTripInfo.execute!(
      {
        durationDays: 4,
        departureMinute: 0,
        returnDepartureMinute: 0,
        resetClocks: true,
        firstDayStartMinute: null,
        transport: null,
        startDate: null,
        tripStartDate: null,
        tripEndDate: null,
        interests: null,
        pace: null,
        travelers: null,
        lunchMinutes: null,
        dayEndMinute: null,
        wayToHaGiang: null,
        dayWindows: null,
        mustIncludeDestinationIds: null,
        homeCity: null,
        mealSuggestionsDeclined: null,
        lodgingKind: null,
        flightDeclined: null,
        overnightAreas: null,
      },
      { toolCallId: "t2", messages: [], context: {} },
    );
    expect(res).toMatchObject({ ok: true });
    const latest = emittedInfos.at(-1)!;
    expect(latest.departureMinute).toBeUndefined();
    expect(latest.returnDepartureMinute).toBeUndefined();
  });

  it("buildAccessLegBookingLinks & TripsageAccessLegCard render compact links, km, and late-return advisory", () => {
    const { accessLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: HCMC,
      startDate: "2026-12-05",
      sightseeingDays: 4,
      arrivalAtHubMinute: 23 * 60 + 20, // spills past midnight -> 00:30 advisory
      travelers: 2,
      wayToHaGiang: "FLIGHT_COACH",
      haNoiToHgRoad: { distanceKm: 295, durationMinutes: 450 },
    });

    const links = buildAccessLegBookingLinks({
      segments: accessLeg.outbound,
      homeCity: HCMC.label,
      departDate: "2026-12-05",
      returnDate: "2026-12-08",
      travelers: 2,
    });
    expect(links.map(l => l.label)).toEqual(["Google Flights", "Skyscanner", "Traveloka", "Vexere"]);
    expect(links[0]!.href).toContain("SGN");
    expect(links[0]!.href).toContain("HAN");

    const html = renderToStaticMarkup(
      createElement(TripsageAccessLegCard, {
        leg: accessLeg,
        only: "return",
        departDate: "2026-12-05",
        returnDate: "2026-12-08",
      }),
    );
    expect(html).toContain("Chặng về ·");
    expect(html).not.toContain("Sau ngày cuối");
    expect(html).toContain("295 km");
    expect(html).toContain("00:30");
    expect(html).toContain("Google Flights");
    expect(html).toContain("Vexere");
    expect(html).toContain("Liên kết tham khảo ngoài · không bán vé");
  });

  it("shows explicit prior-evening date text without adding a day and prefills Vexere / flight search URLs", () => {
    expect(vexereBusUrl("Hà Nội (bến xe Mỹ Đình)", "TP Hà Giang (bến xe phía Nam)", "2026-12-04")).toBe(
      "https://vexere.com/vi-VN/ve-xe-khach-tu-ha-noi-di-ha-giang-124t1221.html?date=04-12-2026&lt=1",
    );
    expect(vexereBusUrl("TP Hà Giang (bến xe phía Nam)", "Hà Nội (bến xe Mỹ Đình)", "2026-12-10")).toBe(
      "https://vexere.com/vi-VN/ve-xe-khach-tu-ha-giang-di-ha-noi-122t1241.html?date=10-12-2026&lt=1",
    );
    expect(vexereBusUrl("Thái Bình", "TP Hà Giang", "2026-12-04")).toBe(
      "https://vexere.com/vi-VN/ve-xe-khach-tu-thai-binh-di-ha-giang-154t1221.html?date=04-12-2026&lt=1",
    );

    const { accessLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: haNoiDefaultOrigin(),
      startDate: "2026-12-05",
      sightseeingDays: 4,
      arrivalAtHubMinute: 17 * 60 + 30,
      travelers: 2,
      wayToHaGiang: "COACH",
      roadDistanceKm: 287,
      roadDurationMinutes: 450,
    });

    const outboundHtml = renderToStaticMarkup(
      createElement(TripsageAccessLegCard, {
        leg: accessLeg,
        only: "outbound",
        departDate: "2026-12-05",
        returnDate: "2026-12-08",
        day1IsTravelOnly: false,
      }),
    );
    expect(outboundHtml).toContain("Di chuyển tối hôm trước (04/12)");
    expect(outboundHtml).toContain("sáng Ngày 1 (05/12)");
    expect(outboundHtml).toContain("không thêm ngày vào lịch");
    expect(outboundHtml).toContain("ve-xe-khach-tu-ha-noi-di-ha-giang-124t1221.html?date=04-12-2026&amp;lt=1");

    // Multi-modal return card keeps round-trip flight links oriented SGN -> HAN (never backwards HAN -> SGN)
    const { accessLeg: flightLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: HCMC,
      startDate: "2026-12-05",
      sightseeingDays: 6,
      arrivalAtHubMinute: 16 * 60,
      travelers: 2,
      wayToHaGiang: "FLIGHT_COACH",
    });
    const returnLinks = buildAccessLegBookingLinks({
      segments: flightLeg.return,
      homeCity: HCMC.label,
      departDate: "2026-12-05",
      returnDate: "2026-12-10",
      direction: "return",
      travelers: 2,
    });
    expect(returnLinks.find(l => l.label === "Google Flights")?.href).toContain("Flights%20from%20SGN%20to%20HAN%20on%202026-12-05%20through%202026-12-10");
    expect(returnLinks.find(l => l.label === "Vexere")?.href).toContain("ve-xe-khach-tu-ha-giang-di-ha-noi-122t1241.html?date=10-12-2026&lt=1");
  });

  it("renders 'Chưa xếp giờ' explanation instead of '--:--' on unscheduled stops and hides misleading check-in clock", () => {
    const stops = [
      { id: "s1", destinationId: "d1", order: 1, name: "Phố cổ Đồng Văn", startMinute: 900, durationMinutes: 85 },
      { id: "s2", destinationId: "d2", order: 2, name: "Cột cờ Lũng Cú", startMinute: null, durationMinutes: 120 },
    ];
    const markers = buildDaySuggestionMarkers({
      dayIndex: 2,
      orderedStops: stops,
      eveningPlan: { nightIndex: 2, overnightArea: "Lũng Cú", eveningPlaces: [] },
      overnightStayArea: "Lũng Cú",
      estimatedCheckinTravelMinutes: 0,
    });
    const checkin = markers.find(m => m.kind === "CHECKIN");
    expect(checkin?.minute).toBeNull();
    expect(checkin?.timeText).toBeNull();

    const html = renderToStaticMarkup(
      createElement(DayTimeline, {
        day: {
          dayIndex: 2,
          localDate: "2026-12-06",
          stops,
          eveningPlan: { nightIndex: 2, overnightArea: "Lũng Cú", eveningPlaces: [] },
          overnightStayArea: "Lũng Cú",
          estimatedCheckinTravelMinutes: 0,
        },
      }),
    );
    expect(html).toContain("Chưa xếp giờ");
    expect(html).toContain("Chưa xếp được giờ — điểm này vượt khung giờ ngày hoặc giờ đóng cửa");
    expect(html).not.toContain("--:--");
    expect(html).not.toContain("~16:25");
  });

  it("distinguishes TIME_UNKNOWN (missing routing data) from UNSCHEDULED (overtime/closed) on DayTimeline", () => {
    const html = renderToStaticMarkup(
      createElement(DayTimeline, {
        day: {
          dayIndex: 2,
          localDate: "2026-12-06",
          stops: [
            { id: "s1", destinationId: "d1", order: 1, name: "Thôn Tha", startMinute: 480, durationMinutes: 120, scheduleState: "PLANNED" },
            { id: "s2", destinationId: "d2", order: 2, name: "Hạ Thành", startMinute: null, durationMinutes: 120, scheduleState: "TIME_UNKNOWN" },
          ],
        },
      }),
    );
    expect(html).toContain("Chưa rõ giờ");
    expect(html).toContain("Chưa xác định được giờ — thiếu dữ liệu định tuyến cho chặng di chuyển trước đó");
    expect(html).not.toContain("vượt khung giờ ngày hoặc giờ đóng cửa");
  });

  it("preserves empty Day 1 & Day 6 transit days in proposeItinerary and emits late-flight prior-evening advice in searchFlights", async () => {
    const mockLookup: FlightLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      roundTrip: true,
      offers: [
        {
          price: { total: "6790804", currency: "VND" },
          totalDurationMinutes: 130,
          itineraries: [
            {
              connections: 0,
              segments: [
                {
                  from: "SGN",
                  to: "HAN",
                  departAt: "2026-12-05T19:15:00",
                  arriveAt: "2026-12-05T21:25:00",
                  airline: "Vietjet",
                  flight: "VJ168",
                },
              ],
            },
          ],
        },
      ],
    }));

    const extraTools = createTripsageExtraTools({
      features: new Set(["flights"]),
      flights: () => mockLookup,
      confirmedOrigin: () => haGiangCityHubOrigin(),
      homeCity: () => "TP Hồ Chí Minh",
      now: () => new Date("2026-12-01T08:00:00Z"),
    });
    const flightRes = (await extraTools.searchFlights!.execute!(
      { departureDate: "2026-12-05", returnDate: "2026-12-10", adults: 2, originAirport: null, nonStop: null },
      { toolCallId: "t-late-flight", messages: [], context: {} },
    )) as { ok: boolean; allOffersLateEvening?: boolean; note?: string };
    expect(flightRes.ok).toBe(true);
    expect(flightRes.allOffersLateEvening).toBe(true);
    expect(flightRes.note).toContain("04/12");
    expect(flightRes.note).toContain("KHÔNG nói 19:15 là chuyến sớm nhất");

    const cands = [
      planningCandidate("c1", 60),
      planningCandidate("c2", 60),
      planningCandidate("c3", 60),
      planningCandidate("c4", 60),
    ];
    const emittedPlans: PlannerResult[] = [];
    const fullRoutes: RouteProvider = {
      ...fixtureRoutes,
      coordinateRoute: async () => ({
        status: "VERIFIED",
        reason: null,
        durationSeconds: 1800,
        distanceMeters: 20_000,
        provider: "STADIA_MAPS",
      }),
    };
    const chatTools = createTripsageChatTools({
      planning: {
        candidates: async () => cands,
        routes: fullRoutes,
        now: () => new Date("2026-12-01T08:00:00Z"),
      },
      journey: {
        origin: haGiangCityHubOrigin(),
        wayToHaGiang: "FLIGHT_COACH",
        departureMinute: null,
        returnDepartureMinute: null,
      },
      tripInfo: {
        homeCity: "TP Hồ Chí Minh",
        transport: "MOTORCYCLE",
        startDate: "2026-12-05",
        durationDays: 4,
        tripStartDate: "2026-12-05",
        tripEndDate: "2026-12-08",
        wayToHaGiang: "FLIGHT_COACH",
      },
      emitItinerary: plan => emittedPlans.push(plan),
    });

    // Expanding durationDays 4 -> 6 without explicit conflicting tripEndDate must auto-sync stale bounds (no DATES_OUTSIDE_WHOLE_TRIP)
    const recRes = await chatTools.recordTripInfo.execute!(
      {
        durationDays: 6,
        homeCity: "TP Hồ Chí Minh",
        transport: "MOTORCYCLE",
        wayToHaGiang: "FLIGHT_COACH",
        startDate: null,
        tripStartDate: null,
        tripEndDate: null,
        interests: null,
        pace: null,
        travelers: null,
        lunchMinutes: null,
        dayEndMinute: null,
        firstDayStartMinute: null,
        departureMinute: null,
        returnDepartureMinute: null,
        resetClocks: null,
        dayWindows: null,
        mustIncludeDestinationIds: null,
        mealSuggestionsDeclined: null,
        lodgingKind: null,
        flightDeclined: null,
        overnightAreas: null,
      },
      { toolCallId: "t-expand", messages: [], context: {} },
    );
    expect(recRes).toMatchObject({ ok: true });

    // Proposing 6 days with empty Day 1 & Day 6 (transit days) keeps Day 1 & Day 6 empty and passes all 5 checks
    const propRes = (await chatTools.proposeItinerary.execute!(
      { selection: { days: [[], ["c1"], ["c2"], ["c3"], ["c4"], []] } },
      { toolCallId: "t-transit-days", messages: [], context: {} },
    )) as { ok: boolean; status?: string };
    expect(propRes.ok).toBe(true);
    const plan = emittedPlans.at(-1)!;
    expect(plan.days).toHaveLength(6);
    expect(plan.days[0]!.stops).toHaveLength(0);
    expect(plan.days[0]!.journeyDayKind).toBe("OUTBOUND_ONLY");
    expect(plan.days[5]!.stops).toHaveLength(0);
    expect(plan.days[5]!.journeyDayKind).toBe("RETURN_ONLY");
    expect(plan.days.slice(1, 5).every(d => d.stops.length > 0)).toBe(true);
    expect(plan.checks.every(c => c.status === "PASS")).toBe(true);
  });
});
