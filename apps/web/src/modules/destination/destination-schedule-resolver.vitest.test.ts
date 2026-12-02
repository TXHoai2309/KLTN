import { describe, expect, it } from "vitest";
import {
  evaluateScheduleRuleOnDate,
  evaluateVisitTiming,
  resolveEffectiveOpeningForDate,
  vietnameseLunarToSolarDate,
} from "./destination-schedule-resolver";
import type { ScheduleRule, TimeWindow } from "./destination-visit-timing";
import { isDestinationOpenToday } from "./explore-filter-sort";
import { openingFor } from "../trip-planner/planner-engine";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { checkOpeningHours } from "../trip-validation/visit-constraints";
import { validateItinerary } from "../trip-validation/trip-validation";
import { formatOpeningSummaryForDate } from "../trip-edit/add-visit-helper";

describe("ADR-71: destination-schedule-resolver (Vietnamese lunar calendar, special schedules & time windows)", () => {
  it("converts Vietnamese lunar dates (UTC+7) deterministically against known independent astronomical dates", () => {
    // Independent known Tết Nguyên Đán dates (1/1 âm lịch, UTC+7)
    expect(vietnameseLunarToSolarDate(2025, 1, 1)).toBe("2025-01-29");
    expect(vietnameseLunarToSolarDate(2026, 1, 1)).toBe("2026-02-17");
    expect(vietnameseLunarToSolarDate(2027, 1, 1)).toBe("2027-02-06");
    // Independent spec verification: Chợ tình Khâu Vai 26/3 âm lịch năm 2026 = 12/05/2026
    expect(vietnameseLunarToSolarDate(2026, 3, 26)).toBe("2026-05-12");
    // Non-existent day 30 in a 29-day lunar month returns null (never shifts to another day)
    // Lunar month 2 of 2026 (starts 2026-03-19, next new moon 2026-04-17 -> 29 days)
    expect(vietnameseLunarToSolarDate(2026, 2, 30)).toBeNull();
  });

  it("evaluates EVERY_N_DAYS (Phố Cáo N=6 anchor 2026-12-02), LUNAR_YEARLY (Khâu Vai 26/3 âm, 2 days), and SOLAR_YEARLY", () => {
    const phoCaoMarket: ScheduleRule = {
      kind: "EVERY_N_DAYS",
      effect: "HIGHLIGHT",
      label: "Chợ phiên Phố Cáo",
      intervalDays: 6,
      anchorDate: "2026-12-02",
      month: null,
      day: null,
      durationDays: 1,
      start: "05:00",
      end: "09:00",
      note: "Chợ lùi họp ngày Thìn và Tuất.",
    };
    expect(evaluateScheduleRuleOnDate(phoCaoMarket, "2026-11-26")).toBe(true);
    expect(evaluateScheduleRuleOnDate(phoCaoMarket, "2026-12-02")).toBe(true);
    expect(evaluateScheduleRuleOnDate(phoCaoMarket, "2026-12-08")).toBe(true);
    expect(evaluateScheduleRuleOnDate(phoCaoMarket, "2026-12-14")).toBe(true);
    expect(evaluateScheduleRuleOnDate(phoCaoMarket, "2026-12-05")).toBe(false);

    const khauVai: ScheduleRule = {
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
    };
    expect(evaluateScheduleRuleOnDate(khauVai, "2026-05-11")).toBe(false);
    expect(evaluateScheduleRuleOnDate(khauVai, "2026-05-12")).toBe(true);
    expect(evaluateScheduleRuleOnDate(khauVai, "2026-05-13")).toBe(true);
    expect(evaluateScheduleRuleOnDate(khauVai, "2026-05-14")).toBe(false);

    const leapDayFestival: ScheduleRule = {
      kind: "SOLAR_YEARLY",
      effect: "HIGHLIGHT",
      label: "Lễ 29/2",
      intervalDays: null,
      anchorDate: null,
      month: 2,
      day: 29,
      durationDays: 1,
      start: null,
      end: null,
      note: null,
    };
    expect(evaluateScheduleRuleOnDate(leapDayFestival, "2028-02-29")).toBe(true);
    expect(evaluateScheduleRuleOnDate(leapDayFestival, "2026-02-28")).toBe(false);
  });

  it("enforces ONLY_OPEN as a hard override over weekly openingDays (even if weekly days were misconfigured)", () => {
    const closedAllWeek = [
      "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY",
    ].map(dayOfWeek => ({ dayOfWeek, status: "CLOSED", intervals: [] }));
    const misconfiguredOpenWeek = [
      "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY",
    ].map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 480, closesAtMinute: 1020 }] }));
    const khauVaiRule: ScheduleRule = {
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
      note: "Chỉ họp 26–27/3 âm lịch.",
    };

    // Opens 00:00–24:00 on 2026-05-12 & 2026-05-13
    const onFestival = resolveEffectiveOpeningForDate(closedAllWeek, [khauVaiRule], "2026-05-12");
    expect(onFestival).toEqual({
      dayOfWeek: "TUESDAY",
      status: "OPEN",
      intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }],
    });
    // Closed on normal days — even if admin accidentally left weekly openingDays as OPEN!
    const onNormalDay = resolveEffectiveOpeningForDate(misconfiguredOpenWeek, [khauVaiRule], "2026-05-15");
    expect(onNormalDay?.status).toBe("CLOSED");
    expect(onNormalDay?.intervals).toEqual([]);
  });

  it("scores BEST/AVOID overlap with month scoping and detects HIGHLIGHT event overlap with exact reasons", () => {
    const thamMaWindows: TimeWindow[] = [
      { kind: "AVOID", start: "00:00", end: "07:30", months: [], reason: "Sương mù dày, mặt đường trơn" },
      { kind: "BEST", start: "08:00", end: "10:30", months: [], reason: "Sương tan bớt, tầm nhìn thoáng" },
      { kind: "BEST", start: "14:30", end: "16:30", months: [10, 11, 12], reason: "Nắng chiều mùa đông đổ bóng đẹp" },
      { kind: "AVOID", start: "17:00", end: "24:00", months: [], reason: "Trời tối nhanh, sương mù dày từ 17:00" },
    ];
    const phoCaoHighlight: ScheduleRule = {
      kind: "EVERY_N_DAYS",
      effect: "HIGHLIGHT",
      label: "Chợ phiên Phố Cáo",
      intervalDays: 6,
      anchorDate: "2026-12-02",
      month: null,
      day: null,
      durationDays: 1,
      start: "05:00",
      end: "09:00",
      note: "Đông vui nhất 07:00–09:00.",
    };

    // Full hit on morning BEST (08:30–09:00) + HIGHLIGHT on 2026-12-08
    const morningHit = evaluateVisitTiming({
      timeWindows: thamMaWindows,
      scheduleRules: [phoCaoHighlight],
      isoDate: "2026-12-08",
      startMinute: 8 * 60 + 30,
      durationMinutes: 30,
    });
    expect(morningHit.bestFit).toBe(1);
    expect(morningHit.avoidHit).toBe(0);
    expect(morningHit.highlightHit).toBe(true);
    expect(morningHit.matchedBestReasons).toContain("Sương tan bớt, tầm nhìn thoáng");
    expect(morningHit.matchedSpecialEvents[0]?.label).toBe("Chợ phiên Phố Cáo");

    // Month-scoped BEST (14:30–16:30 in months 10–12): hits in Dec, NOT in July
    const decAfternoon = evaluateVisitTiming({
      timeWindows: thamMaWindows,
      scheduleRules: [],
      isoDate: "2026-12-08",
      startMinute: 15 * 60,
      durationMinutes: 30,
    });
    expect(decAfternoon.bestFit).toBe(1);
    const julAfternoon = evaluateVisitTiming({
      timeWindows: thamMaWindows,
      scheduleRules: [],
      isoDate: "2026-07-08",
      startMinute: 15 * 60,
      durationMinutes: 30,
    });
    expect(julAfternoon.bestFit).toBe(0);

    // Late evening AVOID hit (17:10–17:40)
    const lateAvoid = evaluateVisitTiming({
      timeWindows: thamMaWindows,
      scheduleRules: [],
      isoDate: "2026-12-08",
      startMinute: 17 * 60 + 10,
      durationMinutes: 30,
    });
    expect(lateAvoid.avoidHit).toBe(1);
    expect(lateAvoid.matchedAvoidReasons).toContain("Trời tối nhanh, sương mù dày từ 17:00");
  });

  it("wires ONLY_OPEN consistently across planner openingFor, Save/Edit checkOpeningHours + validateItinerary, Explore isDestinationOpenToday, and Edit drawer", () => {
    const khauVaiRule: ScheduleRule = {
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
      note: "Chỉ họp 26–27/3 âm lịch.",
    };
    const closedWeek = [
      "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY",
    ].map(dayOfWeek => ({
      dayOfWeek: dayOfWeek as "MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY" | "SUNDAY",
      status: "CLOSED" as const,
      intervals: [],
    }));
    const candidate: PlannerCandidate = {
      id: "dest-khau-vai",
      name: "Chợ tình Khâu Vai",
      description: "",
      area: "Mèo Vạc",
      address: null,
      category: "Văn hóa",
      latitude: 23.167,
      longitude: 105.475,
      image: null,
      visibility: "VISIBLE",
      revision: "1",
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 60,
      openingDays: closedWeek,
      scheduleRules: [khauVaiRule],
    };

    // 1. Planner `openingFor`
    expect(openingFor(candidate, "2026-05-12")?.status).toBe("OPEN");
    expect(openingFor(candidate, "2026-05-12")?.intervals).toEqual([{ opensAtMinute: 0, closesAtMinute: 1440 }]);
    expect(openingFor(candidate, "2026-05-15")?.status).toBe("CLOSED");

    // 2. Save / Edit `checkOpeningHours` + `validateItinerary`
    expect(
      checkOpeningHours(
        { visitId: "v1", localDate: "2026-05-12", startMinute: 600, endMinute: 690 },
        closedWeek,
        [khauVaiRule],
      ).status,
    ).toBe("PASS");
    expect(
      checkOpeningHours(
        { visitId: "v1", localDate: "2026-05-15", startMinute: 600, endMinute: 690 },
        closedWeek,
        [khauVaiRule],
      ),
    ).toMatchObject({ status: "VIOLATION", reason: "CLOSED_ALL_DAY" });

    const validationOnFestival = validateItinerary(
      [
        {
          visitId: "v1",
          dayIndex: 1,
          order: 1,
          localDate: "2026-05-12",
          startMinute: 600,
          plannedDurationMinutes: 90,
          minimumDurationMinutes: 60,
          openingDays: closedWeek,
          scheduleRules: [khauVaiRule],
        },
      ],
      [],
      new Date("2026-05-01T00:00:00Z"),
    );
    expect(validationOnFestival.groups.openingHours.status).toBe("SATISFIED");
    expect(validationOnFestival.canConfirm).toBe(true);

    // 3. Explore `isDestinationOpenToday` (UTC+7 date = 2026-05-12 vs 2026-05-15)
    expect(isDestinationOpenToday(closedWeek, new Date("2026-05-12T03:00:00Z"), [khauVaiRule])).toBe(true);
    expect(isDestinationOpenToday(closedWeek, new Date("2026-05-15T03:00:00Z"), [khauVaiRule])).toBe(false);

    // 4. Edit drawer `formatOpeningSummaryForDate`
    expect(formatOpeningSummaryForDate(closedWeek, "2026-05-12", [khauVaiRule]).status).toBe("OPEN");
    expect(formatOpeningSummaryForDate(closedWeek, "2026-05-15", [khauVaiRule]).status).toBe("CLOSED");
  });

  it("handles Spec-review edge cases: malformed ONLY_OPEN clock fails closed to UNKNOWN, HIGHLIGHT outside visit clock is not matched, and 2028/2029 lunar Tết dates match UTC+7", () => {
    // Independent Vietnamese Tết Nguyên Đán dates (UTC+7) across 2028-2030
    expect(vietnameseLunarToSolarDate(2028, 1, 1)).toBe("2028-01-26");
    expect(vietnameseLunarToSolarDate(2029, 1, 1)).toBe("2029-02-13");
    // 2030 is the famous UTC+7 vs UTC+8 divergence year: Vietnam Tết is 2030-02-02 (China UTC+8 is 2030-02-03)
    expect(vietnameseLunarToSolarDate(2030, 1, 1)).toBe("2030-02-02");

    // Malformed ONLY_OPEN clock (start >= end) must fail closed to UNKNOWN, never widen to 00:00-24:00
    const brokenRule = {
      kind: "SOLAR_YEARLY" as const,
      effect: "ONLY_OPEN" as const,
      label: "Sự kiện lỗi giờ",
      intervalDays: null,
      anchorDate: null,
      month: 5,
      day: 12,
      durationDays: 1,
      startMinute: 900,
      endMinute: 600,
      note: null,
    };
    expect(resolveEffectiveOpeningForDate([], [brokenRule], "2026-05-12")?.status).toBe("UNKNOWN");

    // HIGHLIGHT morning market (05:00-09:00) must NOT match an afternoon visit (15:00-16:30)
    const morningMarket: ScheduleRule = {
      kind: "EVERY_N_DAYS",
      effect: "HIGHLIGHT",
      label: "Chợ phiên Phố Cáo",
      intervalDays: 6,
      anchorDate: "2026-12-02",
      month: null,
      day: null,
      durationDays: 1,
      start: "05:00",
      end: "09:00",
      note: "Chợ sáng sớm.",
    };
    const afternoonVisit = evaluateVisitTiming({
      timeWindows: [],
      scheduleRules: [morningMarket],
      isoDate: "2026-12-08",
      startMinute: 15 * 60,
      durationMinutes: 90,
    });
    expect(afternoonVisit.highlightHit).toBe(false);
    expect(afternoonVisit.matchedSpecialEvents).toEqual([]);
  });
});
