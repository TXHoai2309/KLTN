import { isValidCalendarDate } from "../trip-requirement/trip-requirement-contract";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import type { FlightLookup } from "./tripsage-serpapi-flights";
import {
  DESTINATION_AIRPORT_HAN,
  findEligibleDepartureAirport,
  type VietnamAirport,
} from "./vietnam-airports";

/**
 * ADR-66 §4 two-layer airport verification for far origins:
 *  Layer 1 (geographic): origin >= 350 km from Hà Nội AND nearest civil airport is non-northern (not HAN/HPH/VDO) within <= 120 km.
 *  Layer 2 (SerpApi `google_flights`): verifies actual flight route to HAN for the chosen dates using a bounded server-side cache
 *  so repeated previews (group size, vehicle changes) never re-query SerpApi.
 */
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 150;

type CachedFlightRoute =
  | {
      status: "AVAILABLE";
      cheapestRoundTripVnd: number | null;
      flightDurationMinutes: number | null;
      lookupDate: string;
    }
  | {
      status: "NO_RESULTS";
      lookupDate: string;
    };

const routeCache = new Map<string, { at: number; value: CachedFlightRoute }>();

export function clearAirportAvailabilityCache(): void {
  routeCache.clear();
}

export type AirportAvailabilityResult =
  | {
      canFly: true;
      status: "AVAILABLE" | "UNAVAILABLE";
      airport: VietnamAirport;
      distanceToAirportKm: number;
      distanceToHaNoiKm: number;
      cheapestRoundTripVnd: number | null;
      flightDurationMinutes: number | null;
      lookupDate: string;
      note: string | null;
    }
  | {
      canFly: false;
      status: "TOO_CLOSE_TO_HA_NOI" | "NEAR_NORTHERN_AIRPORT" | "NO_NEARBY_AIRPORT" | "NO_RESULTS";
      airport: VietnamAirport;
      distanceToAirportKm: number;
      distanceToHaNoiKm: number;
      note: string;
    };

