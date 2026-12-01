import { describe, expect, it } from "vitest";
import { weekdays } from "../destination/destination-contract";
import { candidate } from "../trip-planner/__fixtures__/planner-fixtures";
import type { RouteProvider } from "../trip-planner/planner-routes";
import {
  missingOriginFields,
  resolveWayToHaGiang,
  tripJourneySchema,
} from "./trip-origin-contract";
import { referenceAdvisories } from "../reference-itinerary/reference-itinerary-extras";
import { COMPLETE_JOURNEY_FIXTURE, HA_GIANG_CITY_ORIGIN_FIXTURE, ORIGIN_FIXTURES } from "./trip-origin-fixtures";
import { planSystemScheduledJourney, selectReturnCoachDeparture } from "./system-scheduled-journey";

const openAllDay = weekdays.map(dayOfWeek => ({
  dayOfWeek,
  status: "OPEN" as const,
  intervals: [{ opensAtMinute: 300, closesAtMinute: 1200 }],
}));

const place = (id: string, lat = 23.1, lng = 105.05) =>
  candidate(id, { latitude: lat, longitude: lng, openingDays: openAllDay, suggestedDurationMinutes: 60, minimumDurationMinutes: 30 });

const metric = (seconds: number, meters = seconds * 12) => ({
  status: "VERIFIED" as const,
  reason: null,
  durationSeconds: seconds,
  distanceMeters: meters,
  provider: "GOOGLE_MAPS" as const,
});

function makeProvider(outboundSec: number, returnSec = outboundSec): RouteProvider {
  return {
    route: async pair => ({ ...metric(1800, 15_000), fromDestinationId: pair.from.id, toDestinationId: pair.to.id }),
    coordinateRoute: async pair => metric(pair.from.latitude < 22.9 ? outboundSec : returnSec),
  };
}

describe("ADR-64 trip-origin contract & backward compatibility", () => {
  it("reads old saved journeys lacking wayToHaGiang and defaults resolved way to COACH for new UIs", () => {
    const legacy = tripJourneySchema.parse(COMPLETE_JOURNEY_FIXTURE);
    expect(legacy).toEqual(COMPLETE_JOURNEY_FIXTURE);
    expect(legacy).not.toHaveProperty("wayToHaGiang");
    expect(resolveWayToHaGiang(legacy)).toBe("COACH");
    const withWay = tripJourneySchema.parse({ ...COMPLETE_JOURNEY_FIXTURE, wayToHaGiang: "OWN_VEHICLE" });
    expect(withWay.wayToHaGiang).toBe("OWN_VEHICLE");
  });

  it("checks only origin confirmation in missingOriginFields without asking for departure clocks", () => {
    expect(missingOriginFields(null)).toEqual(["origin"]);
    expect(missingOriginFields({ origin: ORIGIN_FIXTURES.unconfirmed, departureMinute: null, returnDepartureMinute: null })).toEqual(["originConfirmation"]);
    expect(missingOriginFields({ origin: ORIGIN_FIXTURES.confirmed, departureMinute: null, returnDepartureMinute: null })).toEqual([]);
  });
});

describe("ADR-64 / ADR-66 coach return selection boundaries", () => {
  it("picks 19:00 earliest evening coach when arriving well before 18:00", () => {
    expect(selectReturnCoachDeparture(17 * 60)).toMatchObject({ departMinute: 19 * 60, nextMorning: false, label: "Tối 19:00", lateReturnAdvisory: null });
    expect(selectReturnCoachDeparture(18 * 60)).toMatchObject({ departMinute: 19 * 60, nextMorning: false, label: "Tối 19:00", lateReturnAdvisory: null });
  });

  it("rounds evening slot cleanly after adding 60-minute buffer up to 22:00", () => {
    expect(selectReturnCoachDeparture(19 * 60 + 10)).toMatchObject({ departMinute: 20 * 60 + 30, nextMorning: false, label: "Tối 20:30", lateReturnAdvisory: null });
    expect(selectReturnCoachDeparture(21 * 60)).toMatchObject({ departMinute: 22 * 60, nextMorning: false, label: "Tối 22:00", lateReturnAdvisory: null });
  });

  it("keeps late return inside Day N with advisory instead of adding next-morning day when arrival + 60m exceeds 22:00 (ADR-66)", () => {
    const lateEvening = selectReturnCoachDeparture(21 * 60 + 1);
    expect(lateEvening).toMatchObject({
      departMinute: 22 * 60 + 30,
      nextMorning: false,
      departNextDay: false,
      spillsPastMidnight: false,
      spillsPast2Am: false,
      label: "Đêm muộn 22:30",
    });
    expect(lateEvening.lateReturnAdvisory).toContain("22:30");

    const pastMidnight = selectReturnCoachDeparture(24 * 60);
    expect(pastMidnight).toMatchObject({
      departMinute: 60,
      nextMorning: false,
      departNextDay: true,
      spillsPastMidnight: true,
      spillsPast2Am: false,
      label: "Rạng sáng hôm sau (01:00)",
    });
    expect(pastMidnight.lateReturnAdvisory).toContain("01:00");
  });

  it("returns null coach slot when hub arrival is missing or negative", () => {
    expect(selectReturnCoachDeparture(null).departMinute).toBeNull();
    expect(selectReturnCoachDeparture(-1).departMinute).toBeNull();
  });
});

