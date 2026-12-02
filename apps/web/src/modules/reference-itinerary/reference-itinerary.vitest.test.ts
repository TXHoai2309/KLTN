import { describe, expect, it } from "vitest";
import { weekdays } from "../destination/destination-contract";
import { candidate, fakeRoutes } from "../trip-planner/__fixtures__/planner-fixtures";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { referenceCopyInputSchema, referenceItineraryInputSchema } from "./reference-itinerary-contract";
import { daySummaries, planIssues, planReferenceItinerary, referencePlanToProposal, referenceRequirement, type ReferencePlanSource } from "./reference-itinerary-plan";
import { tripProposalSchema } from "../trip-validation/trip-proposal-contract";
import { HA_GIANG_CITY_ORIGIN_FIXTURE, COMPLETE_JOURNEY_FIXTURE, ORIGIN_FIXTURES } from "../trip-origin/trip-origin-fixtures";
import { selectReturnCoachDeparture } from "../trip-origin/system-scheduled-journey";
import { estimateReferenceCost } from "./reference-itinerary-cost";
import { referenceCostBasis } from "./reference-itinerary-extras";
import { tripSaveRequestSchema } from "../trip-save/trip-save-contract";

// TEST ONLY: synthetic places. Reference itineraries spec Q6–Q8, Q19 (tickets 06/08).
const open = (opensAtMinute: number, closesAtMinute: number) => weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute, closesAtMinute }] }));
const places: PlannerCandidate[] = [
  candidate("cloud", { openingDays: open(300, 1110), suggestedDurationMinutes: 60, minimumDurationMinutes: 30 }),
  candidate("town", { openingDays: open(420, 1020) }),
  candidate("pass", { openingDays: open(360, 1110), suggestedDurationMinutes: 20, minimumDurationMinutes: 10 }),
  candidate("market", { openingDays: weekdays.map(dayOfWeek => dayOfWeek === "SUNDAY" ? { dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 300, closesAtMinute: 720 }] } : { dayOfWeek, status: "CLOSED", intervals: [] }) }),
];
const deps = { candidates: async (ids: readonly string[]) => places.filter(place => ids.includes(place.id)), routes: fakeRoutes };
const source = (days: ReferencePlanSource["days"], pace: ReferencePlanSource["pace"] = "MODERATE"): ReferencePlanSource => ({ durationDays: days.length, pace, days });
const day = (dayIndex: number, ids: string[], window: { startMinute?: number; endMinute?: number } = {}) => ({
  dayIndex, startMinute: window.startMinute ?? null, endMinute: window.endMinute ?? null, stops: ids.map(destinationId => ({ destinationId, plannedDurationMinutes: null })),
});
const valid = {
  slug: "san-may-dong-van-3-ngay", title: "Săn mây Đồng Văn", summary: "Ba ngày nhẹ nhàng, có một buổi sáng sớm săn mây.", durationDays: 2,
  transports: ["MOTORCYCLE"], themes: ["CLOUD_HUNTING"], pace: "RELAXED",
  days: [{ dayIndex: 1, overnightTown: "Đồng Văn", stops: [{ destinationId: "town" }] }, { dayIndex: 2, startMinute: 300, stops: [{ destinationId: "cloud" }] }],
};

