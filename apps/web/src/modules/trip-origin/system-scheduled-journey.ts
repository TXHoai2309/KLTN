import { validatePlannerDays } from "../trip-planner/planner-validator";
import { PLANNING_WINDOW } from "../trip-planner/planner-engine";
import { haversine } from "../trip-planner/planner-geography";
import type { PlannerCheck } from "../trip-planner/planner-contract";
import type { CoordinateRoutePair, RouteProvider } from "../trip-planner/planner-routes";
import {
  tripRequirementInputSchema,
  type TripPace,
  type TripRequirementInput,
  type TripTransport,
} from "../trip-requirement/trip-requirement-contract";
import {
  buildAccessLeg,
  corridorCoachClocks,
  matchCoachOperatorForCorridor,
  sameAccessPlace,
  type AccessLegBuildOptions,
  type FlightPriceOverride,
} from "../tripsage-chat/tripsage-access-leg";
import { TRIP_HUBS } from "../tripsage-chat/trip-hubs";
import {
  DESTINATION_AIRPORT_HAN,
  distanceToHaNoiKm,
  findEligibleDepartureAirport,
} from "../tripsage-chat/vietnam-airports";
import type { AirportAvailabilityResult } from "../tripsage-chat/airport-availability";
import { findNearestRailStation, resolveTransitProvince } from "../transit-catalog/transit-catalog-service";
import { driveWithRest, type RestMode } from "./rest-policy";
import { planJourney } from "./journey-planner";
import type { JourneyRoute } from "./journey-route-contract";
import {
  SYSTEM_SCHEDULED_DEFAULTS,
  haGiangCityHubOrigin,
  haNoiDefaultOrigin,
  isHubTransferWay,
  isNearHaGiangHub,
  type OriginSelection,
  type TripJourney,
  type WayToHaGiang,
} from "./trip-origin-contract";
export { isNearHaGiangHub };
import {
  minuteToHHMM,
  selectReturnCoachDeparture,
  type CoachLegSummary,
  type OwnVehicleLegSummary,
  type ReturnCoachSelection,
  type SystemPlannerWarning,
  type SystemScheduledPlanResult,
  type SystemScheduledSourceDay,
} from "./system-scheduled-contract";

export {
  minuteToHHMM,
  selectReturnCoachDeparture,
  type CoachLegSummary,
  type OwnVehicleLegSummary,
  type SystemPlannerWarning,
  type SystemScheduledPlanResult,
  type SystemScheduledSourceDay,
};

const DEFAULT_ROUTE_TIMEOUT_MS = 10_000;

function addIsoDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function buildWindowDays(sourceDays: readonly SystemScheduledSourceDay[], dayOffset: number) {
  return sourceDays
    .map((day, index) => ({
      day: index + 1 + dayOffset,
      ...(day.startMinute !== null ? { startMinute: day.startMinute } : {}),
      ...(day.endMinute !== null ? { endMinute: day.endMinute } : {}),
    }))
    .filter(item => item.startMinute !== undefined || item.endMinute !== undefined);
}

function buildRequirement(input: {
  startDate: string;
  transport: TripTransport;
  pace: TripPace;
  restMode?: RestMode;
  sourceDays: readonly SystemScheduledSourceDay[];
  dayOffset: number;
  returnDayAdded: boolean;
  journey: TripJourney;
}): TripRequirementInput {
  const days = buildWindowDays(input.sourceDays, input.dayOffset);
  return tripRequirementInputSchema.parse({
    startDate: input.startDate,
    durationDays: input.sourceDays.length + input.dayOffset + (input.returnDayAdded ? 1 : 0),
    transport: input.transport,
    pace: input.pace,
    journey: input.journey,
    ...(input.restMode ? { restMode: input.restMode } : {}),
    ...(days.length
      ? { dayRhythm: { lunchMinutes: 60, dayEndMinute: input.pace === "RELAXED" ? 1020 : 1080, days } }
      : {}),
  });
}

