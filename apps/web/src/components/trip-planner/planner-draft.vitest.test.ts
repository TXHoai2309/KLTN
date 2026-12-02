import { describe, expect, it } from "vitest";

import { autoFixItinerarySchedule } from "@/modules/trip-edit/edit-workspace-checks";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import { validateItinerary } from "@/modules/trip-validation/trip-validation";
import { candidateToProposal, drivingTotals, findingsForDay, findingsForVisit, fixSuggestion, legMetricsFor, proposalToCandidate } from "./planner-draft";

const proposal: TripProposal = {
  startDate: "2026-12-12", durationDays: 2, transport: "MOTORCYCLE", restMode: "STANDARD",
  journey: { origin: { label: "Hà Nội", latitude: 21, longitude: 105.8, source: "MANUAL", confirmed: true }, departureMinute: 360, returnDepartureMinute: null },
  days: [
    { dayIndex: 1, visits: [
      { destinationId: "a", order: 1, startMinute: 600, plannedDurationMinutes: 60 },
      { destinationId: "b", order: 2, startMinute: 720, plannedDurationMinutes: 90, userChosenDuration: true },
    ] },
    { dayIndex: 2, visits: [{ destinationId: "c", order: 1, startMinute: 540, plannedDurationMinutes: 60 }] },
  ],
};

