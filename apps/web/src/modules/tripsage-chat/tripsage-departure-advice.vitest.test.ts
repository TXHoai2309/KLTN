import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ItineraryOriginReturnCard, travelOnlyReturnStartMinute } from "../../components/trip-planner/planner-presentation";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerResult } from "../trip-planner/planner-contract";
import type { RouteProvider } from "../trip-planner/planner-routes";
import { changesItinerary, resolveEffectiveJourney, type TripsageTripInfo } from "./tripsage-chat-context";
import { createTripsageChatTools, type TripsagePlanningDeps } from "./tripsage-chat-tools";
import { PRE_SUNRISE_WARNING_CODE, type ReturnTiming } from "./tripsage-departure-advice";

// ADR-61: the traveler's departure clocks are applied, then the server reports what they mean so the assistant can advise.
const openAllWeek = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
  dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1110 }],
}));
const stop = (id: string, name: string, area: string, latitude: number, longitude: number): PlannerCandidate => ({
  id, name, description: name, area, category: "thiên nhiên", address: area, latitude, longitude, image: null, visibility: "VISIBLE",
  revision: "1", suggestedDurationMinutes: 60, minimumDurationMinutes: 30, isOutdoor: true, ticketPrice: null, openingDays: openAllWeek,
});
const STOPS = [
  stop("quan-ba", "Cổng trời Quản Bạ", "Quản Bạ", 23.0645, 104.9928),
  stop("yen-minh", "Rừng thông Yên Minh", "Yên Minh", 23.1167, 105.15),
  stop("dong-van", "Phố cổ Đồng Văn", "Đồng Văn", 23.2785, 105.3621),
];
/** Fixed 2-hour legs, except a 10-hour drive to the far origin. */
const routes: RouteProvider = {
  route: async ({ from, to }) => ({ fromDestinationId: from.id, toDestinationId: to.id, status: "VERIFIED", reason: null, distanceMeters: 40_000, durationSeconds: 3600, provider: "STADIA_MAPS" }),
  coordinateRoute: async ({ from, to }) => {
    const far = from.latitude < 22 || to.latitude < 22;
    return { status: "VERIFIED", reason: null, distanceMeters: far ? 400_000 : 30_000, durationSeconds: far ? 36_000 : 1800, provider: "STADIA_MAPS" };
  },
};
const HANOI = { label: "Hà Nội", latitude: 21.0285, longitude: 105.8542, source: "MANUAL" as const, confirmed: true as const };
const baseJourney = { origin: HANOI, departureMinute: 420, returnDeadlineMinute: 1080, returnDepartureMinute: null };
const travelOnlyDays = [["quan-ba"], ["yen-minh", "dong-van"], []];

type ToolResult = { ok: boolean; note: string; returnTiming?: ReturnTiming; departureWarnings?: string[] };

async function plan(tripInfo: Partial<TripsageTripInfo>, days: string[][] = travelOnlyDays) {
  const emitted: PlannerResult[] = [];
  const planning: TripsagePlanningDeps = { candidates: async () => STOPS, routes, now: () => new Date("2026-11-30T00:00:00Z") };
  const tools = createTripsageChatTools({
    planning,
    journey: baseJourney,
    tripInfo: { travelers: 2, transport: "MOTORCYCLE", startDate: "2026-12-05", durationDays: 3, ...tripInfo },
    emitItinerary: result => emitted.push(result),
  });
  // Locked days keep this exact split, so the final day stays as the test describes it.
  const response = await tools.proposeItinerary.execute!({ selection: { days }, lockedDays: [1, 2, 3] }, { toolCallId: "t", messages: [] } as never) as ToolResult;
  expect(response.ok).toBe(true);
  const result = emitted.at(-1)!;
  return { response, result, returning: result.journeyPlan!.legs.find(leg => leg.kind === "RETURN")! };
}
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const preSunrise = (result: PlannerResult) => result.warnings.filter(warning => warning.code === PRE_SUNRISE_WARNING_CODE);