describe("ADR-64 planSystemScheduledJourney", () => {
  it("schedules COACH from HA_GIANG_CITY hub without exceeding coach arrival prep window", async () => {
    const plan = await planSystemScheduledJourney({
      startDate: "2027-01-10",
      transport: "MOTORCYCLE",
      wayToHaGiang: "COACH",
      homeOrigin: { ...ORIGIN_FIXTURES.confirmed, label: "Hà Nội" },
      sourceDays: [{ dayIndex: 1, startMinute: null, endMinute: null, stops: [place("p1")] }],
      provider: makeProvider(45 * 60, 60 * 60),
    });
    expect(plan.dayOffset).toBe(0);
    expect(plan.requirement.journey?.departureMinute).toBe(435); // 08:00 - 45m = 07:15
    expect(plan.coach?.outbound).toMatchObject({ departDate: "2027-01-09", departMinute: 1260, arriveDate: "2027-01-10", arriveMinute: 270 });
    expect(plan.coach?.return).toMatchObject({ nextMorning: false, departMinute: 1140 });
    expect(plan.coach?.accessLeg.totalVnd).toBe(1_300_000);
  });

  it("clamps early hub departure after 04:30 coach arrival even when stop 1 drive is long", async () => {
    const plan = await planSystemScheduledJourney({
      startDate: "2027-01-10",
      transport: "CAR",
      wayToHaGiang: "COACH",
      homeOrigin: { ...ORIGIN_FIXTURES.confirmed, label: "Hà Nội" },
      sourceDays: [{ dayIndex: 1, startMinute: null, endMinute: null, stops: [place("p1")] }],
      provider: makeProvider(240 * 60, 60 * 60),
    });
    expect(plan.requirement.journey?.departureMinute).toBe(285); // 04:45 (04:30 arrival + 15m prep)
    expect(plan.days[0]?.stops[0]?.arrivalMinute).toBeGreaterThanOrEqual(480);
  });

  it("adds pre-sunrise warning via referenceAdvisories when near OWN_VEHICLE needs departure before dawn", async () => {
    const plan = await planSystemScheduledJourney({
      startDate: "2027-01-10",
      transport: "MOTORCYCLE",
      wayToHaGiang: "OWN_VEHICLE",
      homeOrigin: HA_GIANG_CITY_ORIGIN_FIXTURE,
      sourceDays: [{ dayIndex: 1, startMinute: 360, endMinute: null, stops: [place("p1")] }],
      provider: makeProvider(45 * 60, 45 * 60),
    });
    expect(plan.dayOffset).toBe(0);
    expect(plan.requirement.journey?.departureMinute).toBe(315); // 05:15 before winter sunrise
    const adv = referenceAdvisories(
      {
        days: [{ stops: [{ destinationId: "p1", name: "Điểm 1", facts: { latitude: 23.1, longitude: 105.05, isOutdoor: true, bestMonths: [], isMountainPass: false, ticketPrice: null } }] }],
      } as never,
      plan,
    );
    expect(adv.preSunriseDepartures?.length).toBeGreaterThan(0);
    expect(adv.preSunriseDepartures?.[0]?.departureTime).toBe("05:15");
  });
});
