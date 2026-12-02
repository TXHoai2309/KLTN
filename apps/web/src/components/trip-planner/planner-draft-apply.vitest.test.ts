import { describe, expect, it } from "vitest";

import type { PlannerResult } from "@/modules/trip-planner/planner-contract";
import type { DraftPreviewLeg } from "@/modules/trip-save/trip-save-contract";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import type { TripValidation } from "@/modules/trip-validation/trip-validation";
import { draftApplyBlocked, draftToDisplay } from "./planner-draft";

const place = (id: string) => ({ id, name: `Điểm ${id}`, description: "", area: "", address: null, category: "c", latitude: 23, longitude: 105, image: null });
const stop = (id: string, order: number, start: number, inbound: PlannerResult["days"][number]["stops"][number]["inbound"] = null) => ({
  order, destination: place(id), arrivalMinute: start, departureMinute: start + 60, visitDurationMinutes: 60,
  scheduleState: "PLANNED" as const, inbound, validationStatus: "PASS" as const,
});
const verified = (from: string, to: string) => ({ fromDestinationId: from, toDestinationId: to, status: "VERIFIED" as const, reason: null, durationSeconds: 1800, distanceMeters: 15_000, provider: "STADIA_MAPS" as const });

const result = {
  requirement: { durationDays: 2, startDate: "2026-12-08", journey: { origin: null, departureMinute: 360, returnDepartureMinute: null } },
  days: [
    { day: 1, date: "2026-12-08", stops: [stop("a", 1, 600), stop("b", 2, 720, verified("a", "b"))], distanceMeters: 15_000, travelSeconds: 1800 },
    { day: 2, date: "2026-12-09", stops: [stop("c", 1, 540)], distanceMeters: 0, travelSeconds: 0 },
  ],
} as unknown as PlannerResult;

const draft: TripProposal = {
  startDate: "2026-12-08", durationDays: 2, transport: "MOTORCYCLE",
  journey: { origin: null, departureMinute: 420, returnDepartureMinute: null },
  days: [
    { dayIndex: 1, visits: [
      { destinationId: "b", order: 1, startMinute: 610, plannedDurationMinutes: 90, userChosenDuration: true },
      { destinationId: "a", order: 2, startMinute: 760, plannedDurationMinutes: 60 },
    ] },
    { dayIndex: 2, visits: [
      { destinationId: "c", order: 1, startMinute: 540, plannedDurationMinutes: 60 },
      { destinationId: "new", order: 2, startMinute: 700, plannedDurationMinutes: 45 },
    ] },
  ],
};
const legs: DraftPreviewLeg[] = [
  { kind: "TRANSFER", day: 1, fromDestinationId: "b", toDestinationId: "a", startMinute: 700, endMinute: 740, durationSeconds: 2400, distanceMeters: 20_000 },
  { kind: "TRANSFER", day: 2, fromDestinationId: "c", toDestinationId: "new", startMinute: 600, endMinute: null, durationSeconds: null, distanceMeters: null },
];
const group = (findings: unknown[] = []) => ({ status: findings.length ? "VIOLATION" : "SATISFIED", findings });
const validation = (findings: unknown[] = []) => ({
  canConfirm: findings.length === 0,
  groups: { openingHours: group(findings), minimumDuration: group(), travelTime: group(), scheduleConflict: group() },
}) as unknown as TripValidation;

describe("applying the edited draft to the plan shown above", () => {
  it("shows the edited order, times and durations, with the checked legs between places", () => {
    const shown = draftToDisplay(result, draft, legs, validation(), new Map([["new", place("new")]]));
    const [day1, day2] = shown.days;
    expect(day1!.stops.map(s => [s.destination.id, s.order, s.arrivalMinute, s.departureMinute, s.visitDurationMinutes])).toEqual([["b", 1, 610, 700, 90], ["a", 2, 760, 820, 60]]);
    expect(day1!.stops[0]!.userChosenDuration).toBe(true);
    expect(day1!.stops[1]!.inbound).toMatchObject({ fromDestinationId: "b", toDestinationId: "a", status: "VERIFIED", durationSeconds: 2400, distanceMeters: 20_000 });
    expect(day1).toMatchObject({ distanceMeters: 20_000, travelSeconds: 2400 });
    // A place added in the editor, and a leg without route data, which is never shown as a fact.
    expect(day2!.stops[1]!.destination.name).toBe("Điểm new");
    expect(day2!.stops[1]!.inbound).toMatchObject({ status: "INSUFFICIENT_DATA", durationSeconds: null, distanceMeters: null });
    expect(day2).toMatchObject({ distanceMeters: null, travelSeconds: null });
    expect(shown.requirement.journey?.departureMinute).toBe(420);
    expect(shown.days.map(day => day.date)).toEqual(["2026-12-08", "2026-12-09"]);
  });
  it("moves the outbound clocks with the edited departure and keeps the planner's route", () => {
    const route = { marker: "route" };
    const withJourney = { ...result, journeyPlan: { legs: [{ kind: "OUTBOUND", day: 1, startMinute: 360, endMinute: 590, route }, { kind: "TRANSFER", day: 1, startMinute: 660, endMinute: 690, route }] } } as unknown as PlannerResult;
    const shown = draftToDisplay(withJourney, draft, [...legs, { kind: "OUTBOUND", day: 1, fromDestinationId: null, toDestinationId: "b", startMinute: 420, endMinute: 600, durationSeconds: 10800, distanceMeters: 150_000 }], validation(), new Map([["new", place("new")]]));
    expect(shown.journeyPlan!.legs[0]).toMatchObject({ startMinute: 420, endMinute: 600, route });
    expect(shown.journeyPlan!.legs[1]).toMatchObject({ startMinute: 660, endMinute: 690 });
  });
  it("marks a place the Validator flags", () => {
    const shown = draftToDisplay(result, draft, legs, validation([{ status: "VIOLATION", reasonCode: "OPENING_HOURS", message: "x", affectedVisitId: "a" }]), new Map([["new", place("new")]]));
    expect(shown.days[0]!.stops.find(s => s.destination.id === "a")!.validationStatus).toBe("VIOLATION");
    expect(shown.days[0]!.stops.find(s => s.destination.id === "b")!.validationStatus).toBe("PASS");
  });
});

describe("'Lưu thay đổi' in the editor", () => {
  it("waits for the check, refuses while errors remain, and allows otherwise", () => {
    expect(draftApplyBlocked(null)).toBe("Đang kiểm tra lại bản sửa…");
    expect(draftApplyBlocked(validation([{ status: "VIOLATION" }, { status: "VIOLATION" }]))).toBe("Chưa cập nhật được: còn 2 lỗi (đánh dấu đỏ). Sửa xong rồi bấm “Lưu thay đổi”.");
    expect(draftApplyBlocked(validation())).toBeNull();
  });
});