describe("ADR-61: departure clocks are applied, then advised", () => {
  it("defaults the travel-only drive home to the Day 1 clock without a dark-road warning", async () => {
    const { response, result, returning } = await plan({});
    expect(returning.startMinute).toBe(420);
    expect(response.returnTiming).toMatchObject({ mode: "TRAVEL_ONLY_DAY", startsAt: "07:00", wantedArrival: "18:00" });
    expect(preSunrise(result)).toHaveLength(0);
    expect(response.departureWarnings).toBeUndefined();
  });

  it("applies a 04:30 return, warns about the dark, and leaves checks and Save eligibility alone", async () => {
    const normal = await plan({});
    const early = await plan({ returnDepartureMinute: 270 });
    expect(early.returning.startMinute).toBe(270);
    expect(early.returning.endMinute).toBe(normal.returning.endMinute! - 150);
    expect(preSunrise(early.result)).toEqual([expect.objectContaining({ day: 3, message: expect.stringContaining("xuất phát lúc 04:30 là trước bình minh") })]);
    expect(early.response.departureWarnings).toHaveLength(1);
    expect(early.response.note).toContain("TRƯỚC BÌNH MINH");
    expect(early.result.checks.map(check => check.status)).toEqual(normal.result.checks.map(check => check.status));
    expect(early.result.eligibleForFinalConfirmation).toBe(normal.result.eligibleForFinalConfirmation);
  });

  it("tells the latest start that still arrives on time, next to that morning's sunrise", async () => {
    const { response, returning } = await plan({});
    const timing = response.returnTiming!;
    const duration = returning.endMinute! - returning.startMinute!;
    expect(returning.endMinute!).toBeGreaterThan(1080);
    expect(minutes(timing.latestStartForWantedArrival!)).toBe(1080 - duration);
    expect(timing.sunriseAtStart).toMatch(/^06:\d{2}$/);
  });

  it("warns about a pre-sunrise Day 1 departure too", async () => {
    const { result } = await plan({ departureMinute: 270 });
    expect(preSunrise(result).map(warning => warning.day)).toContain(1);
  });

  it("keeps the return after the last visit when the final day still has stops", async () => {
    const { response, result, returning } = await plan({ returnDepartureMinute: 270 }, [["quan-ba"], ["yen-minh"], ["dong-van"]]);
    expect(returning.startMinute).toBe(result.days[2]!.stops.at(-1)!.departureMinute);
    expect(response.returnTiming).toMatchObject({ mode: "AFTER_LAST_STOP", latestStartForWantedArrival: null, sunriseAtStart: null });
    expect(preSunrise(result)).toHaveLength(0);
  });
});

describe("ADR-61: the return clock follows Day 1 until the traveler chooses one", () => {
  const filledDefault = { ...baseJourney, returnDepartureMinute: 420 };

  it("follows a later change of the Day 1 clock instead of keeping the filled-in default", () => {
    expect(resolveEffectiveJourney(filledDefault, { departureMinute: 360 })).toMatchObject({ departureMinute: 360, returnDepartureMinute: 360 });
  });

  it("prefers the recorded return clock, and keeps a distinct one already on the journey", () => {
    expect(resolveEffectiveJourney(filledDefault, { returnDepartureMinute: 270 })!.returnDepartureMinute).toBe(270);
    expect(resolveEffectiveJourney({ ...baseJourney, returnDepartureMinute: 480 }, { departureMinute: 360 })!.returnDepartureMinute).toBe(480);
  });

  it("makes the shown itinerary obsolete when the return clock changes", () => {
    expect(changesItinerary({}, { returnDepartureMinute: 270 })).toBe(true);
    expect(changesItinerary({ returnDepartureMinute: 270 }, { returnDepartureMinute: 270 })).toBe(false);
  });

  it("records the return clock from chat and sends it with the journey", async () => {
    const journeys: unknown[] = [];
    const tools = createTripsageChatTools({
      planning: { candidates: async () => STOPS, routes, now: () => new Date("2026-11-30T00:00:00Z") },
      journey: filledDefault,
      tripInfo: { transport: "MOTORCYCLE", durationDays: 3 },
      emitItinerary: () => {},
      emitJourney: journey => journeys.push(journey),
    });
    await tools.recordTripInfo.execute!({ returnDepartureMinute: 270 }, { toolCallId: "t", messages: [] } as never);
    expect(journeys.at(-1)).toMatchObject({ departureMinute: 420, returnDepartureMinute: 270 });
  });
});

describe("ADR-61: the final day shows when the drive home starts", () => {
  const card = (props: { startMinute: number | null; travelOnlyDay?: boolean }) => renderToStaticMarkup(createElement(ItineraryOriginReturnCard, { originLabel: "Hà Nội", endMinute: 1137, returnDeadlineMinute: 1080, ...props }));

  it("labels the start by the kind of final day", () => {
    expect(card({ startMinute: 900 })).toContain("Rời điểm cuối: 15:00 · Về đến nơi: 18:57");
    expect(card({ startMinute: 420, travelOnlyDay: true })).toContain("Xuất phát về: 07:00 · Về đến nơi: 18:57");
    const arrivalOnly = card({ startMinute: null, travelOnlyDay: true });
    expect(arrivalOnly).toContain("Về đến nơi: 18:57");
    expect(arrivalOnly).not.toContain("Xuất phát về");
  });

  it("gives a departure marker only to a final day without visits", () => {
    const legs = [{ kind: "RETURN" as const, day: 4, startMinute: 420 }] as never;
    expect(travelOnlyReturnStartMinute(legs, 4, 4, 0)).toBe(420);
    expect(travelOnlyReturnStartMinute(legs, 4, 4, 2)).toBeNull();
    expect(travelOnlyReturnStartMinute(legs, 3, 4, 0)).toBeNull();
  });
});
