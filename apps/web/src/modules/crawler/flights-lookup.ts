import type { FlightLookup, FlightOutcome } from "../tripsage-chat/tripsage-serpapi-flights";
import { readActiveCatalog } from "./crawler-cache";
import { formatVietnamDateDdMmYyyy } from "./crawler-contract";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_FLIGHTS_CATALOG } from "./crawled-flights-catalog.generated";
import {
  crawledFlightsCatalogSchema,
  type CrawledFlightCorridor,
} from "./flights-contract";

export type CrawledFlightFareTable = {
  originAirport: string;
  destinationAirport: string;
  originCity: string;
  durationMinutes: number | null;
  durationText: string | null;
  dailyFrequency: string | null;
  earliestDepartWindow?: string | null;
  latestDepartWindow?: string | null;
  airlines: Array<{
    airline: string;
    oneWayVnd: number | null;
    roundTripVnd: number | null;
  }>;
  dailyFloorsExclTax: Array<{
    dayOfMonth: number;
    baseFareVnd: number;
  }>;
  /** Strictly the lowest per-airline ALL-IN fare scaled by `adults` (NEVER tax-excluded calendar floor). */
  lowestAllInTotalVnd: number | null;
  crawledAt: string;
  isStale: boolean;
};

/**
 * Picks the lowest ALL-IN per-airline fare for the requested trip direction & traveler count.
 * Strictly ignores `calendarDailyFloors` (which are tax-excluded).
 */
export function computeLowestAllInFlightTotalVnd(
  corridor: CrawledFlightCorridor,
  roundTrip: boolean,
  adults: number,
): number | null {
  const group = Math.max(1, Math.round(adults));
  const perPersonCandidates = corridor.airlineFares
    .map(fare => {
      if (roundTrip) {
        if (fare.roundTripVnd != null) return fare.roundTripVnd;
        if (fare.oneWayVnd != null) return fare.oneWayVnd * 2;
        return null;
      }
      return fare.oneWayVnd;
    })
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (perPersonCandidates.length === 0) return null;
  return Math.min(...perPersonCandidates) * group;
}

/**
 * Zero-API `FlightLookup` backed by the active `FLIGHTS` DB `Catalog snapshot`
 * (falling back to the bundled 8-airport BestPrice snapshot).
 *
 * - Never fabricates flight numbers (`VN214`) or departure/arrival timestamps.
 * - Keeps tax-excluded monthly daily floors cleanly separated from all-in per-airline fares.
 * - Respects persistent Admin `Crawler exclusion` rules.
 */
export function createCrawledFlightLookup(options: {
  store?: (() => CrawlerStore | null) | CrawlerStore | null;
  fallbackSerpApi?: (() => FlightLookup | undefined) | null;
  now?: () => Date;
} = {}): FlightLookup {
  return async (query, signal): Promise<FlightOutcome> => {
    const origin = query.origin.trim().toUpperCase();
    const destination = query.destination.trim().toUpperCase();
    const isRoundTrip = Boolean(query.returnDate);
    const adults = Math.max(1, query.adults);

    if (destination !== "HAN") {
      const serpFallback = options.fallbackSerpApi?.();
      if (serpFallback) return serpFallback(query, signal);
      return { status: "NO_RESULTS" };
    }

    const resolvedStore =
      typeof options.store === "function" ? options.store() : (options.store ?? null);
    const active = await readActiveCatalog({
      kind: "FLIGHTS",
      store: resolvedStore,
      schema: crawledFlightsCatalogSchema,
      fallback: {
        data: CRAWLED_FLIGHTS_CATALOG,
        crawledAt: CRAWLED_FLIGHTS_CATALOG.generatedAt,
      },
      now: options.now,
    });

    const corridor = active.data.corridors.find(
      c => c.originCode === origin && !active.excludedKeys.has(c.itemKey),
    );
    if (!corridor || corridor.airlineFares.length === 0) {
      const serpFallback = options.fallbackSerpApi?.();
      if (serpFallback) return serpFallback(query, signal);
      return { status: "NO_RESULTS" };
    }

    const lowestAllInTotalVnd = computeLowestAllInFlightTotalVnd(corridor, isRoundTrip, adults);
    const perPersonFares = corridor.airlineFares
      .map(f => (isRoundTrip ? (f.roundTripVnd ?? (f.oneWayVnd ? f.oneWayVnd * 2 : null)) : f.oneWayVnd))
      .filter((v): v is number => v !== null);
    const typicalPriceRange =
      perPersonFares.length >= 2
        ? {
            min: String(Math.min(...perPersonFares) * adults),
            max: String(Math.max(...perPersonFares) * adults),
            currency: "VND",
          }
        : null;

    const fareTable: CrawledFlightFareTable = {
      originAirport: corridor.originCode,
      destinationAirport: corridor.destinationCode,
      originCity: corridor.originCity,
      durationMinutes: corridor.durationMinutes,
      durationText: corridor.durationText,
      dailyFrequency: corridor.dailyFrequency,
      earliestDepartWindow: corridor.earliestDepartWindow,
      latestDepartWindow: corridor.latestDepartWindow,
      airlines: corridor.airlineFares.map(f => ({
        airline: f.airline,
        oneWayVnd: f.oneWayVnd,
        roundTripVnd: f.roundTripVnd,
      })),
      dailyFloorsExclTax: corridor.calendarDailyFloors.map(d => ({
        dayOfMonth: d.dayOfMonth,
        baseFareVnd: d.baseFareVnd,
      })),
      lowestAllInTotalVnd,
      crawledAt: formatVietnamDateDdMmYyyy(active.crawledAt),
      isStale: active.staleness.isStale,
    };

    return {
      status: "RESULTS",
      offers: [],
      fareTable,
      roundTrip: isRoundTrip,
      typicalPriceRange,
      sourceMode: "CRAWLED",
    };
  };
}