async function resolveCoordinateRoute(
  provider: RouteProvider,
  pair: CoordinateRoutePair,
  timeoutMs: number,
): Promise<JourneyRoute> {
  if (!provider.coordinateRoute) {
    return { status: "INSUFFICIENT_DATA", reason: "NOT_CONFIGURED", durationSeconds: null, distanceMeters: null, provider: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await provider.coordinateRoute(pair, controller.signal);
  } catch {
    return { status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", durationSeconds: null, distanceMeters: null, provider: null };
  } finally {
    clearTimeout(timer);
  }
}

function withCoordinateCache(provider: RouteProvider): RouteProvider {
  const transferCache = new Map<string, ReturnType<RouteProvider["route"]>>();
  const coordCache = new Map<string, Promise<JourneyRoute>>();
  return {
    route(pair, signal) {
      const key = `${pair.from.id}>${pair.to.id}:${pair.transport}`;
      if (!transferCache.has(key)) transferCache.set(key, provider.route(pair, signal));
      return transferCache.get(key)!;
    },
    ...(provider.coordinateRoute
      ? {
          coordinateRoute(pair, signal) {
            const key = `${pair.from.latitude.toFixed(6)},${pair.from.longitude.toFixed(6)}>${pair.to.latitude.toFixed(6)},${pair.to.longitude.toFixed(6)}:${pair.transport}`;
            if (!coordCache.has(key)) coordCache.set(key, provider.coordinateRoute!(pair, signal));
            return coordCache.get(key)!;
          },
        }
      : {}),
  };
}

/** Earliest departure from TP Hà Giang hub that reaches Day 1's first stop on time after the 04:30 sleeper coach. */
export async function computeCoachHubDepartMinute(input: {
  firstStop: { latitude: number; longitude: number } | null | undefined;
  day1TargetStart?: number | null;
  transport: TripTransport;
  provider: RouteProvider;
  timeoutMs?: number;
  /** ADR-65: hub arrival of the coach the traveler chose; defaults to the 04:30 sleeper coach. */
  coachArriveMinute?: number;
}): Promise<number> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const coachArrive = input.coachArriveMinute ?? SYSTEM_SCHEDULED_DEFAULTS.coachOutboundArriveMinute;
  const day1TargetStart = Math.max(input.day1TargetStart ?? PLANNING_WINDOW.startMinute, input.coachArriveMinute ?? 0);
  const earliestAfterCoach = day1TargetStart <= 315 ? coachArrive : coachArrive + 15;
  let hubDepartMinute = day1TargetStart <= 315
    ? coachArrive
    : Math.max(earliestAfterCoach, day1TargetStart - 60);

  if (input.firstStop) {
    const outbound = await resolveCoordinateRoute(
      input.provider,
      { from: haGiangCityHubOrigin(), to: input.firstStop, transport: input.transport },
      timeoutMs,
    );
    if (outbound.status === "VERIFIED" && outbound.durationSeconds != null) {
      const driveMinutes = Math.max(1, Math.ceil(outbound.durationSeconds / 60));
      const { restMinutes } = driveWithRest(outbound.durationSeconds, 0, input.transport);
      const totalOutbound = driveMinutes + restMinutes;
      const ideal = Math.floor((day1TargetStart - totalOutbound) / 5) * 5;
      hubDepartMinute = Math.max(earliestAfterCoach, ideal);
    }
  }
  return hubDepartMinute;
}

/**
 * ADR-66 §3: routes `from → TP Hà Giang hub` using CAR profile to obtain real road distance (km) and
 * realistic coach travel time for any Vietnamese province (instead of hardcoding Hà Nội's 7 h 30 min).
 */
export async function routeCoachRoadFromOrigin(input: {
  origin: { latitude: number; longitude: number };
  provider: RouteProvider;
  timeoutMs?: number;
}): Promise<{ distanceKm: number | null; durationMinutes: number }> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  if (isNearHaGiangHub(input.origin)) {
    return { distanceKm: 0, durationMinutes: 0 };
  }
  const hub = haGiangCityHubOrigin();
  const straightLineKm = haversine(input.origin, hub);
  const routed = await resolveCoordinateRoute(
    input.provider,
    { from: input.origin, to: hub, transport: "CAR" },
    timeoutMs,
  );
  if (routed.status === "VERIFIED" && routed.durationSeconds != null && routed.durationSeconds > 0) {
    const distanceKm =
      routed.distanceMeters != null && routed.distanceMeters > 0
        ? Math.max(1, Math.round(routed.distanceMeters / 1000))
        : null;
    // Physical sanity guard: road distance cannot be shorter than 85% of straight-line distance,
    // nor average > 120 km/h (30 s/km), preventing mock/stub short routes from breaking night-coach logic.
    const physicallySane =
      (distanceKm == null || distanceKm >= straightLineKm * 0.85) &&
      routed.durationSeconds >= straightLineKm * 30;
    if (physicallySane) {
      const carMinutes = Math.max(1, Math.ceil(routed.durationSeconds / 60));
      const rawCoachMinutes = Math.max(
        60,
        Math.round((carMinutes * SYSTEM_SCHEDULED_DEFAULTS.coachRoadDurationMultiplier) / 15) * 15,
      );
      // Hà Nội metro sleeper coaches (Mỹ Đình -> TP Hà Giang) include boarding & Tuyên Quang rest stop (~7h 30m).
      const coachMinutes =
        distanceToHaNoiKm(input.origin) <= 45
          ? Math.max(rawCoachMinutes, SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes)
          : rawCoachMinutes;
      return { distanceKm, durationMinutes: coachMinutes };
    }
  }
  return { distanceKm: null, durationMinutes: SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes };
}

/**
 * ADR-65 / ADR-66: the outbound coach for a traveler clock or system-scheduled night coach.
 * Uses routed province duration when available so non-Hà-Nội origins show realistic departure clocks.
 */