describe("reference itinerary contract", () => {
  it("accepts a well-formed itinerary", () => {
    expect(referenceItineraryInputSchema.safeParse(valid).success).toBe(true);
  });
  it.each([
    ["more than two themes", { themes: ["CLOUD_HUNTING", "RELAXED", "CULTURE"] }],
    ["a day count that does not match", { durationDays: 3 }],
    ["an overnight town outside the list", { days: [{ ...valid.days[0], overnightTown: "Sapa" }, valid.days[1]] }],
    ["a night on the last day", { days: [valid.days[0], { ...valid.days[1], overnightTown: "Đồng Văn" }] }],
    ["a window outside 05:00–21:00", { days: [valid.days[0], { ...valid.days[1], startMinute: 240 }] }],
    ["an inverted window", { days: [valid.days[0], { ...valid.days[1], startMinute: 900, endMinute: 600 }] }],
    ["a place twice", { days: [valid.days[0], { ...valid.days[1], stops: [{ destinationId: "town" }] }] }],
    ["a day without stops", { days: [valid.days[0], { ...valid.days[1], stops: [] }] }],
    ["days out of order", { days: [{ ...valid.days[1], dayIndex: 2 }, { ...valid.days[0], dayIndex: 1 }] }],
    ["an uppercase slug", { slug: "San-May" }],
  ])("rejects %s", (_label, change) => {
    expect(referenceItineraryInputSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
  it("copy input needs a real date, supported transport, wayToHaGiang, and rejects user clock overrides (ADR-64 T1)", () => {
    expect(referenceCopyInputSchema.safeParse({ startDate: "2027-02-30", transport: "CAR" }).success).toBe(false);
    expect(referenceCopyInputSchema.safeParse({ startDate: "2027-01-03", transport: "BUS" }).success).toBe(false);
    const parsed = referenceCopyInputSchema.parse({ startDate: "2027-01-03", transport: "CAR" });
    expect(parsed.wayToHaGiang).toBe("COACH");
    expect(referenceCopyInputSchema.safeParse({ startDate: "2027-01-03", transport: "CAR", firstDayStartMinute: 330 }).success).toBe(false);
    expect(referenceCopyInputSchema.safeParse({ startDate: "2027-01-03", transport: "CAR", travelDayBefore: true }).success).toBe(false);
    expect(referenceCopyInputSchema.safeParse({ startDate: "2027-01-03", transport: "CAR", journey: COMPLETE_JOURNEY_FIXTURE }).success).toBe(false);
  });
});

describe("planning a reference without AI", () => {
  it("keeps the written order and windows, and passes when the checks pass", async () => {
    const plan = await planReferenceItinerary(source([day(1, ["town", "pass"]), day(2, ["cloud"], { startMinute: 300 })]), { startDate: "2027-01-02", transport: "MOTORCYCLE" }, deps);
    expect(plan.days.map(d => d.stops.map(s => s.destination.id))).toEqual([["town", "pass"], ["cloud"]]);
    expect(plan.requirement.dayRhythm?.days).toEqual([{ day: 2, startMinute: 300 }]);
    expect(plan.checks.find(check => check.key === "SCHEDULE_CONFLICTS")?.status).toBe("PASS");
    expect(plan.unavailableDestinationIds).toEqual([]);
  });

  it("reports a stop that is no longer public and never passes", async () => {
    const plan = await planReferenceItinerary(source([day(1, ["town", "gone"])]), { startDate: "2027-01-02", transport: "CAR" }, deps);
    expect(plan.unavailableDestinationIds).toEqual(["gone"]);
    expect(plan.passes).toBe(false);
    expect(plan.days[0]!.stops.map(s => s.destination.id)).toEqual(["town"]);
  });

  it("lets the Validator refuse a market placed on the wrong weekday", async () => {
    // 2027-01-02 is a Saturday; the market opens only on Sunday.
    const saturday = await planReferenceItinerary(source([day(1, ["market"])]), { startDate: "2027-01-02", transport: "CAR" }, deps);
    expect(saturday.passes).toBe(false);
    expect(planIssues(saturday, new Map([["market", "Chợ phiên"]])).some(issue => issue.message.includes("Chợ phiên"))).toBe(true);
    const sunday = await planReferenceItinerary(source([day(1, ["market"])]), { startDate: "2027-01-03", transport: "CAR" }, deps);
    expect(sunday.checks.find(check => check.key === "OPENING_HOURS")?.status).toBe("PASS");
  });

  it("never lets a written duration undercut the verified minimum", async () => {
    const plan = await planReferenceItinerary(source([{ dayIndex: 1, startMinute: null, endMinute: null, stops: [{ destinationId: "town", plannedDurationMinutes: 10 }] }]), { startDate: "2027-01-02", transport: "CAR" }, deps);
    expect(plan.days[0]!.stops[0]!.visitDurationMinutes).toBe(30);
  });

  it("reads legacy explicit journey requirements cleanly for backward compatibility", () => {
    const requirement = referenceRequirement(source([day(1, ["cloud"], { startMinute: 300 })]), { startDate: "2027-01-02", transport: "CAR", journey: COMPLETE_JOURNEY_FIXTURE });
    expect(requirement.journey?.origin?.label).toBe("Hà Nội");
    expect(requirement.dayRhythm?.days).toEqual([{ day: 1, startMinute: 300 }]);
  });

  it("turns the scheduled plan into a valid Save proposal with the scheduler's clocks", async () => {
    const plan = await planReferenceItinerary(source([day(1, ["town", "pass"]), day(2, ["cloud"], { startMinute: 300 })]), { startDate: "2027-01-02", transport: "MOTORCYCLE" }, deps);
    const proposal = referencePlanToProposal(plan);
    expect(tripProposalSchema.safeParse(proposal).success).toBe(true);
    expect(proposal.days[1]!.visits[0]).toMatchObject({ destinationId: "cloud", order: 1 });
    expect(proposal.days[0]!.visits.map(visit => visit.startMinute)).toEqual(plan.days[0]!.stops.map(stop => stop.arrivalMinute));
  });
});

describe("ADR-64 system-scheduled way to Hà Giang (COACH & OWN_VEHICLE)", () => {
  const metric = (seconds: number, meters = seconds * 12) => ({
    status: "VERIFIED" as const, reason: null, durationSeconds: seconds, distanceMeters: meters, provider: "GOOGLE_MAPS" as const,
  });
  const timedDeps = (outboundSec: number, returnSec = outboundSec) => ({
    candidates: deps.candidates,
    routes: {
      route: async (pair: { from: { id: string }; to: { id: string } }) => ({
        status: "VERIFIED" as const, reason: null, durationSeconds: 1800, distanceMeters: 20_000, provider: "GOOGLE_MAPS" as const,
        fromDestinationId: pair.from.id, toDestinationId: pair.to.id,
      }),
      coordinateRoute: async (pair: { from: { latitude: number }; to: { latitude: number } }) => {
        // Outbound originates at home/hub (`pair.from`), Return terminates at home/hub (`pair.to`).
        const isOutbound = pair.from.latitude < 22.9;
        return metric(isOutbound ? outboundSec : returnSec);
      },
    },
  });

  it("COACH validates inside Hà Giang starting at HA_GIANG_CITY hub, counts round-trip Hà Nội bus tickets, and keeps fuel Hà Giang-only (T2, T5)", async () => {
    const plan = await planReferenceItinerary(
      source([day(1, ["town", "pass"]), day(2, ["cloud"], { startMinute: 300 })]),
      { startDate: "2027-01-02", transport: "CAR", wayToHaGiang: "COACH", origin: { ...ORIGIN_FIXTURES.confirmed, label: "Hà Nội" }, travelers: 2 },
      timedDeps(60 * 60, 120 * 60),
    );
    expect(plan.dayOffset).toBe(0);
    expect(plan.requirement.journey?.origin?.label).toContain("TP Hà Giang");
    expect(plan.coach?.outbound).toMatchObject({ departMinute: 1260, arriveMinute: 270 });
    expect(plan.coach?.return.nextMorning).toBe(false);
    expect(plan.coach?.return.departMinute).toBe(1140); // finishes early -> evening 19:00 coach
    const basis = referenceCostBasis(
      { durationDays: 2, days: [{ stops: [] }, { stops: [] }] } as never,
      plan,
    );
    const cost = estimateReferenceCost(basis, 2);
    const busLine = cost.lines.find(line => line.label.includes("Vé xe khách"));
    expect(busLine?.amount).toBe(325_000 * 2 * 2);
    expect(cost.lines.some(line => line.label.includes("Thuê"))).toBe(false);
    expect(cost.isIncomplete).toBeUndefined();
    const parsed = tripSaveRequestSchema.safeParse({ confirm: true, proposal: referencePlanToProposal(plan) });
    expect(parsed.success).toBe(true);
  });

  it("COACH keeps flexible late-night return inside Day N with advisory instead of adding +1 lodging night when arrival + 60m exceeds 22:00 (ADR-66)", async () => {
    expect(selectReturnCoachDeparture(21 * 60)).toMatchObject({ departMinute: 22 * 60, nextMorning: false });
    expect(selectReturnCoachDeparture(21 * 60 + 1)).toMatchObject({ departMinute: 22 * 60 + 30, nextMorning: false, label: "Đêm muộn 22:30" });
    // Day 1 finishes around 10:30 (`town` 1h + 30m + `pass` 20m); return leg of 720m puts hub arrival past 22:00 -> flexible late-night return without extra hotel night.
    const plan = await planReferenceItinerary(
      source([day(1, ["town", "pass"])]),
      { startDate: "2027-01-02", transport: "CAR", wayToHaGiang: "COACH", origin: { ...ORIGIN_FIXTURES.confirmed, label: "Hà Nội" }, travelers: 2 },
      timedDeps(60 * 60, 720 * 60),
    );
    expect(plan.coach?.return.nextMorning).toBe(false);
    expect(plan.coach?.return.lateReturnAdvisory).toBeTruthy();
    expect(plan.warnings?.some(w => w.code === "LATE_RETURN_ADVISORY")).toBe(true);
    const basis = referenceCostBasis({ durationDays: 1, days: [{ stops: [] }] } as never, plan);
    const cost = estimateReferenceCost(basis, 2);
    expect(cost.lines.find(l => l.category === "lodging")).toBeUndefined();
    expect(daySummaries(plan)[0]?.returnCoachLabel).toBeTruthy();
  });

  it("COACH outside Hà Nội marks coach fare missing ('chưa tính') without inventing numbers (T5)", async () => {
    const plan = await planReferenceItinerary(
      source([day(1, ["town"])]),
      { startDate: "2027-01-02", transport: "CAR", wayToHaGiang: "COACH", origin: { ...ORIGIN_FIXTURES.confirmed, label: "TP Vinh" }, travelers: 2 },
      timedDeps(60 * 60, 60 * 60),
    );
    const basis = referenceCostBasis({ durationDays: 1, days: [{ stops: [] }] } as never, plan);
    const cost = estimateReferenceCost(basis, 2);
    expect(cost.isIncomplete).toBe(true);
    expect(cost.lines.find(l => l.label.includes("Vé xe khách"))).toMatchObject({ amount: 0, basis: "chưa tính" });
  });

  it("OWN_VEHICLE far (> 4h) prepends OUTBOUND_ONLY day at 06:00, and adds RETURN_ONLY day at 07:00 if same-day return hits midnight (T3)", async () => {
    const near = await planReferenceItinerary(
      source([day(1, ["town"])]),
      { startDate: "2027-01-02", transport: "CAR", wayToHaGiang: "OWN_VEHICLE", origin: HA_GIANG_CITY_ORIGIN_FIXTURE },
      timedDeps(30 * 60, 30 * 60),
    );
    expect(near.dayOffset).toBe(0);
    expect(near.days).toHaveLength(1);
    expect(near.requirement.journey?.departureMinute).toBe(450); // 08:00 - 30m = 07:30

    const far = await planReferenceItinerary(
      source([day(1, ["town"])]),
      { startDate: "2027-01-02", transport: "CAR", wayToHaGiang: "OWN_VEHICLE", origin: { ...ORIGIN_FIXTURES.confirmed, label: "Hà Nội" } },
      // 360 min outbound (>240 => travel day before), 900 min return (past 24:00 => return day at 07:00)
      timedDeps(360 * 60, 900 * 60),
    );
    expect(far.dayOffset).toBe(1);
    expect(far.ownVehicle?.outboundTravelDayAdded).toBe(true);
    expect(far.ownVehicle?.returnTravelDayAdded).toBe(true);
    expect(far.days.map(d => d.journeyDayKind)).toEqual(["OUTBOUND_ONLY", "VISITS", "RETURN_ONLY"]);
    expect(far.requirement.journey?.departureMinute).toBe(360);
    expect(far.requirement.journey?.returnDepartureMinute).toBe(420);
    // 2026-12-02: a 15-hour return by car exceeds the 10-hour daily limit even on its own day, so it is reported, not passed.
    const travel = far.checks.find(c => c.key === "TRAVEL_TIME");
    expect(travel?.status).toBe("VIOLATION");
    expect(travel?.issues.map(issue => issue.code)).toContain("DRIVING_LEG_TOO_LONG");
  });
});

describe("DATA-02 day summary (spec S4)", () => {
  it("reports stops, first/last clock and the time left before 17:00 for each sample day", async () => {
    const plan = await planReferenceItinerary(source([day(1, ["town", "pass"]), day(2, ["cloud"], { startMinute: 300 })]), { startDate: "2027-01-04", transport: "MOTORCYCLE" }, deps);
    const rows = daySummaries(plan);
    expect(rows.map(row => row.day)).toEqual([1, 2]);
    for (const [index, row] of rows.entries()) {
      const stops = plan.days[index]!.stops;
      expect(row.stopCount).toBe(stops.length);
      expect(row.startMinute).toBe(stops[0]!.arrivalMinute);
      expect(row.endMinute).toBe(stops.at(-1)!.departureMinute);
      expect(row.idleBefore17Minutes).toBe(Math.max(0, 1020 - row.endMinute!));
    }
    expect(rows[1]!.startMinute).toBeLessThan(360);
  });

  it("gives no clock for an empty day and never a negative free time", () => {
    const stop = (arrivalMinute: number, departureMinute: number) => ({ arrivalMinute, departureMinute }) as never;
    const rows = daySummaries({ days: [
      { day: 1, date: "2027-01-04", stops: [] },
      { day: 2, date: "2027-01-05", stops: [stop(900, 1100)] },
    ] as never });
    expect(rows[0]).toMatchObject({ stopCount: 0, startMinute: null, endMinute: null, idleBefore17Minutes: null });
    expect(rows[1]).toMatchObject({ stopCount: 1, startMinute: 900, endMinute: 1100, idleBefore17Minutes: 0 });
  });
});
