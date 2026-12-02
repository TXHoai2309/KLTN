import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TripsageAccessLegCard } from "@/components/tripsage-chat/tripsage-access-leg-card";
import { haGiangCityHubOrigin, missingJourneyFields } from "../trip-origin/trip-origin-contract";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { planningRequirement } from "./planner-access";
import { corridorCoachClocks } from "../tripsage-chat/tripsage-access-leg";
import { minuteToHHMM } from "../trip-origin/system-scheduled-contract";
import { returnOnTimetable, timetableDeparture } from "../trip-origin/system-scheduled-journey";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { candidates, referenceTime } from "./__fixtures__/planner-fixtures";
import { createPlannerService } from "./planner-service";
import type { RouteProvider } from "./planner-routes";

const DA_NANG = { label: "Cầu Rồng, Đà Nẵng", latitude: 16.0611, longitude: 108.2277, source: "MANUAL" as const, confirmed: true };
const HA_NOI = { label: "Định Công, Hà Nội", latitude: 20.9817, longitude: 105.8325, source: "MANUAL" as const, confirmed: true };
const requirement = (journey: unknown, transport: "CAR" | "MOTORCYCLE" = "MOTORCYCLE") =>
  tripRequirementInputSchema.parse({ startDate: "2030-03-12", durationDays: 3, transport, journey });
const noRoutes: RouteProvider = { route: vi.fn(), coordinateRoute: vi.fn() } as unknown as RouteProvider;