export function coachOutboundFor(
  chosenDepartMinute: number | null | undefined,
  durationMinutes = SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes,
): { departMinute: number; arriveMinute: number; overnight: boolean; durationMinutes: number } {
  const safeDuration = Math.max(60, Math.round(durationMinutes));
  if (chosenDepartMinute != null) {
    const overnight = chosenDepartMinute >= 18 * 60;
    const arrive = chosenDepartMinute + safeDuration;
    return { departMinute: chosenDepartMinute, arriveMinute: overnight ? arrive % 1440 : Math.min(arrive, 1439), overnight, durationMinutes: safeDuration };
  }
  // Nearby provinces (<= 4 h coach): early morning Day 1 coach arriving ~07:30 instead of overnight sleeper.
  if (safeDuration <= 240) {
    const departMinute = Math.max(5 * 60, Math.floor((450 - safeDuration) / 15) * 15);
    return { departMinute, arriveMinute: departMinute + safeDuration, overnight: false, durationMinutes: safeDuration };
  }
  // Standard overnight sleeper arriving ~04:30 at TP Hà Giang hub (450m → 21:00; 480m → 20:30).
  const targetArrive = SYSTEM_SCHEDULED_DEFAULTS.coachOutboundArriveMinute;
  const rawDepart = targetArrive - safeDuration;
  const stepped = Math.floor(rawDepart / 15) * 15;
  const departMinute = ((stepped % 1440) + 1440) % 1440;
  const arriveMinute = (departMinute + safeDuration) % 1440;
  return { departMinute, arriveMinute, overnight: true, durationMinutes: safeDuration };
}

type TransitCatalogOptions = Pick<AccessLegBuildOptions, "transitCatalog" | "transitExcludedKeys"> | null | undefined;

/** Crawled timetable of the coach a traveler takes: from their own province, or the Hà Nội ⇄ TP Hà Giang coach when via Hà Nội. */
export function homeCoachClocks(home: OriginSelection, viaHaNoi: boolean, direction: "outbound" | "return", transit?: TransitCatalogOptions): number[] {
  const provinceId = viaHaNoi ? "ha-noi" : resolveTransitProvince({ label: home.label, latitude: home.latitude, longitude: home.longitude })?.provinceId;
  return provinceId ? corridorCoachClocks(provinceId, direction, transit?.transitCatalog ?? undefined, transit?.transitExcludedKeys) : [];
}

/**
 * A real departure from the timetable: for a clock the traveler wants, the first coach at or after it (the day's last
 * one when it is later than all); without a wish, the coach nearest the system's own clock. Null without a timetable.
 */
export function timetableDeparture(clocks: readonly number[], wanted: number | null, systemMinute: number): number | null {
  if (!clocks.length) return null;
  if (wanted != null) return clocks.find(clock => clock >= wanted) ?? clocks.at(-1)!;
  const gap = (clock: number) => Math.min(Math.abs(clock - systemMinute), 1440 - Math.abs(clock - systemMinute));
  return clocks.reduce((best, clock) => (gap(clock) < gap(best) ? clock : best));
}

/** The outbound coach on the crawled timetable (`coachOutboundFor` keeps the estimate when no timetable is known). */
export function coachOutboundOnTimetable(clocks: readonly number[], wanted: number | null | undefined, durationMinutes?: number) {
  const real = timetableDeparture(clocks, wanted ?? null, coachOutboundFor(null, durationMinutes).departMinute);
  return coachOutboundFor(real ?? wanted, durationMinutes);
}

/**
 * The system's return coach moved onto the timetable: the first real coach at or after the planned clock that evening.
 * When the evening has none left, the late-night estimate and its advisory stay (ADR-66: never add a lodging night).
 * shortcut: a late return past the last listed coach is still an estimate; ask the owner before moving it to next morning.
 */
export function returnOnTimetable(clocks: readonly number[], selection: ReturnCoachSelection): ReturnCoachSelection {
  if (selection.departMinute == null || selection.departNextDay) return selection;
  const real = clocks.find(clock => clock >= selection.departMinute!);
  return real == null ? selection : chosenReturnCoach(real);
}

/**
 * ADR-65 / ADR-66: the return coach at the traveler's clock.
 * 05:00–11:59 means explicit next-morning coach (`nextMorning: true`);
 * 00:00–04:59 means late-night spillover (`departNextDay: true`, `nextMorning: false`).
 */
export function chosenReturnCoach(departMinute: number): ReturnCoachSelection {
  if (departMinute >= 5 * 60 && departMinute < 12 * 60) {
    return {
      departMinute,
      nextMorning: true,
      departNextDay: true,
      spillsPastMidnight: false,
      spillsPast2Am: false,
      label: `Sáng hôm sau (${minuteToHHMM(departMinute)})`,
      lateReturnAdvisory: null,
    };
  }
  if (departMinute < 5 * 60) {
    const clockText = minuteToHHMM(departMinute);
    const spillsPast2Am = departMinute > 120;
    return {
      departMinute,
      nextMorning: false,
      departNextDay: true,
      spillsPastMidnight: true,
      spillsPast2Am,
      label: `Rạng sáng hôm sau (${clockText})`,
      lateReturnAdvisory: spillsPast2Am
        ? `Chuyến xe về bạn chọn rơi vào ${clockText} rạng sáng hôm sau — dễ mệt và ít chuyến xe đêm, nhớ xác nhận trước với nhà xe.`
        : `Chuyến xe về dự kiến lúc ${clockText} rạng sáng hôm sau (giờ xe dự kiến, kiểm tra với nhà xe).`,
    };
  }
  return {
    departMinute,
    nextMorning: false,
    departNextDay: false,
    spillsPastMidnight: false,
    spillsPast2Am: false,
    label: `${departMinute >= 18 * 60 ? "Tối" : "Chiều"} ${minuteToHHMM(departMinute)}`,
    lateReturnAdvisory: null,
  };
}