export async function checkDepartureAirportAvailability(input: {
  origin: { latitude: number; longitude: number };
  departureDate: string;
  returnDate?: string | null;
  flightLookup?: FlightLookup | null;
  now?: () => Date;
  signal?: AbortSignal;
}): Promise<AirportAvailabilityResult> {
  const geo = findEligibleDepartureAirport(input.origin);
  if (!geo.eligible) {
    const note =
      geo.reason === "TOO_CLOSE_TO_HA_NOI" || geo.reason === "NEAR_NORTHERN_AIRPORT"
        ? "Nơi xuất phát thuộc khu vực miền Bắc / gần Hà Nội nên phù hợp đi xe khách hoặc tự đi xe hơn là máy bay."
        : `Chưa có sân bay dân dụng trong bán kính 120 km quanh nơi xuất phát (gần nhất là ${geo.nearestAirport.name}, cách khoảng ${Math.round(geo.distanceToAirportKm)} km) nên gợi ý đi tàu hỏa hoặc xe khách.`;
    return {
      canFly: false,
      status: geo.reason,
      airport: geo.nearestAirport,
      distanceToAirportKm: geo.distanceToAirportKm,
      distanceToHaNoiKm: geo.distanceToHaNoiKm,
      note,
    };
  }

  const nowFn = input.now ?? (() => new Date());
  const today = vietnamDateOf(nowFn());
  const validReturn = input.returnDate && isValidCalendarDate(input.returnDate) && input.returnDate >= input.departureDate
    ? input.returnDate
    : undefined;

  if (!input.flightLookup || !isValidCalendarDate(input.departureDate) || input.departureDate < today) {
    return {
      canFly: true,
      status: "UNAVAILABLE",
      airport: geo.airport,
      distanceToAirportKm: geo.distanceToAirportKm,
      distanceToHaNoiKm: geo.distanceToHaNoiKm,
      cheapestRoundTripVnd: null,
      flightDurationMinutes: null,
      lookupDate: today,
      note: "Chưa kiểm tra được chuyến bay thực tế lúc này — bấm liên kết bên dưới để xem trực tiếp.",
    };
  }

  const cacheKey = `${geo.airport.code}|${input.departureDate}|${validReturn ?? ""}`;
  const nowMs = nowFn().getTime();
  const cached = routeCache.get(cacheKey);
  if (cached && nowMs >= cached.at && nowMs - cached.at < CACHE_TTL_MS) {
    if (cached.value.status === "NO_RESULTS") {
      return {
        canFly: false,
        status: "NO_RESULTS",
        airport: geo.airport,
        distanceToAirportKm: geo.distanceToAirportKm,
        distanceToHaNoiKm: geo.distanceToHaNoiKm,
        note: `${geo.airport.name} (${geo.airport.code}) chưa có chuyến bay phù hợp tới Hà Nội (HAN) vào ngày đã chọn — gợi ý đi tàu hỏa hoặc xe khách.`,
      };
    }
    return {
      canFly: true,
      status: "AVAILABLE",
      airport: geo.airport,
      distanceToAirportKm: geo.distanceToAirportKm,
      distanceToHaNoiKm: geo.distanceToHaNoiKm,
      cheapestRoundTripVnd: cached.value.cheapestRoundTripVnd,
      flightDurationMinutes: cached.value.flightDurationMinutes,
      lookupDate: cached.value.lookupDate,
      note: null,
    };
  }

  try {
    const outcome = await input.flightLookup(
      {
        origin: geo.airport.code,
        destination: DESTINATION_AIRPORT_HAN,
        departureDate: input.departureDate,
        ...(validReturn ? { returnDate: validReturn } : {}),
        adults: 1,
        currency: "VND",
      },
      input.signal,
    );

    if (outcome.status === "NO_RESULTS") {
      if (routeCache.size >= CACHE_MAX_ENTRIES) {
        const oldest = routeCache.keys().next().value;
        if (oldest !== undefined) routeCache.delete(oldest);
      }
      routeCache.set(cacheKey, { at: nowMs, value: { status: "NO_RESULTS", lookupDate: today } });
      return {
        canFly: false,
        status: "NO_RESULTS",
        airport: geo.airport,
        distanceToAirportKm: geo.distanceToAirportKm,
        distanceToHaNoiKm: geo.distanceToHaNoiKm,
        note: `${geo.airport.name} (${geo.airport.code}) chưa có chuyến bay phù hợp tới Hà Nội (HAN) vào ngày đã chọn — gợi ý đi tàu hỏa hoặc xe khách.`,
      };
    }

    if (outcome.status === "RESULTS" && outcome.offers.length > 0) {
      const cheapest = outcome.offers[0]!;
      const rawTotal = Number(cheapest.price.total);
      const cheapestRoundTripVnd = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : null;
      const flightDurationMinutes =
        typeof cheapest.totalDurationMinutes === "number" && cheapest.totalDurationMinutes > 0
          ? cheapest.totalDurationMinutes
          : null;
      if (routeCache.size >= CACHE_MAX_ENTRIES) {
        const oldest = routeCache.keys().next().value;
        if (oldest !== undefined) routeCache.delete(oldest);
      }
      routeCache.set(cacheKey, {
        at: nowMs,
        value: { status: "AVAILABLE", cheapestRoundTripVnd, flightDurationMinutes, lookupDate: today },
      });
      return {
        canFly: true,
        status: "AVAILABLE",
        airport: geo.airport,
        distanceToAirportKm: geo.distanceToAirportKm,
        distanceToHaNoiKm: geo.distanceToHaNoiKm,
        cheapestRoundTripVnd,
        flightDurationMinutes,
        lookupDate: today,
        note: null,
      };
    }
  } catch {
    // Graceful fallback when provider errors/times out.
  }

  return {
    canFly: true,
    status: "UNAVAILABLE",
    airport: geo.airport,
    distanceToAirportKm: geo.distanceToAirportKm,
    distanceToHaNoiKm: geo.distanceToHaNoiKm,
    cheapestRoundTripVnd: null,
    flightDurationMinutes: null,
    lookupDate: today,
    note: "Chưa kiểm tra được chuyến bay thực tế lúc này — bấm liên kết bên dưới để xem trực tiếp.",
  };
}
