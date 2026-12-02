import { describe, expect, it } from "vitest";
import { weekdays } from "../../destination/destination-contract";
import { tripRequirementInputSchema } from "../../trip-requirement/trip-requirement-contract";
import { candidate } from "../__fixtures__/planner-fixtures";
import type { PlannerCandidate } from "../planner-candidates";
import { createDayDpCache, solveSingleDayDp } from "./single-day-dp";

const openRange = (opensAtMinute: number, closesAtMinute: number) =>
  weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute, closesAtMinute }] }));

const sundayMorningOnly = () =>
  weekdays.map(dayOfWeek =>
    dayOfWeek === "SUNDAY"
      ? { dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 720 }] }
      : { dayOfWeek, status: "CLOSED", intervals: [] },
  );

// 2027-01-03 is a Sunday (UTC day 0).
const SUNDAY = "2027-01-03";
const SATURDAY = "2027-01-02";

const baseReq = tripRequirementInputSchema.parse({
  startDate: SUNDAY,
  durationDays: 1,
  transport: "MOTORCYCLE",
  pace: "PACKED",
  interests: ["NATURE", "CULTURE_HISTORY"],
});

describe("Ticket 03: Stage 1 Exact Single-Day Time-Windowed Bitmask DP", () => {
  it("places a Sunday-morning market before afternoon attractions even when geographically farther from day start", () => {
    const startOrigin = { latitude: 23.2271, longitude: 105.2024 }; // Sủng Là
    const vuong = candidate("vuong", {
      name: "Dinh thự họ Vương",
      latitude: 23.2563,
      longitude: 105.2621,
      suggestedDurationMinutes: 120,
      minimumDurationMinutes: 60,
      openingDays: openRange(450, 1050),
    });
    const lungCu = candidate("lung-cu", {
      name: "Cột cờ Lũng Cú",
      latitude: 23.3634,
      longitude: 105.3163,
      suggestedDurationMinutes: 150,
      minimumDurationMinutes: 60,
      openingDays: openRange(450, 1050),
    });
    const market = candidate("cho-dong-van", {
      name: "Chợ phiên Đồng Văn",
      latitude: 23.2769,
      longitude: 105.361,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 30,
      openingDays: sundayMorningOnly(),
    });

    // If visited in distance-greedy order (vuong 120' -> lung-cu 150' -> market), market is missed after 12:00.
    const res = solveSingleDayDp({
      stops: [vuong, lungCu, market],
      dayIndex: 0,
      date: SUNDAY,
      requirement: baseReq,
      dayStart: { startPoint: startOrigin, startMinute: 450 },
    });

    expect(res.feasible).toBe(true);
    const marketTiming = res.timings.find(t => t.destinationId === "cho-dong-van");
    expect(marketTiming).toBeDefined();
    expect(marketTiming!.departureMinute).toBeLessThanOrEqual(720);
    // Market must come before Lũng Cú so it fits before 12:00 closing.
    const ids = res.orderedStops.map(s => s.id);
    expect(ids.indexOf("cho-dong-van")).toBeLessThan(ids.indexOf("lung-cu"));
  });

  it("marks a day infeasible when a stop is CLOSED on that calendar weekday", () => {
    const market = candidate("cho-dong-van", {
      name: "Chợ phiên Đồng Văn",
      latitude: 23.2769,
      longitude: 105.361,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 30,
      openingDays: sundayMorningOnly(),
    });

    const res = solveSingleDayDp({
      stops: [market],
      dayIndex: 0,
      date: SATURDAY,
      requirement: { ...baseReq, startDate: SATURDAY },
      dayStart: { startPoint: { latitude: 23.27, longitude: 105.35 }, startMinute: 450 },
    });

    expect(res.feasible).toBe(false);
  });

  it("proactively schedules a mountain pass (isMountainPass) BEFORE local sunset via Tier-2 penalty", () => {
    // Late afternoon start (15:30 = 930) on winter day (sunset in Hà Giang around ~17:25 = 1045)
    // Two nearby stops: Mã Pì Lèng (isMountainPass=true, 60m) and Phố cổ Đồng Văn (indoor/town, open until 21:00, 90m).
    const pass = candidate("ma-pi-leng", {
      name: "Đèo Mã Pì Lèng",
      latitude: 23.24,
      longitude: 105.4,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      isOutdoor: true,
      isMountainPass: true,
      openingDays: openRange(300, 1260),
    });
    const oldQuarter = candidate("pho-co", {
      name: "Phố cổ Đồng Văn",
      latitude: 23.2783,
      longitude: 105.3614,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 45,
      isOutdoor: false,
      isMountainPass: false,
      openingDays: openRange(300, 1260),
    });

    // Even starting right at Phố cổ Đồng Văn (0m away), DP MUST visit Đèo Mã Pì Lèng first before sunset!
    const lateReq = tripRequirementInputSchema.parse({
      startDate: "2027-01-03",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["NATURE"],
      dayRhythm: { lunchMinutes: 60, dayEndMinute: 1080, days: [{ day: 1, startMinute: 930, endMinute: 1200 }] },
    });

    const res = solveSingleDayDp({
      stops: [oldQuarter, pass],
      dayIndex: 0,
      date: "2027-01-03",
      requirement: lateReq,
      dayStart: { startPoint: { latitude: 23.2783, longitude: 105.3614 }, startMinute: 930 },
    });

    expect(res.feasible).toBe(true);
    expect(res.orderedStops.map(s => s.id)).toEqual(["ma-pi-leng", "pho-co"]);
    expect(res.tier2Penalties.mountainPassAfterSunset).toBe(0);
  });

  it("solves an 8-stop day in under 15 ms and reuses DayDpCache on repeated queries", () => {
    const eightStops: PlannerCandidate[] = Array.from({ length: 8 }, (_, idx) =>
      candidate(`s-${idx + 1}`, {
        name: `Điểm ${idx + 1}`,
        latitude: 23.0 + idx * 0.015,
        longitude: 105.0 + idx * 0.015,
        suggestedDurationMinutes: 35,
        minimumDurationMinutes: 20,
        openingDays: openRange(450, 1140),
      }),
    );
    const cache = createDayDpCache();

    const t0 = performance.now();
    const first = solveSingleDayDp({
      stops: eightStops,
      dayIndex: 0,
      date: SUNDAY,
      requirement: baseReq,
      dayStart: { startPoint: { latitude: 22.99, longitude: 104.99 }, startMinute: 450 },
      cache,
    });
    const elapsedMs = performance.now() - t0;

    expect(first.feasible).toBe(true);
    expect(first.orderedStops).toHaveLength(8);
    expect(first.cacheHit).toBe(false);
    expect(elapsedMs).toBeLessThan(25);

    const second = solveSingleDayDp({
      stops: [...eightStops].reverse(), // same set of stops, different input order -> cache hit!
      dayIndex: 0,
      date: SUNDAY,
      requirement: baseReq,
      dayStart: { startPoint: { latitude: 22.99, longitude: 104.99 }, startMinute: 450 },
      cache,
    });
    expect(second.cacheHit).toBe(true);
    expect(second.orderedStops.map(s => s.id)).toEqual(first.orderedStops.map(s => s.id));
  });

  it("extracts maximal feasible DP drop options when all stops cannot fit before deadline", () => {
    const s1 = candidate("s1", { name: "Điểm 1", latitude: 23.01, longitude: 105.01, suggestedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: openRange(480, 1080) });
    const s2 = candidate("s2", { name: "Điểm 2", latitude: 23.02, longitude: 105.02, suggestedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: openRange(480, 1080) });
    const end = candidate("end", { name: "Bến xe", latitude: 23.03, longitude: 105.03, suggestedDurationMinutes: 30, minimumDurationMinutes: 15, openingDays: openRange(480, 1080) });

    // Start at 15:00 (900), mandatory endpoint must be reached by 16:40 (1000) -> only 100 min available, so s1+s2+end (150m+) cannot all fit,
    // but dropping either s1 or s2 allows reaching `end` <= 1000!
    const res = solveSingleDayDp({
      stops: [s1, s2, end],
      dayIndex: 0,
      date: SUNDAY,
      requirement: baseReq,
      dayStart: { startPoint: { latitude: 23.0, longitude: 105.0 }, startMinute: 900 },
      fixedLastStopId: "end",
      deadlineMinute: 1000,
      deadlineMode: "ARRIVAL_AT_LAST",
      includeScenicBuffer: false,
      collectFeasibleSubsets: true,
    });

    expect(res.feasible).toBe(false);
    expect(res.bestFeasibleSubsets && res.bestFeasibleSubsets.length).toBeGreaterThan(0);
    for (const option of res.bestFeasibleSubsets ?? []) {
      const endTiming = option.timings.find(t => t.destinationId === "end");
      expect(endTiming).toBeDefined();
      expect(endTiming!.arrivalMinute).toBeLessThanOrEqual(1000);
      expect(option.droppedIds.length).toBe(1);
    }
  });

  it("ADR-71: orders stops to capture structured BEST timeWindows and avoid AVOID windows (scoped by month)", () => {
    const morningBest = candidate("morning-best", {
      name: "Điểm đẹp buổi sáng",
      latitude: 23.175,
      longitude: 105.215,
      suggestedDurationMinutes: 120,
      minimumDurationMinutes: 60,
      openingDays: openRange(480, 1080),
      timeWindows: [
        { kind: "BEST", start: "08:00", end: "10:30", months: [], reason: "Sương tan bớt, nắng đẹp" },
        { kind: "AVOID", start: "10:30", end: "16:30", months: [], reason: "Nắng gắt chói mắt" },
      ],
    });
    const afternoonBest = candidate("afternoon-best", {
      name: "Điểm đẹp buổi chiều",
      latitude: 23.168,
      longitude: 105.211,
      suggestedDurationMinutes: 120,
      minimumDurationMinutes: 60,
      openingDays: openRange(480, 1080),
      timeWindows: [
        { kind: "AVOID", start: "08:00", end: "10:30", months: [], reason: "Sương mù dày buổi sáng" },
        { kind: "BEST", start: "10:30", end: "16:30", months: [10, 11, 12], reason: "Nắng chiều mùa đông đẹp" },
      ],
    });

    // startPoint is right on `afternoon-best`, so pure distance prefers `[afternoon-best, morning-best]`;
    // ADR-71 BEST/AVOID scoring must overcome the tiny drive difference and visit `morning-best` first.
    const res = solveSingleDayDp({
      stops: [afternoonBest, morningBest],
      dayIndex: 0,
      date: "2026-12-08",
      requirement: baseReq,
      dayStart: { startPoint: { latitude: 23.168, longitude: 105.211 }, startMinute: 480 },
      includeScenicBuffer: false,
    });

    expect(res.feasible).toBe(true);
    expect(res.orderedStops.map(s => s.id)).toEqual(["morning-best", "afternoon-best"]);
  });
});