export function estimateTrainToHaNoi(homeOrigin: OriginSelection): {
  durationMinutes: number;
  distanceKm: number;
  stationLabel: string;
} {
  const railMatch = findNearestRailStation({
    label: homeOrigin.label,
    latitude: homeOrigin.latitude,
    longitude: homeOrigin.longitude,
  });
  if (railMatch?.corridorToHaNoi) {
    const corridor = railMatch.corridorToHaNoi;
    const midpointMinutes = Math.round(((corridor.minDurationMinutes + corridor.maxDurationMinutes) / 2) / 15) * 15;
    const stationLabel = sameAccessPlace(corridor.stationName, homeOrigin.label)
      ? corridor.stationName
      : `${homeOrigin.label} (${corridor.stationName})`;
    return {
      durationMinutes: midpointMinutes,
      distanceKm: corridor.railDistanceKm,
      stationLabel,
    };
  }
  const straightKm = Math.max(100, distanceToHaNoiKm(homeOrigin));
  const railDistanceKm = Math.round(straightKm * 1.32);
  // Vietnam North-South railway averages ~54 km/h including stops (SGN→HN ~32h, DAD→HN ~15-16h, VII→HN ~6h).
  const durationMinutes = Math.max(180, Math.min(2400, Math.round(((railDistanceKm / 54) * 60) / 30) * 30));
  return { durationMinutes, distanceKm: railDistanceKm, stationLabel: homeOrigin.label };
}

