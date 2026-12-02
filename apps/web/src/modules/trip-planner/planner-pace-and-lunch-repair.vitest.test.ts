import { describe, expect, it } from "vitest";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { schedulePlannerDays } from "./planner-engine";
import { validatePlannerDays } from "./planner-validator";
import { buildDayTimeline } from "../tripsage-chat/tripsage-timeline";
import { repairOvertimeItinerary, repairTrailingLateLunch } from "../tripsage-chat/tripsage-chat-tools";
import { toTripProposal } from "./planner-save-adapter";
import { journeySaveInput, journeyValidationResult } from "../trip-origin/journey-save-validation";
import { scheduleJourneyEvidence } from "../trip-origin/journey-planner";
import type { PlannerCandidate } from "./planner-candidates";
import type { PlannerResult, TravelLeg } from "./planner-contract";
import type { RouteProvider } from "./planner-routes";
import type { PlanningNeeds } from "../assistant-planning/planning-contract";

const openRange = (opensAtMinute: number, closesAtMinute: number) =>
  ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
    dayOfWeek,
    status: "OPEN",
    intervals: [{ opensAtMinute, closesAtMinute }],
  }));

const docThamMa: PlannerCandidate = {
  id: "hg-seed-doc-tham-ma",
  name: "Dốc Thẩm Mã",
  description: "Dốc đèo nổi tiếng.",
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
  description: "Cực Bắc Tổ quốc.",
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

function makeStaticRoutes(): RouteProvider {
  return {
    route: async (pair) => leg(pair.from.id, pair.to.id, 15_000, 30 * 60),
    coordinateRoute: async () => leg("origin", docThamMa.id, 62_200, 112 * 60),
  };
}

function buildInitialResult(
  needs: PlanningNeeds,
  daysCand: PlannerCandidate[][],
  routeMap: Map<string, TravelLeg>,
  dayStarts: Map<number, number>,
  restBefore: Map<string, number>,
): PlannerResult {
  const requirement = tripRequirementInputSchema.parse(needs.requirement);
  const days = schedulePlannerDays(requirement, daysCand, routeMap, {
    starts: dayStarts,
    restBefore,
  });
  const validated = validatePlannerDays(requirement, days, daysCand.flat());
  const status = validated.checks.some(c => c.status === "VIOLATION")
    ? "NO_FEASIBLE_ITINERARY"
    : "PROPOSAL_READY";
  return {
    proposalId: "init-1",
    phase: "PRELIMINARY_PROPOSAL",
    status,
    requirement,
    timezone: "Asia/Ho_Chi_Minh",
    days,
    checks: validated.checks,
    warnings: [],
    reasonCodes: [],
    eligibleForFinalConfirmation: status === "PROPOSAL_READY",
  };
}

describe("Ticket 02: pace-adaptive duration flexibility and constraint-aware lunch rescheduling", () => {
  const routeMapFor = (daysCand: PlannerCandidate[][]): Map<string, TravelLeg> => {
    const out = new Map<string, TravelLeg>();
    let prevId: string | null = null;
    for (const day of daysCand) {
      for (const stop of day) {
        if (prevId === null && stop.id === docThamMa.id) {
          out.set(stop.id, leg("quan-ba", docThamMa.id, 62_200, 112 * 60));
        } else if (prevId === docThamMa.id && stop.id === phoCoDongVan.id) {
          out.set(stop.id, leg(docThamMa.id, phoCoDongVan.id, 34_800, 63 * 60));
        } else if (prevId === phoCoDongVan.id && stop.id === cotCoLungCu.id) {
          out.set(stop.id, leg(phoCoDongVan.id, cotCoLungCu.id, 25_900, 53 * 60));
        } else if (prevId !== null) {
          out.set(stop.id, leg(prevId, stop.id, 25_900, 53 * 60));
        }
        prevId = stop.id;
      }
    }
    return out;
  };

  const schedulerFn = async (
    needs: PlanningNeeds,
    selection: { days: string[][] },
    candidates: readonly PlannerCandidate[],
  ): Promise<PlannerResult> => {
    const byId = new Map(candidates.map(c => [c.id, c]));
    const dayCands = selection.days.map(day => day.map(id => byId.get(id)!).filter(Boolean));
    return buildInitialResult(
      needs,
      dayCands,
      routeMapFor(dayCands),
      new Map([[1, 450], [2, 480]]),
      new Map([[docThamMa.id, 15]]),
    );
  };

  it("keeps all 3 Day-2 stops on PACKED when lunch shifts after Dốc Thẩm Mã by trimming Đồng Văn within [60, 120] and renders 10:20–11:20 lunch", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: [],
      dayRhythm: {
        lunchMinutes: 60,
        dayEndMinute: 1080,
        days: [{ day: 1, lunchAfterDestinationId: docThamMa.id }],
      },
    });
    const needs: PlanningNeeds = {
      requirement: req,
      requiredDestinationIds: [cotCoLungCu.id],
      preferredDestinationIds: [],
      destinationNames: {},
    };
    const chosen = [docThamMa, phoCoDongVan, cotCoLungCu];
    const initial = await schedulerFn(needs, { days: [[docThamMa.id, phoCoDongVan.id, cotCoLungCu.id]] }, chosen);
    expect(initial.checks.some(c => c.status === "VIOLATION")).toBe(true);

    const repaired = await repairOvertimeItinerary({
      initialResult: initial,
      needs,
      chosen,
      routes: makeStaticRoutes(),
      now: new Date("2026-12-02T10:00:00Z"),
      addedStopIds: new Set(),
      requiredIds: new Set([cotCoLungCu.id]),
      protectedOvernightIds: new Set(),
      keepDaySplit: true,
      overrides: {},
      scheduler: schedulerFn,
      hasExplicitLunchPref: true,
    });

    // All 3 stops kept, 0 violations, Phố cổ Đồng Văn trimmed within [60, 120] (specifically 75m), lunch at 10:20-11:20!
    expect(repaired.result.checks.every(c => c.status === "PASS")).toBe(true);
    expect(repaired.result.days[0]!.stops.map(s => s.destination.id)).toEqual([
      docThamMa.id,
      phoCoDongVan.id,
      cotCoLungCu.id,
    ]);
    expect(repaired.droppedChosenStops).toEqual([]);
    expect(repaired.trimmedApplied).toBe(true);
    expect(repaired.trimmedVisits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          destinationId: phoCoDongVan.id,
          fromMinutes: 120,
          belowMinimum: false,
        }),
      ]),
    );
    const dongVanStop = repaired.result.days[0]!.stops[1]!;
    expect(dongVanStop.visitDurationMinutes).toBeGreaterThanOrEqual(60);
    expect(dongVanStop.visitDurationMinutes).toBeLessThan(120);

    const timeline = buildDayTimeline(repaired.result);
    const lunch = timeline.days[0]!.items.find(i => i.kind === "LUNCH");
    expect(lunch).toMatchObject({ startMinute: 620, endMinute: 680 });
  });

  it("uses gentle saveable short-visit fallback with belowMinimum warning when even catalog minimum cannot absorb a tight lunch shift", async () => {
    const tightDocThamMa = { ...docThamMa, minimumDurationMinutes: 20, suggestedDurationMinutes: 20 };
    const tightDongVan = { ...phoCoDongVan, minimumDurationMinutes: 100, suggestedDurationMinutes: 120 };
    const tightLungCu = { ...cotCoLungCu, minimumDurationMinutes: 110, suggestedDurationMinutes: 120 };
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: [],
      dayRhythm: {
        lunchMinutes: 60,
        dayEndMinute: 1080,
        days: [{ day: 1, lunchAfterDestinationId: tightDocThamMa.id }],
      },
    });
    const needs: PlanningNeeds = {
      requirement: req,
      requiredDestinationIds: [tightDongVan.id, tightLungCu.id],
      preferredDestinationIds: [],
      destinationNames: {},
    };
    const chosen = [tightDocThamMa, tightDongVan, tightLungCu];
    const initial = await schedulerFn(needs, { days: [[tightDocThamMa.id, tightDongVan.id, tightLungCu.id]] }, chosen);
    expect(initial.checks.some(c => c.status === "VIOLATION")).toBe(true);

    const repaired = await repairOvertimeItinerary({
      initialResult: initial,
      needs,
      chosen,
      routes: makeStaticRoutes(),
      now: new Date("2026-12-02T10:00:00Z"),
      addedStopIds: new Set(),
      requiredIds: new Set([tightDongVan.id, tightLungCu.id]),
      protectedOvernightIds: new Set(),
      keepDaySplit: true,
      overrides: {},
      scheduler: schedulerFn,
      hasExplicitLunchPref: true,
    });

    expect(repaired.result.checks.every(c => c.status === "PASS")).toBe(true);
    expect(repaired.result.days[0]!.stops).toHaveLength(3);
    expect(repaired.trimmedVisits.some(v => v.belowMinimum)).toBe(true);
    // Every stop trimmed below canonical minimum carries `userChosenDuration: true` so Save re-validation stays PASS + emits USER_SHORT_VISIT!
    const shortStop = repaired.result.days[0]!.stops.find(
      s => s.destination.id === tightDongVan.id || s.destination.id === tightLungCu.id,
    );
    expect(shortStop?.userChosenDuration).toBe(true);
    const proposal = toTripProposal(repaired.result);
    expect(proposal.days[0]!.visits.some(v => v.userChosenDuration === true)).toBe(true);
  });

  it("contrasts RELAXED vs PACKED: RELAXED spills a stop to an open day to preserve full suggestedDuration while PACKED trims gently to keep the day together", async () => {
    const makeNeeds = (pace: "RELAXED" | "PACKED"): PlanningNeeds => ({
      requirement: tripRequirementInputSchema.parse({
        startDate: "2026-12-06",
        durationDays: 2,
        transport: "MOTORCYCLE",
        pace,
        interests: [],
        dayRhythm: {
          lunchMinutes: 60,
          dayEndMinute: 1080,
          days: [{ day: 1, lunchAfterDestinationId: docThamMa.id }],
        },
      }),
      requiredDestinationIds: [cotCoLungCu.id],
      preferredDestinationIds: [],
      destinationNames: {},
    });
    const maPiLeng: PlannerCandidate = {
      ...docThamMa,
      id: "hg-seed-ma-pi-leng",
      name: "Đèo Mã Pì Lèng",
      suggestedDurationMinutes: 45,
      minimumDurationMinutes: 20,
    };
    const chosen = [docThamMa, phoCoDongVan, cotCoLungCu, maPiLeng];

    // RELAXED with a light Day 2 spills a stop to Day 2, keeping full 120m suggestedDuration!
    const relaxedNeeds = makeNeeds("RELAXED");
    const relaxedInit = await schedulerFn(relaxedNeeds, { days: [[docThamMa.id, phoCoDongVan.id, cotCoLungCu.id], [maPiLeng.id]] }, chosen);
    const relaxedRepaired = await repairOvertimeItinerary({
      initialResult: relaxedInit,
      needs: relaxedNeeds,
      chosen,
      routes: makeStaticRoutes(),
      now: new Date("2026-12-02T10:00:00Z"),
      addedStopIds: new Set(),
      requiredIds: new Set([cotCoLungCu.id]),
      protectedOvernightIds: new Set(),
      keepDaySplit: false,
      overrides: {},
      scheduler: schedulerFn,
      hasExplicitLunchPref: true,
    });
    expect(relaxedRepaired.result.checks.every(c => c.status === "PASS")).toBe(true);
    expect(relaxedRepaired.result.days[1]!.stops.length).toBeGreaterThanOrEqual(2);
    expect(relaxedRepaired.trimmedVisits).toEqual([]);
    const relaxedDongVan = relaxedRepaired.result.days.flatMap(d => d.stops).find(s => s.destination.id === phoCoDongVan.id);
    expect(relaxedDongVan?.visitDurationMinutes).toBe(120);

    // PACKED keeps all 3 stops on Day 1 by trimming Đồng Văn gently within [60, 120]!
    const packedNeeds = makeNeeds("PACKED");
    const packedInit = await schedulerFn(packedNeeds, { days: [[docThamMa.id, phoCoDongVan.id, cotCoLungCu.id], [maPiLeng.id]] }, chosen);
    const packedRepaired = await repairOvertimeItinerary({
      initialResult: packedInit,
      needs: packedNeeds,
      chosen,
      routes: makeStaticRoutes(),
      now: new Date("2026-12-02T10:00:00Z"),
      addedStopIds: new Set(),
      requiredIds: new Set([cotCoLungCu.id]),
      protectedOvernightIds: new Set(),
      keepDaySplit: false,
      overrides: {},
      scheduler: schedulerFn,
      hasExplicitLunchPref: true,
    });
    expect(packedRepaired.result.checks.every(c => c.status === "PASS")).toBe(true);
    expect(packedRepaired.result.days[0]!.stops).toHaveLength(3);
    expect(packedRepaired.trimmedVisits.length).toBeGreaterThanOrEqual(1);
  });

  it("eliminates absurd default 16:45 trailing lunch on Day 2 via gentle within-minimum trim so midday lunch fits between stops", async () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 1,
      transport: "MOTORCYCLE",
      pace: "PACKED",
      interests: [],
      dayRhythm: { lunchMinutes: 60, dayEndMinute: 1080 },
    });
    const needs: PlanningNeeds = {
      requirement: req,
      requiredDestinationIds: [cotCoLungCu.id],
      preferredDestinationIds: [],
      destinationNames: {},
    };
    const chosen = [docThamMa, phoCoDongVan, cotCoLungCu];
    const initial = await schedulerFn(needs, { days: [[docThamMa.id, phoCoDongVan.id, cotCoLungCu.id]] }, chosen);
    // Without repair, timeline places trailing lunch at 16:45-17:45 (1005-1065) after Cột cờ Lũng Cú.
    const initialLunch = buildDayTimeline(initial).days[0]!.items.find(i => i.kind === "LUNCH");
    expect(initialLunch?.startMinute).toBeGreaterThanOrEqual(1000);

    const fixed = await repairTrailingLateLunch({
      result: initial,
      needs,
      chosen,
      routes: makeStaticRoutes(),
      now: new Date("2026-12-02T10:00:00Z"),
      overrides: {},
      scheduler: schedulerFn,
    });

    expect(fixed.result.checks.every(c => c.status === "PASS")).toBe(true);
    expect(fixed.trimmedVisits.length).toBeGreaterThanOrEqual(1);
    expect(fixed.trimmedVisits.every(v => !v.belowMinimum)).toBe(true);
    const fixedLunch = buildDayTimeline(fixed.result).days[0]!.items.find(i => i.kind === "LUNCH");
    expect(fixedLunch?.startMinute).toBeLessThan(900);
    expect(fixedLunch?.startMinute).toBeGreaterThanOrEqual(750);
  });
});
