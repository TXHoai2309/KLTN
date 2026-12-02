import { describe, expect, it } from "vitest";
import { weekdays } from "../../destination/destination-contract";
import { tripRequirementInputSchema } from "../../trip-requirement/trip-requirement-contract";
import type { PointForecast } from "../../trip-weather/forecast";
import { candidate } from "../__fixtures__/planner-fixtures";
import { runHybridOptimizer } from "./hybrid-optimizer";

const openAllWeek = (opens = 450, closes = 1080) =>
  weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: opens, closesAtMinute: closes }] }));

const sundayMorningOnly = () =>
  weekdays.map(dayOfWeek =>
    dayOfWeek === "SUNDAY"
      ? { dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 720 }] }
      : { dayOfWeek, status: "CLOSED", intervals: [] },
  );

function makeForecast(date: string, rainProb: number): PointForecast {
  const hours = Array.from({ length: 24 }, (_, h) => ({
    time: `${date}T${String(h).padStart(2, "0")}:00`,
    temperatureC: 20,
    precipitationProbability: rainProb,
    precipitationMm: rainProb >= 70 ? 8 : 0,
    weatherCode: rainProb >= 70 ? 65 : 1,
    visibilityM: rainProb >= 70 ? 600 : 10_000,
    windGustKmh: 15,
  }));
  return {
    status: "AVAILABLE",
    provider: "OPEN_METEO",
    fetchedAt: "2027-01-01T00:00:00Z",
    hours,
  };
}