/** Builds estimated coach / multi-modal AccessLeg + return schedule from TP Hà Giang hub arrival time. */
export function buildCoachReturnAndAccessLeg(input: {
  homeOrigin: OriginSelection;
  isSampleOrigin?: boolean;
  startDate: string;
  sightseeingDays: number;
  arrivalAtHubMinute: number | null;
  travelers?: number;
  /** ADR-65: coach clocks the traveler chose (estimated); unset keeps the system schedule. */
  chosenOutboundDepartMinute?: number | null;
  chosenReturnDepartMinute?: number | null;
  /** ADR-66 §3: routed road distance & estimated coach travel duration from origin to TP Hà Giang. */
  roadDistanceKm?: number | null;
  roadDurationMinutes?: number | null;
  /** ADR-66 §4: multi-modal far-origin options (`FLIGHT_COACH`, `TRAIN_COACH`). */
  wayToHaGiang?: "COACH" | "FLIGHT_COACH" | "TRAIN_COACH";
  flightCheck?: AirportAvailabilityResult | null;
  haNoiToHgRoad?: { distanceKm: number | null; durationMinutes: number } | null;
  /** Optional crawled catalog + requested/default carrier enrichment (coach operator, train code, airline). */
  carrierOptions?: Omit<AccessLegBuildOptions, "lateReturnAdvisory"> | null;
}): { coach: CoachLegSummary; accessLeg: ReturnType<typeof buildAccessLeg> } {
  const way = input.wayToHaGiang ?? "COACH";
  // Clocks come from the crawled timetable of the coach actually taken (own province, or Hà Nội when via Hà Nội).
  const coachClocks = (direction: "outbound" | "return") => homeCoachClocks(input.homeOrigin, way !== "COACH", direction, input.carrierOptions);
  const returnSelection = input.chosenReturnDepartMinute != null
    ? chosenReturnCoach(input.chosenReturnDepartMinute)
    : returnOnTimetable(coachClocks("return"), selectReturnCoachDeparture(input.arrivalAtHubMinute));
  const hnHgDuration = input.haNoiToHgRoad?.durationMinutes ?? SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes;
  const hnHgDistanceKm = input.haNoiToHgRoad?.distanceKm ?? null;
  const effectiveRoadDuration =
    way === "COACH"
      ? (input.roadDurationMinutes && input.roadDurationMinutes > 0
          ? input.roadDurationMinutes
          : SYSTEM_SCHEDULED_DEFAULTS.coachOutboundDurationMinutes)
      : hnHgDuration;
  const effectiveReturnRoadDuration =
    way === "COACH"
      ? (input.roadDurationMinutes && input.roadDurationMinutes > 0
          ? input.roadDurationMinutes
          : SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes)
      : (input.haNoiToHgRoad?.durationMinutes ?? SYSTEM_SCHEDULED_DEFAULTS.coachReturnDurationMinutes);
  const effectiveRoadDistanceKm = way === "COACH" ? (input.roadDistanceKm ?? null) : hnHgDistanceKm;

  const carrierOpts = input.carrierOptions ?? undefined;
  const coachFromLabel = way === "COACH" ? input.homeOrigin.label : "Hà Nội";
  const matchedCoachClockMinute = (() => {
    if (input.chosenOutboundDepartMinute != null) return null;
    if (!carrierOpts?.preferredCoachOperator && !carrierOpts?.autoFillDefaultCarrier) return null;
    const matched = matchCoachOperatorForCorridor({
      from: coachFromLabel,
      to: "TP Hà Giang",
      query: carrierOpts.preferredCoachOperator ?? null,
      direction: "outbound",
      clockPreference: "OVERNIGHT",
      catalog: carrierOpts.transitCatalog,
      excludedKeys: carrierOpts.transitExcludedKeys,
    });
    if (!matched?.recommendedClock) return null;
    const parts = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(matched.recommendedClock);
    if (!parts) return null;
    return Number(parts[1]) * 60 + Number(parts[2]);
  })();
  const outbound = coachOutboundOnTimetable(coachClocks("outbound"), input.chosenOutboundDepartMinute ?? matchedCoachClockMinute, effectiveRoadDuration);
  const lastSightseeingDate = addIsoDays(input.startDate, Math.max(0, input.sightseeingDays - 1));
  const returnDepartDate = returnSelection.departMinute != null
    ? (returnSelection.nextMorning || returnSelection.departNextDay)
      ? addIsoDays(lastSightseeingDate, 1)
      : lastSightseeingDate
    : null;
  const returnArriveDate = returnDepartDate && returnSelection.departMinute != null
    ? returnSelection.departMinute + effectiveReturnRoadDuration >= 1440
      ? addIsoDays(returnDepartDate, 1)
      : returnDepartDate
    : null;
  const returnArriveMinute = returnSelection.departMinute != null
    ? (returnSelection.departMinute + effectiveReturnRoadDuration) % 1440
    : null;

  const hubInfo = TRIP_HUBS.find(item => item.id === "HA_GIANG_CITY")!;
  const travelers = Math.max(1, input.travelers ?? 2);
  let accessLeg: ReturnType<typeof buildAccessLeg>;
  let multiModal: CoachLegSummary["multiModal"];

  if (way === "FLIGHT_COACH") {
    const geo = findEligibleDepartureAirport(input.homeOrigin);
    const airport = input.flightCheck?.airport ?? (geo.eligible ? geo.airport : geo.nearestAirport);
    const flightDuration =
      input.flightCheck?.canFly && input.flightCheck.flightDurationMinutes
        ? input.flightCheck.flightDurationMinutes
        : Math.max(70, Math.min(150, Math.round((distanceToHaNoiKm(input.homeOrigin) / 700) * 60 + 35)));
    const flightOutboundDepart = Math.max(6 * 60, outbound.departMinute - flightDuration - 150);
    const returnFlightDepart = returnArriveMinute != null
      ? (returnArriveMinute + 150) % 1440
      : 10 * 60;
    const flightOverride: FlightPriceOverride | null =
      input.flightCheck?.canFly && input.flightCheck.cheapestRoundTripVnd
        ? {
            totalVnd: input.flightCheck.cheapestRoundTripVnd,
            adults: 1,
            roundTrip: true,
            lookupDate: input.flightCheck.lookupDate,
            originAirport: airport.code,
          }
        : null;
    accessLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [
          {
            mode: "FLIGHT",
            from: `${input.homeOrigin.label} (${airport.code})`,
            to: `Sân bay Nội Bài (${DESTINATION_AIRPORT_HAN})`,
            departTime: minuteToHHMM(flightOutboundDepart),
            durationMinutes: flightDuration,
            priceVndPerPerson: 0,
            originAirport: airport.code,
            destinationAirport: DESTINATION_AIRPORT_HAN,
          },
          {
            mode: "SLEEPER_BUS",
            from: "Hà Nội",
            to: hubInfo.name,
            departTime: minuteToHHMM(outbound.departMinute),
            durationMinutes: hnHgDuration,
            priceVndPerPerson: 0,
            ...(hnHgDistanceKm ? { distanceKm: hnHgDistanceKm } : {}),
          },
        ],
        return: [
          {
            mode: "SLEEPER_BUS",
            from: hubInfo.name,
            to: "Hà Nội",
            ...(returnSelection.departMinute != null ? { departTime: minuteToHHMM(returnSelection.departMinute) } : {}),
            durationMinutes: effectiveReturnRoadDuration,
            priceVndPerPerson: 0,
            ...(hnHgDistanceKm ? { distanceKm: hnHgDistanceKm } : {}),
          },
          {
            mode: "FLIGHT",
            from: `Sân bay Nội Bài (${DESTINATION_AIRPORT_HAN})`,
            to: `${input.homeOrigin.label} (${airport.code})`,
            departTime: minuteToHHMM(returnFlightDepart),
            durationMinutes: flightDuration,
            priceVndPerPerson: 0,
            originAirport: DESTINATION_AIRPORT_HAN,
            destinationAirport: airport.code,
          },
        ],
      },
      input.homeOrigin.label,
      travelers,
      flightOverride,
      null,
      { ...carrierOpts, lateReturnAdvisory: returnSelection.lateReturnAdvisory, homePoint: input.homeOrigin },
    );
    multiModal = {
      kind: "FLIGHT_COACH",
      hubCity: "Hà Nội",
      airportCode: airport.code,
      airportName: airport.name,
      flightVerifiedStatus: input.flightCheck?.canFly
        ? input.flightCheck.status
        : input.flightCheck?.status === "NO_RESULTS"
          ? "NO_RESULTS"
          : "UNAVAILABLE",
      flightNote: input.flightCheck?.note ?? null,
    };
  } else if (way === "TRAIN_COACH") {
    const train = estimateTrainToHaNoi(input.homeOrigin);
    accessLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [
          {
            mode: "TRAIN",
            from: train.stationLabel,
            to: "Ga Hà Nội",
            durationMinutes: train.durationMinutes,
            priceVndPerPerson: 0,
            distanceKm: train.distanceKm,
          },
          {
            mode: "SLEEPER_BUS",
            from: "Hà Nội",
            to: hubInfo.name,
            departTime: minuteToHHMM(outbound.departMinute),
            durationMinutes: hnHgDuration,
            priceVndPerPerson: 0,
            ...(hnHgDistanceKm ? { distanceKm: hnHgDistanceKm } : {}),
          },
        ],
        return: [
          {
            mode: "SLEEPER_BUS",
            from: hubInfo.name,
            to: "Hà Nội",
            ...(returnSelection.departMinute != null ? { departTime: minuteToHHMM(returnSelection.departMinute) } : {}),
            durationMinutes: effectiveReturnRoadDuration,
            priceVndPerPerson: 0,
            ...(hnHgDistanceKm ? { distanceKm: hnHgDistanceKm } : {}),
          },
          {
            mode: "TRAIN",
            from: "Ga Hà Nội",
            to: train.stationLabel,
            durationMinutes: train.durationMinutes,
            priceVndPerPerson: 0,
            distanceKm: train.distanceKm,
          },
        ],
      },
      input.homeOrigin.label,
      travelers,
      null,
      null,
      { ...carrierOpts, lateReturnAdvisory: returnSelection.lateReturnAdvisory, homePoint: input.homeOrigin },
    );
    multiModal = {
      kind: "TRAIN_COACH",
      hubCity: "Hà Nội",
    };
  } else {
    accessLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [
          {
            mode: "SLEEPER_BUS",
            from: input.homeOrigin.label,
            to: hubInfo.name,
            departTime: minuteToHHMM(outbound.departMinute),
            durationMinutes: outbound.durationMinutes,
            priceVndPerPerson: 0,
            ...(effectiveRoadDistanceKm ? { distanceKm: effectiveRoadDistanceKm } : {}),
          },
        ],
        return: [
          {
            mode: "SLEEPER_BUS",
            from: hubInfo.name,
            to: input.homeOrigin.label,
            ...(returnSelection.departMinute != null ? { departTime: minuteToHHMM(returnSelection.departMinute) } : {}),
            durationMinutes: effectiveReturnRoadDuration,
            priceVndPerPerson: 0,
            ...(effectiveRoadDistanceKm ? { distanceKm: effectiveRoadDistanceKm } : {}),
          },
        ],
      },
      input.homeOrigin.label,
      travelers,
      null,
      null,
      { ...carrierOpts, lateReturnAdvisory: returnSelection.lateReturnAdvisory, homePoint: input.homeOrigin },
    );
  }

  return {
    coach: {
      homeLabel: input.homeOrigin.label,
      hubLabel: hubInfo.name,
      isSampleHaNoi: way === "COACH" && (Boolean(input.isSampleOrigin) || sameAccessPlace(input.homeOrigin.label, "Hà Nội")),
      outbound: {
        departDate: outbound.overnight ? addIsoDays(input.startDate, -1) : input.startDate,
        departMinute: outbound.departMinute,
        arriveDate: input.startDate,
        arriveMinute: outbound.arriveMinute,
        durationMinutes: outbound.durationMinutes,
        ...(effectiveRoadDistanceKm != null ? { distanceKm: effectiveRoadDistanceKm } : {}),
        isEstimate: true,
      },
      return: {
        arrivalAtHubMinute: input.arrivalAtHubMinute,
        departDate: returnDepartDate,
        departMinute: returnSelection.departMinute,
        arriveDate: returnArriveDate,
        arriveMinute: returnArriveMinute,
        durationMinutes: effectiveReturnRoadDuration,
        ...(effectiveRoadDistanceKm != null ? { distanceKm: effectiveRoadDistanceKm } : {}),
        nextMorning: returnSelection.nextMorning,
        departNextDay: returnSelection.departNextDay,
        spillsPastMidnight: returnSelection.spillsPastMidnight,
        spillsPast2Am: returnSelection.spillsPast2Am,
        lateReturnAdvisory: returnSelection.lateReturnAdvisory,
        label: returnSelection.label,
        isEstimate: true,
      },
      ...(multiModal ? { multiModal } : {}),
      accessLeg,
    },
    accessLeg,
  };
}

