import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatClockHhMm,
  formatClockMinute,
  resolveDay1ArrivalGuard,
} from "./clock-format";
import {
  ItineraryOriginDepartureCard,
  isDestinationOutsideHaGiangCity,
} from "../components/trip-planner/planner-presentation";
import { buildDaySuggestionMarkers } from "../components/trip-timeline/suggestion-markers";
import { dayLunchMinutes } from "../modules/trip-planner/planner-engine";
import { summarizeItinerary } from "../modules/tripsage-chat/tripsage-chat-context";
import { nearbyActivitySuggestions } from "../modules/tripsage-chat/tripsage-activities";
import { scheduleJourneyEvidence, TRAVELER_CLOCK_LATE_DRIVING_CODE } from "../modules/trip-origin/journey-planner";
import { haNoiDefaultOrigin } from "../modules/trip-origin/trip-origin-contract";
import type { TripRequirementInput } from "../modules/trip-requirement/trip-requirement-contract";
import type { PlannerCandidate } from "../modules/trip-planner/planner-candidates";

const openAllDays = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
].map(dayOfWeek => ({
  dayOfWeek: dayOfWeek as PlannerCandidate["openingDays"][number]["dayOfWeek"],
  status: "OPEN" as const,
  intervals: [{ opensAtMinute: 7 * 60, closesAtMinute: 18 * 60 }],
}));

const makeStop = (id: string, name: string, lat: number, lon: number): PlannerCandidate => ({
  id,
  name,
  description: name,
  area: "Quản Bạ",
  category: "thiên nhiên",
  address: "Hà Giang",
  latitude: lat,
  longitude: lon,
  suggestedDurationMinutes: 60,
  minimumDurationMinutes: 45,
  openingDays: openAllDays,
  visibility: "VISIBLE",
  revision: "r1",
  image: null,
  ticketPrice: null,
  isOutdoor: true,
  isMountainPass: false,
  bestMonths: [],
});