describe("Ticket 04: Stage 2 Multi-Day Local Search, Substitute Pool & Budget", () => {
  it("relocates a Sunday-only market from Saturday (Day 1) to Sunday (Day 2) instead of dropping it", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2027-01-02", // Saturday -> Day 2 is Sunday 2027-01-03
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["CULTURE_HISTORY"],
    });
    const market = candidate("cho-dong-van", {
      name: "Chợ phiên Đồng Văn",
      latitude: 23.2769,
      longitude: 105.361,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 30,
      openingDays: sundayMorningOnly(),
    });
    const vuong = candidate("vuong", {
      name: "Dinh thự họ Vương",
      latitude: 23.2563,
      longitude: 105.2621,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });
    const phoCo = candidate("pho-co", {
      name: "Phố cổ Đồng Văn",
      latitude: 23.2783,
      longitude: 105.3614,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });

    const result = await runHybridOptimizer({
      requirement: req,
      days: [[market, vuong], [phoCo]],
      pool: [market, vuong, phoCo],
      requiredIds: new Set(["cho-dong-van"]),
      fill: false,
    });

    expect(result.trace.violationsAfter).toBe(0);
    expect(result.days[1]!.map(s => s.id)).toContain("cho-dong-van");
    expect(result.days[0]!.map(s => s.id)).not.toContain("cho-dong-van");
    expect(result.trace.movesAccepted.relocate + result.trace.movesAccepted.swap).toBeGreaterThan(0);
  });

  it("keeps a closed Required stop honestly when no trip day matches its opening weekday (Q8)", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2027-01-05", // Tuesday + Wednesday -> NO Sunday
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["CULTURE_HISTORY"],
    });
    const market = candidate("cho-dong-van", {
      name: "Chợ phiên Đồng Văn",
      latitude: 23.2769,
      longitude: 105.361,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 30,
      openingDays: sundayMorningOnly(),
    });
    const vuong = candidate("vuong", {
      name: "Dinh thự họ Vương",
      latitude: 23.2563,
      longitude: 105.2621,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });
    const alt = candidate("pho-co", {
      name: "Phố cổ Đồng Văn",
      latitude: 23.2783,
      longitude: 105.3614,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });

    const result = await runHybridOptimizer({
      requirement: req,
      days: [[market], [vuong]],
      pool: [market, vuong, alt],
      requiredIds: new Set(["cho-dong-van"]),
      fill: false,
    });

    const allIds = result.days.flat().map(s => s.id);
    expect(allIds).toContain("cho-dong-van");
    expect(result.substituted).toEqual([]);
  });

  it("substitutes a non-required outdoor stop on a rainy day with a nearby indoor substitute when no dry day exists", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2027-01-02",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["CULTURE_HISTORY"],
    });
    const outdoorWet = candidate("outdoor-peak", {
      name: "Đỉnh ngắm cảnh",
      category: "văn hóa lịch sử",
      latitude: 23.275,
      longitude: 105.36,
      isOutdoor: true,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });
    const indoorSafe = candidate("indoor-museum", {
      name: "Nhà cổ trưng bày",
      category: "văn hóa lịch sử",
      latitude: 23.276,
      longitude: 105.361,
      isOutdoor: false,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });

    const forecasts = new Map<string, PointForecast>([
      ["outdoor-peak", makeForecast("2027-01-02", 90)],
      ["indoor-museum", makeForecast("2027-01-02", 90)],
    ]);

    const result = await runHybridOptimizer({
      requirement: req,
      days: [[outdoorWet]],
      pool: [outdoorWet, indoorSafe],
      forecasts,
      fill: false,
    });

    expect(result.days[0]!.map(s => s.id)).toEqual(["indoor-museum"]);
    expect(result.substituted).toHaveLength(1);
    expect(result.substituted[0]).toMatchObject({
      removedId: "outdoor-peak",
      addedId: "indoor-museum",
      reason: "WEATHER",
    });
  });

  it("substitutes a high-ticket non-required stop with a free nearby stop when route exceeds budgetCapVnd (Q10)", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2027-01-02",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["NATURE"],
    });
    const expensive = candidate("expensive-boat", {
      name: "Tour thuyền đặc biệt",
      category: "thiên nhiên",
      latitude: 23.275,
      longitude: 105.36,
      ticketPrice: "400.000 đ/người",
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });
    const freeSpot = candidate("free-viewpoint", {
      name: "Điểm ngắm hẻm núi",
      category: "thiên nhiên",
      latitude: 23.276,
      longitude: 105.361,
      ticketPrice: null,
      suggestedDurationMinutes: 60,
      minimumDurationMinutes: 30,
      openingDays: openAllWeek(),
    });

    // Fixed cost is 900k, cap is 1,000k -> expensive stop adds 800k (2 travelers × 400k) -> over budget!
    const result = await runHybridOptimizer({
      requirement: req,
      days: [[expensive]],
      pool: [expensive, freeSpot],
      budgetCapVnd: 1_000_000,
      fixedTripCostVnd: 900_000,
      travelers: 2,
      fill: false,
    });

    expect(result.days[0]!.map(s => s.id)).toEqual(["free-viewpoint"]);
    expect(result.substituted).toHaveLength(1);
    expect(result.substituted[0]!.reason).toBe("BUDGET");
  });

  it("never alters Locked days, Required stops, or re-introduces Excluded destinations", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2027-01-02",
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: ["NATURE"],
    });
    const lockedStop = candidate("nui-cam", { name: "Núi Cấm", latitude: 22.824, longitude: 104.978, suggestedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: openAllWeek() });
    const reqStop = candidate("lung-cu", { name: "Cột cờ Lũng Cú", latitude: 23.3634, longitude: 105.3163, suggestedDurationMinutes: 90, minimumDurationMinutes: 30, openingDays: openAllWeek() });
    const excluded = candidate("excluded-spot", { name: "Điểm đã bỏ", latitude: 23.3622, longitude: 105.3127, suggestedDurationMinutes: 45, minimumDurationMinutes: 20, openingDays: openAllWeek() });
    const filler = candidate("lo-lo-chai", { name: "Lô Lô Chải", latitude: 23.3622, longitude: 105.3127, suggestedDurationMinutes: 45, minimumDurationMinutes: 20, openingDays: openAllWeek() });

    const result = await runHybridOptimizer({
      requirement: req,
      days: [[lockedStop], [reqStop]],
      pool: [lockedStop, reqStop, excluded, filler],
      lockedDayIndices: new Set([0]),
      requiredIds: new Set(["lung-cu"]),
      excludedIds: new Set(["excluded-spot"]),
      fill: true,
    });

    expect(result.days[0]!.map(s => s.id)).toEqual(["nui-cam"]);
    expect(result.days[1]!.map(s => s.id)).toContain("lung-cu");
    expect(result.days.flat().map(s => s.id)).not.toContain("excluded-spot");
  });

  it("escapes flat overflow plateaus (regression 7b95ae7e): redistributes an overloaded 6-stop Day 1 into an empty Day 2 instead of stalling at [6, 0, 1]", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-05",
      durationDays: 3,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      interests: ["NATURE"],
    });
    const stops = [
      candidate("nho-que", { name: "Sông Nho Quế", latitude: 23.2201, longitude: 105.4332, suggestedDurationMinutes: 180, minimumDurationMinutes: 120, openingDays: openAllWeek() }),
      candidate("ma-pi-leng", { name: "Đèo Mã Pì Lèng", latitude: 23.2415, longitude: 105.4168, suggestedDurationMinutes: 90, minimumDurationMinutes: 45, openingDays: openAllWeek() }),
      candidate("lung-cu", { name: "Cột cờ Lũng Cú", latitude: 23.3619, longitude: 105.3186, suggestedDurationMinutes: 90, minimumDurationMinutes: 60, openingDays: openAllWeek() }),
      candidate("sung-la", { name: "Sủng Là", latitude: 23.2185, longitude: 105.2371, suggestedDurationMinutes: 75, minimumDurationMinutes: 45, openingDays: openAllWeek() }),
      candidate("chin-khoanh", { name: "Dốc Chín Khoanh", latitude: 23.2082, longitude: 105.231, suggestedDurationMinutes: 45, minimumDurationMinutes: 30, openingDays: openAllWeek() }),
      candidate("tham-ma", { name: "Dốc Thẩm Mã", latitude: 23.1684, longitude: 105.2115, suggestedDurationMinutes: 45, minimumDurationMinutes: 30, openingDays: openAllWeek() }),
    ];
    const duGia = candidate("du-gia", { name: "Thác Du Già", latitude: 22.9056, longitude: 105.2159, suggestedDurationMinutes: 90, minimumDurationMinutes: 60, openingDays: openAllWeek() });

    const result = await runHybridOptimizer({
      requirement: req,
      days: [stops, [], [duGia]],
      pool: [...stops, duGia],
      requiredIds: new Set(["ma-pi-leng", "lung-cu"]),
      fill: false,
    });

    // Day 2 must no longer be empty, Day 1 must shed its overflow, and violations must drop dramatically to 0.
    expect(result.days[1]!.length).toBeGreaterThan(0);
    expect(result.days[0]!.length).toBeLessThan(6);
    expect(result.trace.violationsAfter).toBe(0);
    expect(result.trace.movesAccepted.relocate).toBeGreaterThan(0);
  });

  it("ADR-71: swaps a HIGHLIGHT market stop onto its actual event day (Phố Cáo 6-day cycle -> 2026-12-08)", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-07", // Day 1 = 2026-12-07, Day 2 = 2026-12-08 (Phố Cáo market day!)
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      interests: ["CULTURE_HISTORY"],
    });
    const phoCao = candidate("pho-cao", {
      name: "Làng Phố Cáo",
      latitude: 23.220,
      longitude: 105.235,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 60,
      openingDays: openAllWeek(),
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
          note: "Chợ lùi 6 ngày họp một lần, đông vui buổi sáng.",
        },
      ],
    });
    const nearbyVillage = candidate("sung-la", {
      name: "Làng Sủng Là",
      latitude: 23.220,
      longitude: 105.235,
      suggestedDurationMinutes: 90,
      minimumDurationMinutes: 60,
      openingDays: openAllWeek(),
    });

    const result = await runHybridOptimizer({
      requirement: req,
      days: [[phoCao], [nearbyVillage]],
      pool: [phoCao, nearbyVillage],
      journeyPreferences: { forbidEmptyBoundaryDays: true },
      fill: false,
    });

    // Multi-day local search must swap Phố Cáo onto Day 2 (2026-12-08) to catch the HIGHLIGHT market!
    expect(result.days[0]!.map(s => s.id)).toEqual(["sung-la"]);
    expect(result.days[1]!.map(s => s.id)).toEqual(["pho-cao"]);
  });
});
