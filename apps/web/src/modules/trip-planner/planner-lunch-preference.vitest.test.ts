import { describe, expect, it } from "vitest";
import { tripRequirementInputSchema, type TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { schedulePlannerDays } from "./planner-engine";
import { solveSingleDayDp } from "./hybrid-optimizer/single-day-dp";
import { buildDayTimeline } from "../tripsage-chat/tripsage-timeline";
import { toTripProposal } from "./planner-save-adapter";
import { validatePlannerDays } from "./planner-validator";
import { optimizeScheduleForWeather } from "./planner-weather-preference";
import type { PlannerCandidate } from "./planner-candidates";
import type { PlannerResult, TravelLeg } from "./planner-contract";

const openRange = (opensAtMinute: number, closesAtMinute: number) =>
  ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
    dayOfWeek,
    status: "OPEN",
    intervals: [{ opensAtMinute, closesAtMinute }],
  }));

const docThamMa: PlannerCandidate = {
  id: "hg-seed-doc-tham-ma",
  name: "Dốc Thẩm Mã",
  description: "Dốc đèo nổi tiếng, dừng chụp ảnh.",
  area: "Đồng Văn",
  category: "thiên nhiên, khám phá",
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
  description: "Cực Bắc Tổ quốc trên đỉnh núi Rồng.",
  area: "Đồng Văn",
  category: "văn hóa - lịch sử, thiên nhiên",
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

const leg = (
  fromDestinationId: string,
  toDestinationId: string,
  distanceMeters: number,
  durationSeconds: number,
): TravelLeg => ({
  fromDestinationId,
  toDestinationId,
  status: "VERIFIED",
  reason: null,
  distanceMeters,
  durationSeconds,
  provider: "STADIA_MAPS",
});

describe("Ticket 01: per-day lunch preference across schema, scheduler, DP, timeline, and save", () => {
  const routes = new Map<string, TravelLeg>([
    // 112m drive -> +20m scenic + 15m rest from 07:30 (450) = 597 -> 600 (10:00) arrival at Dốc Thẩm Mã
    [docThamMa.id, leg("quan-ba", docThamMa.id, 62_200, 112 * 60)],
    [phoCoDongVan.id, leg(docThamMa.id, phoCoDongVan.id, 34_800, 63 * 60)],
    [cotCoLungCu.id, leg(phoCoDongVan.id, cotCoLungCu.id, 25_900, 53 * 60)],
  ]);

  const baseReq = (
    lunchDayOverride: Record<string, unknown>,
  ): TripRequirementInput =>
    tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: [],
      dayRhythm: {
        lunchMinutes: 60,
        dayEndMinute: 1080,
        days: [{ day: 1, ...lunchDayOverride }],
      },
    });

  it("accepts lunchAfterDestinationId and lunchStartMinute in tripRequirementInputSchema and preserves them in toTripProposal", () => {
    const req = baseReq({ lunchAfterDestinationId: docThamMa.id, lunchStartMinute: 620 });
    expect(req.dayRhythm?.days?.[0]).toMatchObject({
      day: 1,
      lunchAfterDestinationId: docThamMa.id,
      lunchStartMinute: 620,
    });

    const trimmedDongVan = { ...phoCoDongVan, suggestedDurationMinutes: 75 };
    const days = schedulePlannerDays(
      req,
      [[docThamMa, trimmedDongVan, cotCoLungCu]],
      routes,
      { starts: new Map([[1, 450]]), restBefore: new Map([[docThamMa.id, 15]]) },
    );
    const validated = validatePlannerDays(req, days, [docThamMa, trimmedDongVan, cotCoLungCu]);
    const result: PlannerResult = {
      proposalId: "p-1",
      phase: "PRELIMINARY_PROPOSAL",
      status: "PROPOSAL_READY",
      requirement: req,
      timezone: "Asia/Ho_Chi_Minh",
      days,
      checks: validated.checks,
      warnings: [],
      reasonCodes: [],
      eligibleForFinalConfirmation: true,
    };
    const proposal = toTripProposal(result);
    expect(proposal.dayRhythm?.days?.[0]).toMatchObject({
      day: 1,
      lunchAfterDestinationId: docThamMa.id,
      lunchStartMinute: 620,
    });
  });

  it("honors lunchAfterDestinationId in schedulePlannerDays and exposes closing-hour conflict instead of silently skipping lunch", () => {
    const req = baseReq({ lunchAfterDestinationId: docThamMa.id });
    const days = schedulePlannerDays(
      req,
      [[docThamMa, phoCoDongVan, cotCoLungCu]],
      routes,
      { starts: new Map([[1, 450]]), restBefore: new Map([[docThamMa.id, 15]]) },
    );

    const stops = days[0]!.stops;
    // Dốc Thẩm Mã finishes at 10:20 (620). Lunch 60m -> 11:20 (680) + 63m drive + 15m scenic = 758 -> 760 (12:40).
    expect(stops[0]!.departureMinute).toBe(620);
    expect(stops[1]!.arrivalMinute).toBe(760);
    expect(stops[1]!.departureMinute).toBe(880);
    // Cột cờ Lũng Cú at 880 + 53 + 10 = 943 -> 945 + 120 = 1065 > 1020 (closes 17:00) -> UNSCHEDULED!
    expect(stops[2]!.scheduleState).toBe("UNSCHEDULED");
  });

  it("renders LUNCH right after Dốc Thẩm Mã (10:20–11:20) on the timeline when lunchAfterDestinationId fits", () => {
    const req = baseReq({ lunchAfterDestinationId: docThamMa.id });
    const trimmedDongVan = { ...phoCoDongVan, suggestedDurationMinutes: 75 };
    const days = schedulePlannerDays(
      req,
      [[docThamMa, trimmedDongVan, cotCoLungCu]],
      routes,
      { starts: new Map([[1, 450]]), restBefore: new Map([[docThamMa.id, 15]]) },
    );

    // 10:00-10:20 Dốc Thẩm Mã -> 10:20-11:20 Lunch -> 12:40-13:55 Đồng Văn (75m) -> 15:00-17:00 Lũng Cú (120m)
    expect(days[0]!.stops.map(s => [s.arrivalMinute, s.departureMinute, s.scheduleState])).toEqual([
      [600, 620, "PLANNED"],
      [760, 835, "PLANNED"],
      [900, 1020, "PLANNED"],
    ]);

    const result: PlannerResult = {
      proposalId: "p-2",
      phase: "PRELIMINARY_PROPOSAL",
      status: "PROPOSAL_READY",
      requirement: req,
      timezone: "Asia/Ho_Chi_Minh",
      days,
      checks: [],
      warnings: [],
      reasonCodes: [],
      eligibleForFinalConfirmation: true,
    };
    const timeline = buildDayTimeline(result);
    const items = timeline.days[0]!.items;
    const lunchIndex = items.findIndex(item => item.kind === "LUNCH");
    const firstVisitIndex = items.findIndex(item => item.slotId === "d1-visit-1");
    const secondVisitIndex = items.findIndex(item => item.slotId === "d1-visit-2");

    expect(lunchIndex).toBeGreaterThan(firstVisitIndex);
    expect(lunchIndex).toBeLessThan(secondVisitIndex);
    expect(items[lunchIndex]).toMatchObject({
      kind: "LUNCH",
      startMinute: 620,
      endMinute: 680,
    });
  });

  it("makes Stage 1 Single-Day DP enforce lunchAfterDestinationId against opening hours", () => {
    const req = baseReq({ lunchAfterDestinationId: docThamMa.id });
    const travelLookup = (fromId: string, toId: string) => {
      if (fromId === docThamMa.id && toId === phoCoDongVan.id) return { distanceMeters: 34_800, durationSeconds: 63 * 60, provider: "STADIA_MAPS" };
      if (fromId === phoCoDongVan.id && toId === cotCoLungCu.id) return { distanceMeters: 25_900, durationSeconds: 53 * 60, provider: "STADIA_MAPS" };
      if (fromId === docThamMa.id && toId === cotCoLungCu.id) return { distanceMeters: 52_000, durationSeconds: 95 * 60, provider: "STADIA_MAPS" };
      if (fromId === cotCoLungCu.id && toId === phoCoDongVan.id) return { distanceMeters: 25_900, durationSeconds: 53 * 60, provider: "STADIA_MAPS" };
      return null;
    };

    // With full 120m at Đồng Văn + 120m at Lũng Cú, taking 60m lunch after Dốc Thẩm Mã cannot finish before 17:00.
    const infeasible = solveSingleDayDp({
      requirement: req,
      dayIndex: 0,
      date: "2026-12-06",
      stops: [docThamMa, phoCoDongVan, cotCoLungCu],
      dayStart: { startMinute: 600, startPoint: docThamMa },
      travelLookup,
    });
    expect(infeasible.feasible).toBe(false);

    // With 75m at Đồng Văn (still >= 60m min), taking 60m lunch after Dốc Thẩm Mã IS feasible!
    const feasible = solveSingleDayDp({
      requirement: req,
      dayIndex: 0,
      date: "2026-12-06",
      stops: [docThamMa, { ...phoCoDongVan, suggestedDurationMinutes: 75 }, cotCoLungCu],
      dayStart: { startMinute: 600, startPoint: docThamMa },
      travelLookup,
    });
    expect(feasible.feasible).toBe(true);
    expect(feasible.timings[1]!.tookLunchBefore).toBe(true);
    expect(feasible.timings[1]!.arrivalMinute).toBe(760);
    expect(feasible.timings[2]!.departureMinute).toBeLessThanOrEqual(1020);
  });

  it("never lets optimizeScheduleForWeather invert day order when routes are INSUFFICIENT_DATA (TIME_UNKNOWN)", async () => {
    const req = baseReq({ lunchAfterDestinationId: phoCoDongVan.id });
    const missingRoutes = new Map<string, TravelLeg>([
      [phoCoDongVan.id, { fromDestinationId: docThamMa.id, toDestinationId: phoCoDongVan.id, status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", distanceMeters: null, durationSeconds: null, provider: null }],
      [cotCoLungCu.id, { fromDestinationId: phoCoDongVan.id, toDestinationId: cotCoLungCu.id, status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", distanceMeters: null, durationSeconds: null, provider: null }],
    ]);
    const baselineDays = [[docThamMa, phoCoDongVan, cotCoLungCu]];
    const scheduled = schedulePlannerDays(req, baselineDays, missingRoutes);
    const validated = validatePlannerDays(req, scheduled, baselineDays.flat());
    expect(scheduled[0]!.stops[1]!.scheduleState).toBe("TIME_UNKNOWN");

    let calledScheduler = 0;
    const weatherOpt = await optimizeScheduleForWeather({
      requirement: req,
      baselineDays,
      baseline: {
        scheduled,
        checks: validated.checks,
        stopStatuses: validated.stopStatuses,
        totalTravelSeconds: 0,
      },
      scheduleAndValidate: async (days) => {
        calledScheduler += 1;
        const s = schedulePlannerDays(req, days, missingRoutes);
        const v = validatePlannerDays(req, s, days.flat());
        return { scheduled: s, checks: v.checks, stopStatuses: v.stopStatuses, totalTravelSeconds: 0 };
      },
    });

    expect(weatherOpt.adjusted).toBe(false);
    expect(calledScheduler).toBe(0);
    expect(weatherOpt.days[0]!.map(c => c.id)).toEqual([docThamMa.id, phoCoDongVan.id, cotCoLungCu.id]);
  });
});