describe("Systemic overnight self-drive, clock overflow, and Day-1 arrival guard", () => {
  it("wraps >=24:00 minutes cleanly with (+N ngày) and never outputs invalid 30:04 clocks", () => {
    expect(formatClockMinute(1320)).toBe("22:00");
    expect(formatClockMinute(1440)).toBe("00:00 (+1 ngày)");
    expect(formatClockMinute(1804)).toBe("06:04 (+1 ngày)");
    expect(formatClockHhMm(1804)).toBe("06:04");
    expect(formatClockMinute(null, { fallback: "Chưa đủ dữ liệu" })).toBe("Chưa đủ dữ liệu");
  });

  it("enforces unified Day-1 arrival guard across OWN_VEHICLE and AccessLeg for cross-midnight and >=21:00 arrivals", () => {
    // Cross-midnight OWN_VEHICLE (22:00 -> 06:04 +1d) on empty Day 1 hides BOTH check-in and 19:00 dinner
    const ownOvernight = resolveDay1ArrivalGuard({
      dayIndex: 1,
      stopsCount: 0,
      hasAccessLeg: false,
      ownVehicleArrivalMinute: 1804,
    });
    expect(ownOvernight.isCrossMidnightTravelOnly).toBe(true);
    expect(ownOvernight.hideCheckin).toBe(true);
    expect(ownOvernight.hideDinner).toBe(true);
    expect(ownOvernight.emptyMessage).toContain("xuyên đêm");

    // Cross-midnight COACH on empty Day 1 hides BOTH check-in and 19:00 dinner
    const coachOvernight = resolveDay1ArrivalGuard({
      dayIndex: 1,
      stopsCount: 0,
      hasAccessLeg: true,
      accessLegEndsNextDay: true,
    });
    expect(coachOvernight.hideCheckin).toBe(true);
    expect(coachOvernight.hideDinner).toBe(true);

    // Late-evening arrival (21:45) hides 19:00 dinner while KEEPING hotel check-in
    const lateEvening = resolveDay1ArrivalGuard({
      dayIndex: 1,
      stopsCount: 0,
      hasAccessLeg: false,
      ownVehicleArrivalMinute: 21 * 60 + 45,
    });
    expect(lateEvening.isLateEveningArrival).toBe(true);
    expect(lateEvening.hideCheckin).toBe(false);
    expect(lateEvening.hideDinner).toBe(true);

    // Prior-evening departure (arrives morning Day 1) does NOT suppress Day 1 evening
    const priorEvening = resolveDay1ArrivalGuard({
      dayIndex: 1,
      stopsCount: 0,
      outboundDepartPriorEvening: true,
      ownVehicleArrivalMinute: 1804,
    });
    expect(priorEvening.hideCheckin).toBe(false);
    expect(priorEvening.hideDinner).toBe(false);
  });

  it("renders honest prior-evening date (04/12 -> 05/12), valid 06:04 clock, and prominent overnight safety banner", () => {
    const html = renderToStaticMarkup(
      createElement(ItineraryOriginDepartureCard, {
        originLabel: "Hà Nội",
        destinationLabel: "Dốc Bắc Sum",
        startMinute: 22 * 60,
        outboundLeg: {
          route: { status: "VERIFIED", reason: null, provider: "STADIA_MAPS", distanceMeters: 282_400, durationSeconds: 424 * 60 },
          restMinutes: 60,
        },
        showArrivalPrep: true,
        hasAccessLeg: false,
        departDate: "2026-12-05",
        departPriorEvening: true,
      }),
    );

    expect(html).toContain("Xuất phát: 22:00 (tối hôm trước, 04/12)");
    expect(html).toContain("~06:04 (sáng Ngày 1, 05/12)");
    expect(html).not.toContain("30:04");
    expect(html).toContain('data-testid="overnight-self-drive-warning"');
    expect(html).toContain("Cảnh báo an toàn lái xe xuyên đêm");
  });

  it("schedules Day 1 sightseeing normally after a prior-evening 22:00 OWN_VEHICLE arrival while keeping ADR-65 safety warning", () => {
    const s1 = makeStop("s1", "Dốc Bắc Sum", 23.02, 104.99);
    const s2 = makeStop("s2", "Cổng trời Quản Bạ", 23.07, 104.99);
    const s3 = makeStop("s3", "Đèo Mã Pì Lèng", 23.24, 105.40);
    const requirement: TripRequirementInput = {
      startDate: "2026-12-05",
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      companions: null,
      mobilityConstraints: { flags: [], note: null },
      interests: [],
      journey: {
        origin: haNoiDefaultOrigin(),
        wayToHaGiang: "OWN_VEHICLE",
        departureMinute: 22 * 60,
        returnDepartureMinute: null,
        travelerClocks: ["DEPARTURE"],
        outboundDepartPriorEvening: true,
      },
    };
    const outbound = { status: "VERIFIED" as const, reason: null, provider: "STADIA_MAPS" as const, distanceMeters: 282_400, durationSeconds: 424 * 60 };
    const returning = { status: "VERIFIED" as const, reason: null, provider: "STADIA_MAPS" as const, distanceMeters: 310_000, durationSeconds: 450 * 60 };
    const transfer = new Map([
      ["s2", { fromDestinationId: "s1", toDestinationId: "s2", status: "VERIFIED" as const, reason: null, provider: "STADIA_MAPS" as const, distanceMeters: 15_000, durationSeconds: 25 * 60 }],
      ["s3", { fromDestinationId: "s2", toDestinationId: "s3", status: "VERIFIED" as const, reason: null, provider: "STADIA_MAPS" as const, distanceMeters: 90_000, durationSeconds: 150 * 60 }],
    ]);

    const res = scheduleJourneyEvidence(requirement, [[s1, s2], [s3]], transfer, outbound, returning);
    expect(res.days[0]!.stops).toHaveLength(2);
    expect(res.days[0]!.stops[0]!.arrivalMinute).toBeGreaterThanOrEqual(8 * 60);
    expect(res.days[0]!.stops[0]!.arrivalMinute).toBeLessThan(12 * 60);
    expect(res.check.status).toBe("PASS");
    expect(res.warnings.some(w => w.code === TRAVELER_CLOCK_LATE_DRIVING_CODE && w.message.includes("tối hôm trước"))).toBe(true);
  });

  it("Bug #1: direct self-drive to far stop (Thác Du Già) shows honest destination arrival instead of TP Hà Giang prep / rental text", () => {
    expect(isDestinationOutsideHaGiangCity({ latitude: 22.9056, longitude: 105.2159, area: "Du Già" })).toBe(true);
    expect(isDestinationOutsideHaGiangCity({ latitude: 22.831, longitude: 104.989, area: "TP Hà Giang" })).toBe(false);

    const html = renderToStaticMarkup(
      createElement(ItineraryOriginDepartureCard, {
        originLabel: "Hà Nội",
        destinationLabel: "Thác Du Già",
        startMinute: 6 * 60,
        outboundLeg: {
          route: { status: "VERIFIED", reason: null, provider: "STADIA_MAPS", distanceMeters: 354_000, durationSeconds: 531 * 60 },
          restMinutes: 75,
        },
        showArrivalPrep: true,
        hasAccessLeg: false,
        destinationOutsideHaGiangCity: true,
      }),
    );
    expect(html).toContain("Dự kiến tới Thác Du Già: ~16:06");
    expect(html).not.toContain("cửa ngõ Hà Giang");
    expect(html).not.toContain("nhận và kiểm tra xe");
  });

  it("Bug #4: check-in marker NEVER jumps backwards before a trailing lunch break on the last stop", () => {
    const markers = buildDaySuggestionMarkers({
      dayIndex: 2,
      orderedStops: [
        {
          id: "s3",
          destinationId: "dest-lung-cu",
          order: 3,
          name: "Cột cờ Lũng Cú",
          startMinute: 14 * 60 + 30,
          durationMinutes: 90,
          lunchAfter: {
            fromMinute: 16 * 60,
            toMinute: 17 * 60 + 30,
            durationMinutes: 90,
            note: "Nghỉ trưa muộn theo yêu cầu",
          },
        },
      ],
      eveningPlan: {
        nightIndex: 2,
        overnightArea: "Lũng Cú",
        eveningPlaces: [],
      },
      estimatedCheckinTravelMinutes: 5,
    });
    const checkin = markers.find(m => m.kind === "CHECKIN");
    expect(checkin?.minute).toBe(17 * 60 + 35);
    expect(checkin?.timeText).toBe("~17:35");
  });

  it("Bug #5: per-day lunchMinutes in dayWindows applies ONLY to Day 2 without altering Day 1 or Day 3", () => {
    const req: TripRequirementInput = {
      startDate: "2026-12-05",
      durationDays: 3,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      companions: null,
      mobilityConstraints: { flags: [], note: null },
      interests: [],
      dayRhythm: {
        lunchMinutes: 60,
        dayEndMinute: 1080,
        days: [{ day: 2, lunchMinutes: 90, lunchAfterDestinationId: "dest-lung-cu" }],
      },
    };
    expect(dayLunchMinutes(req, 0)).toBe(60);
    expect(dayLunchMinutes(req, 1)).toBe(90);
    expect(dayLunchMinutes(req, 2)).toBe(60);
  });

  it("Bug #7a & #7b: summarizeItinerary keeps per-day km/drive/rest metrics and nearbyActivitySuggestions dedups abbreviated self-matches", async () => {
    const summary = summarizeItinerary({
      proposalId: "p1",
      phase: "PRELIMINARY_PROPOSAL",
      status: "PROPOSAL_READY",
      requirement: {
        startDate: "2026-12-05",
        durationDays: 1,
        transport: "MOTORCYCLE",
        companions: null,
        interests: [],
        pace: "MODERATE",
        mobilityConstraints: { flags: [], note: null },
      },
      timezone: "Asia/Ho_Chi_Minh",
      days: [
        {
          day: 1,
          date: "2026-12-05",
          distanceMeters: 290_500,
          travelSeconds: 436 * 60,
          stops: [],
        },
      ],
      journeyPlan: {
        policy: "roadside-rest-v1",
        legs: [
          {
            kind: "OUTBOUND",
            day: 1,
            from: { kind: "ORIGIN" },
            to: { kind: "ATTRACTION", destinationId: "s1" },
            startMinute: 360,
            endMinute: 856,
            restMinutes: 60,
            route: { status: "VERIFIED", reason: null, provider: "STADIA_MAPS", distanceMeters: 290_500, durationSeconds: 436 * 60 },
          },
        ],
        totals: { distanceMeters: 290_500, drivingSeconds: 436 * 60, restMinutes: 60 },
      },
      checks: [],
      warnings: [],
      reasonCodes: [],
      eligibleForFinalConfirmation: true,
    });
    expect(summary.days[0]).toMatchObject({ distanceKm: 290.5, drivingMinutes: 436, restMinutes: 60 });

    const nearby = await nearbyActivitySuggestions({
      places: async () => ({
        status: "RESULTS",
        places: [
          { placeId: "p-self", name: "Di tích Căng Bắc Mê", address: "Bắc Mê", latitude: 22.7536, longitude: 105.2877, source: "CRAWLED" },
          { placeId: "p-other", name: "Sông Gâm Bắc Mê", address: "Bắc Mê", latitude: 22.755, longitude: 105.29, source: "CRAWLED" },
        ],
      }),
      anchors: [{ slotId: "d1-visit-1", kind: "ACTIVITY", latitude: 22.7536, longitude: 105.2877 }],
      stopNames: ["Di tích lịch sử Căng Bắc Mê"],
    });
    expect(nearby.map(s => s.title)).toEqual(["Sông Gâm Bắc Mê"]);
  });
});