/** Computes own-vehicle departure clock and whether > 240 min drive+rest requires an OUTBOUND_ONLY day. */
export async function computeOwnVehicleOutboundPlan(input: {
  homeOrigin: OriginSelection;
  firstStop: { latitude: number; longitude: number } | null | undefined;
  day1TargetStart?: number | null;
  transport: TripTransport;
  provider: RouteProvider;
  timeoutMs?: number;
}): Promise<{
  departureMinute: number;
  outboundTravelDayAdded: boolean;
  outboundDurationMinutes: number | null;
  outboundTotalWithRest: number | null;
}> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const day1TargetStart = input.day1TargetStart ?? PLANNING_WINDOW.startMinute;
  let outboundDurationMinutes: number | null = null;
  let outboundTotalWithRest: number | null = null;
  let outboundTravelDayAdded = false;
  let departureMinute = Math.max(0, day1TargetStart - 60);

  if (input.firstStop) {
    const outbound = await resolveCoordinateRoute(
      input.provider,
      { from: input.homeOrigin, to: input.firstStop, transport: input.transport },
      timeoutMs,
    );
    if (outbound.status === "VERIFIED" && outbound.durationSeconds != null) {
      outboundDurationMinutes = Math.max(1, Math.ceil(outbound.durationSeconds / 60));
      const { restMinutes } = driveWithRest(outbound.durationSeconds, 0, input.transport);
      outboundTotalWithRest = outboundDurationMinutes + restMinutes;
      if (outboundTotalWithRest > SYSTEM_SCHEDULED_DEFAULTS.ownVehicleFarThresholdMinutes) {
        outboundTravelDayAdded = true;
        departureMinute = SYSTEM_SCHEDULED_DEFAULTS.ownVehicleOutboundDayDepartMinute;
      } else {
        departureMinute = Math.max(0, Math.floor((day1TargetStart - outboundTotalWithRest) / 5) * 5);
      }
    }
  }
  return { departureMinute, outboundTravelDayAdded, outboundDurationMinutes, outboundTotalWithRest };
}

