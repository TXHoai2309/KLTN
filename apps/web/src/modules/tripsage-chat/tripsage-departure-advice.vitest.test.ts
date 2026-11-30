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

// ADR-61 + ADR-65: clocks the traveler states are applied (the system schedules the rest), then the server reports what they mean.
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
const baseJourney = { origin: HANOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" as const };
const travelOnlyDays = [["quan-ba"], ["yen-minh", "dong-van"], []];

type ToolResult = { ok: boolean; note: string; returnTiming?: ReturnTiming; departureWarnings?: string[]; checks?: { key: string; status: string }[] };

async function plan(tripInfo: Partial<TripsageTripInfo>, days: string[][] = travelOnlyDays) {
  const emitted: PlannerResult[] = [];
  const planning: TripsagePlanningDeps = { candidates: async () => STOPS, routes, now: () => new Date("2026-11-30T00:00:00Z") };
  const tools = createTripsageChatTools({
    planning,
    journey: baseJourney,
    tripInfo: { travelers: 2, transport: "MOTORCYCLE", startDate: "2026-12-05", durationDays: 3, wayToHaGiang: "OWN_VEHICLE", ...tripInfo },
    emitItinerary: result => emitted.push(result),
  });
  // Locked days keep this exact split, so the final day stays as the test describes it.
  const response = await tools.proposeItinerary.execute!({ selection: { days }, lockedDays: [1, 2, 3] }, { toolCallId: "t", messages: [] } as never) as ToolResult;
  expect(response.ok).toBe(true);
  const result = emitted.at(-1)!;
  return { response, result, returning: result.journeyPlan!.legs.find(leg => leg.kind === "RETURN")! };
}
const preSunrise = (result: PlannerResult) => result.warnings.filter(warning => warning.code === PRE_SUNRISE_WARNING_CODE);

describe("ADR-65: a clock the traveler states is applied, then advised", () => {
  it("applies a 04:30 return on a travel-only day, warns about the dark, and leaves Save eligibility alone", async () => {
    const normal = await plan({ returnDepartureMinute: 420 });
    const early = await plan({ returnDepartureMinute: 270 });
    expect(normal.returning.startMinute).toBe(420);
    expect(early.returning.startMinute).toBe(270);
    expect(preSunrise(early.result).filter(warning => warning.day === 3)).toEqual([expect.objectContaining({ message: expect.stringContaining("xuất phát lúc 04:30 là trước bình minh") })]);
    expect(preSunrise(normal.result).filter(warning => warning.day === 3)).toHaveLength(0);
    expect(early.response.departureWarnings?.length).toBeGreaterThan(0);
    expect(early.response.note).toContain("CẢNH BÁO GIỜ ĐI/VỀ");
    expect(early.result.eligibleForFinalConfirmation).toBe(normal.result.eligibleForFinalConfirmation);
    expect(early.result.requirement.journey?.travelerClocks).toEqual(["RETURN"]);
  });

  it("tells that morning's sunrise for a travel-only return day (ADR-63: no wanted arrival clock)", async () => {
    const { response } = await plan({ returnDepartureMinute: 420 });
    expect(response.returnTiming).toMatchObject({ mode: "TRAVEL_ONLY_DAY", startsAt: "07:00" });
    expect(response.returnTiming!.sunriseAtStart).toMatch(/^06:\d{2}$/);
  });

  it("warns about a pre-sunrise Day 1 departure the traveler chose", async () => {
    const { result } = await plan({ departureMinute: 270, returnDepartureMinute: 420 });
    expect(preSunrise(result).map(warning => warning.day)).toContain(1);
    expect(result.requirement.journey).toMatchObject({ departureMinute: 270, travelerClocks: ["DEPARTURE", "RETURN"] });
  });

  it("keeps the return after the last visit when the final day still has stops", async () => {
    const { response, result, returning } = await plan({ returnDepartureMinute: 270 }, [["quan-ba"], ["yen-minh"], ["dong-van"]]);
    expect(returning.startMinute).toBe(result.days[2]!.stops.at(-1)!.departureMinute);
    expect(response.returnTiming).toMatchObject({ mode: "AFTER_LAST_STOP", sunriseAtStart: null });
    expect(preSunrise(result).filter(warning => warning.day === 3)).toHaveLength(0);
  });

  it("only warns when the traveler's own clock drives past midnight (no Validator violation)", async () => {
    const { response, result } = await plan({ departureMinute: 1260, returnDepartureMinute: 420 });
    const travel = result.checks.find(check => check.key === "TRAVEL_TIME")!;
    expect(travel.issues.map(issue => issue.code)).not.toContain("OVERNIGHT_DRIVING_UNSUPPORTED");
    expect(result.warnings.map(warning => warning.code)).toContain("TRAVELER_CLOCK_LATE_DRIVING");
    expect(response.departureWarnings?.some(text => text.includes("nửa đêm"))).toBe(true);
  });
});

describe("ADR-65: recording and clearing the traveler's clocks", () => {
  it("makes the shown itinerary obsolete when the return clock changes", () => {
    expect(changesItinerary({}, { returnDepartureMinute: 270 })).toBe(true);
    expect(changesItinerary({ returnDepartureMinute: 270 }, { returnDepartureMinute: 270 })).toBe(false);
  });

  it("keeps a way to Hà Giang with the journey, so a stated clock is never read as a legacy clock", () => {
    expect(resolveEffectiveJourney(baseJourney, { returnDepartureMinute: 270 })).toMatchObject({ wayToHaGiang: "OWN_VEHICLE" });
  });

  async function record(input: Record<string, unknown>, tripInfo: Partial<TripsageTripInfo> = {}) {
    const infos: TripsageTripInfo[] = [];
    const tools = createTripsageChatTools({
      planning: { candidates: async () => STOPS, routes, now: () => new Date("2026-11-30T00:00:00Z") },
      journey: { ...baseJourney, wayToHaGiang: undefined },
      tripInfo: { transport: "MOTORCYCLE", durationDays: 3, ...tripInfo },
      emitItinerary: () => {},
      emitTripInfo: info => infos.push(info),
    });
    await tools.recordTripInfo.execute!(input as never, { toolCallId: "t", messages: [] } as never);
    return infos.at(-1)!;
  }

  it("records a stated return clock together with a way to Hà Giang", async () => {
    expect(await record({ returnDepartureMinute: 270 })).toMatchObject({ returnDepartureMinute: 270, wayToHaGiang: "COACH" });
  });

  it("drops the traveler's clocks when they let the system schedule again", async () => {
    const info = await record({ resetClocks: true }, { departureMinute: 300, returnDepartureMinute: 270, wayToHaGiang: "OWN_VEHICLE" });
    expect(info.departureMinute).toBeUndefined();
    expect(info.returnDepartureMinute).toBeUndefined();
    expect(info).not.toHaveProperty("resetClocks");
  });
});

describe("ADR-61: the final day shows when the drive home starts", () => {
  const card = (props: { startMinute: number | null; travelOnlyDay?: boolean }) => renderToStaticMarkup(createElement(ItineraryOriginReturnCard, { originLabel: "Hà Nội", endMinute: 1137, ...props }));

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