describe("planner draft", () => {
  it("round-trips a proposal through the editable candidate without losing anything", () => {
    const candidate = proposalToCandidate(proposal);
    expect(candidate.days[0]!.visits.map(visit => visit.visitId)).toEqual(["v1-1", "v1-2"]);
    expect(candidateToProposal(candidate, proposal, new Set())).toEqual(proposal);
  });
  it("marks a duration the traveler changed as their own choice, so Save checks it as such", () => {
    const candidate = proposalToCandidate(proposal);
    candidate.days[1]!.visits[0]!.plannedDurationMinutes = 20;
    const next = candidateToProposal(candidate, proposal, new Set(["v2-1"]));
    expect(next.days[1]!.visits[0]).toMatchObject({ plannedDurationMinutes: 20, userChosenDuration: true });
    expect(next.days[0]!.visits[0]).not.toHaveProperty("userChosenDuration");
  });
  it("maps preview legs between places onto visit ids for the schedule repair", () => {
    const candidate = proposalToCandidate(proposal);
    const metrics = legMetricsFor(candidate, [
      { kind: "OUTBOUND", day: 1, fromDestinationId: null, toDestinationId: "a", startMinute: 360, endMinute: 560, durationSeconds: 12000, distanceMeters: 300_000 },
      { kind: "TRANSFER", day: 1, fromDestinationId: "a", toDestinationId: "b", startMinute: 660, endMinute: 700, durationSeconds: 2400, distanceMeters: 20_000 },
    ]);
    expect(metrics).toEqual([{ dayIndex: 1, fromVisitId: "v1-1", toVisitId: "v1-2", status: "VERIFIED", durationSeconds: 2400, distanceMeters: 20_000 }]);
  });
  it("adds up km and driving hours, and says when a leg is unknown", () => {
    expect(drivingTotals([
      { kind: "OUTBOUND", day: 1, fromDestinationId: null, toDestinationId: "a", startMinute: 360, endMinute: 560, durationSeconds: 7200, distanceMeters: 100_000 },
      { kind: "RETURN", day: 2, fromDestinationId: "c", toDestinationId: null, startMinute: null, endMinute: null, durationSeconds: null, distanceMeters: null },
    ])).toEqual({ distanceKm: 100, drivingMinutes: 120, complete: false });
  });
  it("finds the warnings that belong to one place", () => {
    const reference = new Date("2026-12-01T00:00:00.000Z");
    const visit = { visitId: "a", dayIndex: 1, order: 1, localDate: "2026-12-12", startMinute: 480, plannedDurationMinutes: 20, minimumDurationMinutes: 30, openingDays: [{ dayOfWeek: "SATURDAY" as const, status: "OPEN" as const, intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }] }] };
    const validation = validateItinerary([visit], [], reference);
    expect(findingsForVisit(validation, "a").map(item => item.status)).toContain("VIOLATION");
    expect(findingsForVisit(validation, "zzz")).toEqual([]);
  });
  it("finds the day-level warnings of one day", () => {
    const reference = new Date("2026-12-01T00:00:00.000Z");
    const validation = validateItinerary([], [], reference);
    validation.groups.travelTime.findings.push({ group: "travelTime", status: "VIOLATION", reasonCode: "DAILY_DRIVING_LIMIT", message: "Ngày 1 quá dài.", dayIndex: 1 });
    validation.advisories = [{ reasonCode: "DAILY_DRIVING_LONG", message: "Ngày 2 hơi dài.", dayIndex: 2 }];
    expect(findingsForDay(validation, 1).map(item => item.reasonCode)).toEqual(["DAILY_DRIVING_LIMIT"]);
    expect(findingsForDay(validation, 2)).toEqual([expect.objectContaining({ reasonCode: "DAILY_DRIVING_LONG", status: "ADVISORY" })]);
  });
  it("suggests a concrete fix for each kind of problem", () => {
    expect(fixSuggestion("TRAVEL_TIME_SHORT")).toMatch(/Lùi giờ/);
    expect(fixSuggestion("TRANSFER_TOO_SHORT")).toMatch(/Lùi giờ/);
    expect(fixSuggestion("OUTSIDE_OPENING_HOURS")).toMatch(/giờ mở cửa/);
    expect(fixSuggestion("VISIT_TOO_SHORT")).toMatch(/thời lượng/);
    expect(fixSuggestion("DAILY_DRIVING_LIMIT")).toMatch(/Thêm ngày/);
    expect(fixSuggestion("NIGHT_DRIVING")).toMatch(/05:00/);
    expect(fixSuggestion("NIGHT_DEPARTURE")).toMatch(/05:00/);
    expect(fixSuggestion("DRIVING_LEG_TOO_LONG")).toMatch(/xe khách/);
    expect(fixSuggestion("SOMETHING_NEW")).toBeNull();
  });
  it("keeps a time the traveler set when the schedule is repaired", () => {
    const candidate = proposalToCandidate(proposal);
    candidate.days[0]!.visits[1]!.startMinute = 640; // overlaps the first stop (600–660)
    const fixed = autoFixItinerarySchedule({ candidate, lockedVisitIds: new Set(["v1-2"]) });
    expect(fixed.candidate.days[0]!.visits[1]!.startMinute).toBe(640);
  });
  it("packs a day that runs past its window, keeping lunch and moving a locked time only when it must", () => {
    // Ngày 2 as reported: 08:00 +180, locked 14:50 +120, then 15:30 +90; drives 40 and 19 minutes; window ends 17:00.
    const candidate = proposalToCandidate({ ...proposal, durationDays: 1, days: [{ dayIndex: 1, visits: [
      { destinationId: "a", order: 1, startMinute: 480, plannedDurationMinutes: 180 },
      { destinationId: "b", order: 2, startMinute: 890, plannedDurationMinutes: 120 },
      { destinationId: "c", order: 3, startMinute: 930, plannedDurationMinutes: 90 },
    ] }] });
    const leg = (from: string, to: string, minutes: number) => ({ fromVisitId: from, toVisitId: to, status: "VERIFIED", durationSeconds: minutes * 60, distanceMeters: 1000 });
    const params = { candidate, legMetrics: [leg("v1-1", "v1-2", 40), leg("v1-2", "v1-3", 19)] as never, lockedVisitIds: new Set(["v1-2"]), dayEndMinute: () => 1020 };
    const fixed = autoFixItinerarySchedule(params);
    expect(fixed.candidate.days[0]!.visits.map(visit => visit.startMinute)).toEqual([480, 760, 899]); // 08:00, 12:40 after lunch, 14:59
    expect(fixed.releasedVisitIds).toEqual(["v1-2"]);
    expect(fixed.overflowDays).toEqual([]);
    // Without a window the old repair is unchanged: the locked time stays.
    expect(autoFixItinerarySchedule({ ...params, dayEndMinute: undefined }).candidate.days[0]!.visits[1]!.startMinute).toBe(890);
    // A day that cannot fit even packed is still reported.
    candidate.days[0]!.visits[2]!.plannedDurationMinutes = 600;
    expect(autoFixItinerarySchedule(params).overflowDays).toEqual([1]);
  });
});