/**
 * ADR-64 deterministic system scheduler:
 * - COACH: estimated overnight coach to TP Hà Giang hub (does NOT enter Validator); validated itinerary begins & ends at HA_GIANG_CITY.
 * - OWN_VEHICLE: measures driving + rest from home to Day 1 stop 1; prepends an OUTBOUND_ONLY day (06:00) if > 240 min and appends a RETURN_ONLY day (07:00) if same-day return would reach >= 24:00.
 */
export async function planSystemScheduledJourney(input: {
  startDate: string;
  transport: TripTransport;
  wayToHaGiang: WayToHaGiang;
  homeOrigin: OriginSelection;
  isSampleOrigin?: boolean;
  travelers?: number;
  pace?: TripPace;
  restMode?: RestMode;
  sourceDays: readonly SystemScheduledSourceDay[];
  provider: RouteProvider;
  routeTimeoutMs?: number;
  flightCheck?: AirportAvailabilityResult | null;
}): Promise<SystemScheduledPlanResult> {
  const timeoutMs = input.routeTimeoutMs ?? DEFAULT_ROUTE_TIMEOUT_MS;
  const cachedProvider = withCoordinateCache(input.provider);
  const pace = input.pace ?? "MODERATE";
  const stopDays = input.sourceDays.map(d => d.stops);
  const firstStop = input.sourceDays[0]?.stops[0];
  const day1TargetStart = input.sourceDays[0]?.startMinute ?? PLANNING_WINDOW.startMinute;

  if (isHubTransferWay(input.wayToHaGiang)) {
    const hub = haGiangCityHubOrigin();
    const isMultiModal = input.wayToHaGiang === "FLIGHT_COACH" || input.wayToHaGiang === "TRAIN_COACH";
    const [hubDepartMinute, roadToHg] = await Promise.all([
      computeCoachHubDepartMinute({
        firstStop,
        day1TargetStart,
        transport: input.transport,
        provider: cachedProvider,
        timeoutMs,
      }),
      routeCoachRoadFromOrigin({
        origin: isMultiModal ? haNoiDefaultOrigin() : input.homeOrigin,
        provider: cachedProvider,
        timeoutMs,
      }),
    ]);

    const requirement = buildRequirement({
      startDate: input.startDate,
      transport: input.transport,
      pace,
      restMode: input.restMode,
      sourceDays: input.sourceDays,
      dayOffset: 0,
      returnDayAdded: false,
      journey: {
        origin: hub,
        departureMinute: hubDepartMinute,
        returnDepartureMinute: null,
        wayToHaGiang: input.wayToHaGiang,
      },
    });
    const planned = await planJourney(requirement, stopDays, cachedProvider, timeoutMs, false);
    const { checks, stopStatuses } = validatePlannerDays(requirement, planned.days, stopDays.flat(), planned.travelOnlyDays);
    mergeTravelCheck(checks, planned.check);

    const returnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
    const arrivalAtHubMinute =
      returnLeg?.route.status === "VERIFIED" && returnLeg.endMinute != null ? returnLeg.endMinute : null;
    const { coach } = buildCoachReturnAndAccessLeg({
      homeOrigin: input.homeOrigin,
      isSampleOrigin: input.isSampleOrigin,
      startDate: input.startDate,
      sightseeingDays: input.sourceDays.length,
      arrivalAtHubMinute,
      travelers: input.travelers,
      wayToHaGiang: input.wayToHaGiang,
      ...(isMultiModal
        ? { haNoiToHgRoad: roadToHg, flightCheck: input.flightCheck ?? null }
        : { roadDistanceKm: roadToHg.distanceKm, roadDurationMinutes: roadToHg.durationMinutes }),
    });
    const warnings: SystemPlannerWarning[] = [...planned.warnings];
    if (coach.return.lateReturnAdvisory) {
      warnings.push({
        code: "LATE_RETURN_ADVISORY",
        day: planned.days.length,
        destinationId: null,
        message: coach.return.lateReturnAdvisory,
      });
    }

    return {
      wayToHaGiang: input.wayToHaGiang,
      homeOrigin: input.homeOrigin,
      requirement,
      days: planned.days,
      checks,
      stopStatuses,
      journeyPlan: planned.journeyPlan,
      travelOnlyDays: [...planned.travelOnlyDays],
      warnings,
      dayOffset: 0,
      coach,
      ownVehicle: null,
    };
  }

  // OWN_VEHICLE (T3): compute outbound duration, split into OUTBOUND_ONLY day if > 240 min, and add RETURN_ONLY if returning >= 24:00.
  const { departureMinute, outboundTravelDayAdded, outboundDurationMinutes } = await computeOwnVehicleOutboundPlan({
    homeOrigin: input.homeOrigin,
    firstStop,
    day1TargetStart,
    transport: input.transport,
    provider: cachedProvider,
    timeoutMs,
  });

  const dayOffset = outboundTravelDayAdded ? 1 : 0;
  const selectedNoRet = outboundTravelDayAdded ? [[], ...stopDays] : [...stopDays];
  const reqNoRet = buildRequirement({
    startDate: input.startDate,
    transport: input.transport,
    pace,
    restMode: input.restMode,
    sourceDays: input.sourceDays,
    dayOffset,
    returnDayAdded: false,
    journey: {
      origin: input.homeOrigin,
      departureMinute,
      returnDepartureMinute: null,
      wayToHaGiang: "OWN_VEHICLE",
    },
  });
  let planned = await planJourney(reqNoRet, selectedNoRet, cachedProvider, timeoutMs, false);
  let activeRequirement = reqNoRet;
  let returnTravelDayAdded = false;

  const firstReturnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
  if (
    firstReturnLeg?.route.status === "VERIFIED" &&
    firstReturnLeg.endMinute != null &&
    firstReturnLeg.endMinute >= 1440
  ) {
    returnTravelDayAdded = true;
    const selectedWithRet = [...selectedNoRet, []];
    const reqWithRet = buildRequirement({
      startDate: input.startDate,
      transport: input.transport,
      pace,
      restMode: input.restMode,
      sourceDays: input.sourceDays,
      dayOffset,
      returnDayAdded: true,
      journey: {
        origin: input.homeOrigin,
        departureMinute,
        returnDepartureMinute: SYSTEM_SCHEDULED_DEFAULTS.ownVehicleReturnDayDepartMinute,
        wayToHaGiang: "OWN_VEHICLE",
      },
    });
    planned = await planJourney(reqWithRet, selectedWithRet, cachedProvider, timeoutMs, false);
    activeRequirement = reqWithRet;
  }

  const finalReturnLeg = planned.journeyPlan.legs.find(leg => leg.kind === "RETURN");
  const returnDurationMinutes =
    finalReturnLeg?.route.status === "VERIFIED" && finalReturnLeg.route.durationSeconds != null
      ? Math.max(1, Math.ceil(finalReturnLeg.route.durationSeconds / 60))
      : null;

  const { checks, stopStatuses } = validatePlannerDays(
    activeRequirement,
    planned.days,
    stopDays.flat(),
    planned.travelOnlyDays,
  );
  mergeTravelCheck(checks, planned.check);

  return {
    wayToHaGiang: "OWN_VEHICLE",
    homeOrigin: input.homeOrigin,
    requirement: activeRequirement,
    days: planned.days,
    checks,
    stopStatuses,
    journeyPlan: planned.journeyPlan,
    travelOnlyDays: [...planned.travelOnlyDays],
    warnings: planned.warnings,
    dayOffset,
    coach: null,
    ownVehicle: {
      homeLabel: input.homeOrigin.label,
      outboundTravelDayAdded,
      returnTravelDayAdded,
      outboundDurationMinutes,
      returnDurationMinutes,
    },
  };
}

function mergeTravelCheck(checks: PlannerCheck[], journeyCheck: PlannerCheck) {
  const travel = checks.find(item => item.key === "TRAVEL_TIME");
  if (!travel) return;
  if (journeyCheck.status === "VIOLATION" || (travel.status === "PASS" && journeyCheck.status !== "PASS")) {
    travel.status = journeyCheck.status;
  }
  const seen = new Set(travel.issues.map(issue => `${issue.code}:${issue.day ?? ""}:${issue.destinationId ?? ""}`));
  for (const issue of journeyCheck.issues) {
    const key = `${issue.code}:${issue.day ?? ""}:${issue.destinationId ?? ""}`;
    if (!seen.has(key)) {
      travel.issues.push(issue);
      seen.add(key);
    }
  }
}