describe("system-scheduled clocks once the way to Hà Giang is chosen (ADR-64)", () => {
  it("does not ask for a departure clock when the way is chosen, but still does without it", () => {
    expect(missingJourneyFields({ origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" })).toEqual([]);
    expect(missingJourneyFields({ origin: HA_NOI, departureMinute: null, returnDepartureMinute: null })).toEqual(["departureMinute"]);
  });
});

describe("planningRequirement", () => {
  it("plans a coach trip from the TP Hà Giang hub, with a hub departure after the night coach", async () => {
    const planned = await planningRequirement(requirement({ origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" }), noRoutes);
    expect(planned.requirement.journey?.origin).toEqual(haGiangCityHubOrigin());
    expect(planned.requirement.journey?.departureMinute).toBeGreaterThanOrEqual(4 * 60 + 30);
    expect(planned.requirement.journey?.wayToHaGiang).toBe("COACH");
    expect(planned.requirement.transport).toBe("MOTORCYCLE");
    expect(planned.homeOrigin).toEqual(HA_NOI);
    expect(planned.way).toBe("COACH");
  });
  it("rents a motorbike in Hà Giang for every coach way, whatever the form sent", async () => {
    const planned = await planningRequirement(requirement({ origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "FLIGHT_COACH" }, "CAR"), noRoutes);
    expect(planned.requirement.transport).toBe("MOTORCYCLE");
    expect(planned.requirement.journey?.origin).toEqual(haGiangCityHubOrigin());
  });
  it("gives an own-vehicle trip without a chosen clock a deterministic early departure", async () => {
    const first = await planningRequirement(requirement({ origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" }, "CAR"), noRoutes);
    const second = await planningRequirement(requirement({ origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" }, "CAR"), noRoutes);
    expect(first.requirement.journey?.origin).toEqual(HA_NOI);
    expect(first.requirement.journey?.departureMinute).toBe(second.requirement.journey?.departureMinute);
    expect(first.requirement.journey?.departureMinute).toBeGreaterThanOrEqual(5 * 60);
    expect(first.requirement.journey?.departureMinute).toBeLessThanOrEqual(8 * 60);
  });
  it("keeps a clock the traveler chose", async () => {
    const planned = await planningRequirement(requirement({ origin: HA_NOI, departureMinute: 600, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE", travelerClocks: ["DEPARTURE"] }, "CAR"), noRoutes);
    expect(planned.requirement.journey?.departureMinute).toBe(600);
  });
  it("leaves a journey without a chosen way untouched", async () => {
    const input = requirement({ origin: HA_NOI, departureMinute: 360, returnDepartureMinute: null });
    const planned = await planningRequirement(input, noRoutes);
    expect(planned.requirement).toEqual(input);
    expect(planned.way).toBeNull();
  });
});

describe("form planner with a way to Hà Giang", () => {
  const routes: RouteProvider = {
    async route(pair) { return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: 1800, distanceMeters: 15_000, provider: "GOOGLE_MAPS" }; },
    async coordinateRoute(pair) {
      const far = Math.abs(pair.from.latitude - pair.to.latitude) > 1 || Math.abs(pair.from.longitude - pair.to.longitude) > 1;
      return { status: "VERIFIED", reason: null, durationSeconds: far ? 6 * 3600 : 1800, distanceMeters: far ? 300_000 : 15_000, provider: "GOOGLE_MAPS" };
    },
  };
  const service = () => createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes, now: () => referenceTime, id: () => "proposal-way" });

  it("plans a coach trip from TP Hà Giang on a rented motorbike and shows the estimated coach beside it", async () => {
    const result = await service().propose("owner", "way-coach-001", { startDate: "2027-01-03", durationDays: 2, transport: "CAR", journey: { origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" } });
    expect(result.requirement.journey?.origin).toEqual(haGiangCityHubOrigin());
    expect(result.requirement.transport).toBe("MOTORCYCLE");
    expect(result.accessLeg).toBeDefined();
    expect(result.journeyPlan?.legs.every(leg => (leg.route.durationSeconds ?? 0) < 2 * 3600)).toBe(true);
  });
  it("takes the first coach on the crawled timetable at or after the clock chosen on the form, and starts Day 1 after it", async () => {
    const outClocks = corridorCoachClocks("ha-noi", "outbound"), backClocks = corridorCoachClocks("ha-noi", "return");
    const firstAfter3 = outClocks.find(clock => clock >= 3 * 60)!;
    const result = await service().propose("owner", "way-coach-0300", { startDate: "2027-01-03", durationDays: 2, transport: "MOTORCYCLE", journey: { origin: HA_NOI, departureMinute: 3 * 60, returnDepartureMinute: null, wayToHaGiang: "COACH", travelerClocks: ["DEPARTURE"] } });
    const coach = result.accessLeg!.outbound[0]!;
    // No coach leaves at 03:00: the earliest real one after it (05:50 in the 02/12 crawl).
    expect(coach).toMatchObject({ mode: "SLEEPER_BUS", departTime: minuteToHHMM(firstAfter3) });
    expect(result.requirement.journey!.departureMinute).toBeGreaterThan(firstAfter3 + coach.durationMinutes);
    const system = await service().propose("owner", "way-coach-sys", { startDate: "2027-01-03", durationDays: 2, transport: "MOTORCYCLE", journey: { origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" } });
    // The system's night coach and return coach are real departures too.
    expect(outClocks.map(minuteToHHMM)).toContain(system.accessLeg!.outbound[0]!.departTime);
    expect(backClocks.map(minuteToHHMM)).toContain(system.accessLeg!.return[0]!.departTime);
  });
  it("picks timetable clocks: first at or after a wish, nearest to the system clock; a late return past the last coach stays", () => {
    expect(timetableDeparture([350, 420, 1260, 1320], 180, 1260)).toBe(350);
    expect(timetableDeparture([350, 420, 1260, 1320], 1400, 1260)).toBe(1320);
    expect(timetableDeparture([350, 420, 1260, 1320], null, 1275)).toBe(1260);
    expect(timetableDeparture([], 180, 1260)).toBeNull();
    const late = { departMinute: 1350, nextMorning: false, departNextDay: false, spillsPastMidnight: false, spillsPast2Am: false, label: "Đêm muộn 22:30", lateReturnAdvisory: "x" };
    // Past the last listed coach (22:00): the late-night estimate and advisory stay, no extra lodging night (ADR-66).
    expect(returnOnTimetable([360, 1140, 1320], late)).toBe(late);
    // An evening clock that does not run moves to the next real coach.
    expect(returnOnTimetable([360, 1140, 1320], { ...late, departMinute: 1170, label: "Tối 19:30", lateReturnAdvisory: null })).toMatchObject({ departMinute: 1320, nextMorning: false });
    expect(returnOnTimetable([360, 1140, 1320], { ...late, departMinute: 1140, label: "Tối 19:00", lateReturnAdvisory: null })).toMatchObject({ departMinute: 1140, nextMorning: false });
    expect(returnOnTimetable([], late)).toBe(late);
  });
  it("adds no estimated access leg when the traveler drives from home", async () => {
    const result = await service().propose("owner", "way-own-0001", { startDate: "2027-01-03", durationDays: 2, transport: "CAR", journey: { origin: HA_NOI, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" } });
    expect(result.requirement.journey?.origin).toEqual(HA_NOI);
    expect(result.requirement.journey?.departureMinute).not.toBeNull();
    expect(result.accessLeg).toBeUndefined();
  });
});

describe("đợt B: máy bay/tàu ra Hà Nội rồi thuê xe tự lái lên Hà Giang", () => {
  const routes: RouteProvider = {
    async route(pair) { return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: 1800, distanceMeters: 15_000, provider: "GOOGLE_MAPS" }; },
    async coordinateRoute(pair) {
      const far = Math.abs(pair.from.latitude - pair.to.latitude) > 1 || Math.abs(pair.from.longitude - pair.to.longitude) > 1;
      return { status: "VERIFIED", reason: null, durationSeconds: far ? 6 * 3600 : 1800, distanceMeters: far ? 300_000 : 15_000, provider: "GOOGLE_MAPS" };
    },
  };
  const rental = (way: "FLIGHT_COACH" | "TRAIN_COACH", extra: object = {}) => ({ origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: way, rentInHaNoi: true, ...extra });

  it("plans from Hà Nội on the vehicle the traveler rents there, as an own-vehicle trip", async () => {
    for (const transport of ["CAR", "MOTORCYCLE"] as const) {
      const planned = await planningRequirement(requirement(rental("FLIGHT_COACH"), transport), noRoutes);
      expect(planned.requirement.transport).toBe(transport);
      expect(planned.requirement.journey).toEqual({ origin: hubOrigin("HA_NOI"), departureMinute: 6 * 60, returnDepartureMinute: null, wayToHaGiang: "OWN_VEHICLE" });
      expect(planned).toMatchObject({ homeOrigin: DA_NANG, way: "FLIGHT_COACH", rentInHaNoi: true });
    }
  });
  it("keeps a departure clock the traveler chose for the drive from Hà Nội", async () => {
    const planned = await planningRequirement(requirement(rental("TRAIN_COACH", { departureMinute: 300, travelerClocks: ["DEPARTURE"] }), "CAR"), noRoutes);
    expect(planned.requirement.journey).toMatchObject({ origin: hubOrigin("HA_NOI"), departureMinute: 300, travelerClocks: ["DEPARTURE"], wayToHaGiang: "OWN_VEHICLE" });
  });
  it("estimates the trip to the rental point in Hà Nội: to the airport or station, the flight or train, then to Mỹ Đình", async () => {
    const service = createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes, now: () => referenceTime, id: () => "proposal-rent" });
    const flight = await service.propose("owner", "way-rent-flight", { startDate: "2027-01-03", durationDays: 3, transport: "CAR", journey: rental("FLIGHT_COACH") });
    expect(flight.requirement.journey?.origin).toEqual(hubOrigin("HA_NOI"));
    expect(flight.accessLeg?.outbound.map(segment => segment.mode)).toEqual(["SHUTTLE", "FLIGHT", "SHUTTLE"]);
    expect(flight.accessLeg?.outbound[0]).toMatchObject({ from: DA_NANG.label, to: "Sân bay Đà Nẵng (DAD)" });
    expect(flight.accessLeg?.outbound.at(-1)?.to).toBe(hubOrigin("HA_NOI").label);
    expect(flight.accessLeg?.return.map(segment => segment.mode)).toEqual(["SHUTTLE", "FLIGHT", "SHUTTLE"]);
    const train = await service.propose("owner", "way-rent-train", { startDate: "2027-01-03", durationDays: 3, transport: "MOTORCYCLE", journey: rental("TRAIN_COACH") });
    expect(train.accessLeg?.outbound.map(segment => segment.mode)).toEqual(["SHUTTLE", "TRAIN", "SHUTTLE"]);
    expect(train.accessLeg?.outbound[1]).toMatchObject({ from: "Ga Đà Nẵng", to: "Ga Hà Nội" });
  });
});

describe("far origins reach Hà Giang through Hà Nội (2026-12-02)", () => {
  const routes: RouteProvider = {
    async route(pair) { return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: 1800, distanceMeters: 15_000, provider: "GOOGLE_MAPS" }; },
    async coordinateRoute() { return { status: "VERIFIED", reason: null, durationSeconds: 6 * 3600, distanceMeters: 300_000, provider: "GOOGLE_MAPS" }; },
  };
  const service = () => createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes, now: () => referenceTime, id: () => "proposal-far" });
  const far = (way: "COACH" | "FLIGHT_COACH" | "TRAIN_COACH") => ({ startDate: "2027-01-03", durationDays: 3, transport: "MOTORCYCLE" as const, companions: { type: "SOLO" as const, groupSize: 1 }, journey: { origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: way } });

  it("takes a coach to Hà Nội, then the night coach to TP Hà Giang, never one 24-hour coach", async () => {
    const leg = (await service().propose("owner", "far-coach-01", far("COACH"))).accessLeg!;
    expect(leg.outbound.map(segment => segment.mode)).toEqual(["SHUTTLE", "SLEEPER_BUS", "SLEEPER_BUS"]);
    expect(leg.outbound[1]).toMatchObject({ to: "Hà Nội" });
    expect(leg.outbound[2]).toMatchObject({ from: hubOrigin("HA_NOI").label, departTime: "21:00" });
    expect(leg.return.map(segment => segment.mode)).toEqual(["SLEEPER_BUS", "SLEEPER_BUS", "SHUTTLE"]);
    expect(leg.return.at(-1)?.to).toBe(DA_NANG.label);
    expect(leg.travelers).toBe(1);
  });
  it("goes to the airport or station first, then to Mỹ Đình for the night coach", async () => {
    const flight = (await service().propose("owner", "far-flight-1", far("FLIGHT_COACH"))).accessLeg!;
    expect(flight.outbound.map(segment => segment.mode)).toEqual(["SHUTTLE", "FLIGHT", "SHUTTLE", "SLEEPER_BUS"]);
    expect(flight.outbound[1]).toMatchObject({ from: "Sân bay Đà Nẵng (DAD)", to: "Sân bay Hà Nội (HAN)", originAirport: "DAD" });
    const train = (await service().propose("owner", "far-train-01", far("TRAIN_COACH"))).accessLeg!;
    expect(train.outbound.map(segment => segment.mode)).toEqual(["SHUTTLE", "TRAIN", "SHUTTLE", "SLEEPER_BUS"]);
    expect(train.outbound[0]).toMatchObject({ from: DA_NANG.label, to: "Ga Đà Nẵng" });
  });
  it("leaves transfers self-paid: not in the total, not a missing price, labelled 'tự túc'", async () => {
    const leg = (await service().propose("owner", "far-flight-2", far("FLIGHT_COACH"))).accessLeg!;
    const missing = leg.missingPriceSegments ?? [];
    for (const segment of [...leg.outbound, ...leg.return].filter(segment => segment.mode === "SHUTTLE")) {
      expect(missing.some(label => label.includes(segment.from) && label.includes(segment.to))).toBe(false);
    }
    const coach = leg.outbound.find(segment => segment.mode === "SLEEPER_BUS")!;
    expect(leg.totalVnd).toBe(coach.priceVndPerPerson * 2 * leg.travelers); // only the priced night coaches, both ways
    const html = renderToStaticMarkup(createElement(TripsageAccessLegCard, { leg }));
    expect(html).toContain("tự túc, không tính vào chi phí");
  });
  it("keeps the direct night coach for a traveler near Hà Nội", async () => {
    const leg = (await service().propose("owner", "near-coach-1", { ...far("COACH"), journey: { ...far("COACH").journey, origin: HA_NOI } })).accessLeg!;
    expect(leg.outbound.map(segment => segment.mode)).toEqual(["SLEEPER_BUS"]);
  });
});
