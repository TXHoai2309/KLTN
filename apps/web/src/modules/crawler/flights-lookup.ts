import type {
  CrawledFlightFareTableOutcome,
  CrawledSelectedDateFloor,
  FlightLookup,
  FlightOutcome,
} from "../tripsage-chat/tripsage-serpapi-flights";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { readActiveCatalog } from "./crawler-cache";
import { formatVietnamDateDdMmYyyy } from "./crawler-contract";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_FLIGHTS_CATALOG } from "./crawled-flights-catalog.generated";
import {
  FLIGHT_MONTH_CACHE_TTL_MS,
  crawledFlightsCatalogSchema,
  type CrawledDateFloor,
  type CrawledFlightCorridor,
  type CrawledMonthlyCalendar,
} from "./flights-contract";
import {
  fetchBestPriceMonthlyCalendar,
  isYearMonthWithinOnDemandWindow,
} from "./flights-monthly-calendar";

export type CrawledFlightFareTable = CrawledFlightFareTableOutcome;

export type OnDemandMonthFetcher = (input: {
  originCode: string;
  destinationCode: string;
  yearMonth: string;
  signal?: AbortSignal;
}) => Promise<{ calendar: CrawledMonthlyCalendar; sourceUrl: string } | null>;

type MemoryMonthEntry = {
  days: CrawledDateFloor[];
  expiresAtMs: number;
};

const MEMORY_CACHE_TTL_MS = 5 * 60 * 1000;
const ON_DEMAND_FETCH_TIMEOUT_MS = 4_500;

/**
 * Picks the lowest ALL-IN per-airline fare for the requested trip direction & traveler count.
 * Strictly ignores `calendarDailyFloors` and monthly day floors (which are tax-excluded).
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

function buildSelectedDateFloor(
  isoDate: string,
  days: readonly CrawledDateFloor[],
  source: "PRE_CRAWLED" | "ON_DEMAND_CACHED" | "ON_DEMAND_LIVE",
): CrawledSelectedDateFloor | null {
  const exact = days.find(d => d.date === isoDate);
  if (!exact) return null;
  const prices = days.map(d => d.baseFareVnd);
  return {
    date: exact.date,
    baseFareVnd: exact.baseFareVnd,
    airline: exact.airline ?? null,
    flightNumber: exact.flightNumber ?? null,
    monthMinVnd: prices.length > 0 ? Math.min(...prices) : null,
    monthMaxVnd: prices.length > 0 ? Math.max(...prices) : null,
    source,
    taxesIncluded: false,
  };
}

function isIsoDateString(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim());
}

/**
 * Hybrid Zero-API `FlightLookup`:
 * - Tier 1 (0–60 days): Instant read from the active `FLIGHTS` DB `Catalog snapshot`
 *   (pre-crawled daily at 06:00 VN covering >= 60 days ahead).
 * - Tier 2 (> 60 days, up to +11 months ahead, or return leg `HAN -> origin`):
 *   Checks 5-min in-memory cache -> 24h Neon DB `flight_month_fare_cache` -> singleflight
 *   on-demand BestPrice monthly JSON fetch (strict 4.5s timeout, persisted to DB after fetch).
 * - Never fabricates flight numbers or timestamps, and NEVER injects tax-excluded day floors
 *   into all-in `lowestAllInTotalVnd` cost estimates.
 */
export function createCrawledFlightLookup(options: {
  store?: (() => CrawlerStore | null) | CrawlerStore | null;
  fallbackSerpApi?: (() => FlightLookup | undefined) | null;
  allowOnDemandFetch?: boolean;
  monthFetcher?: OnDemandMonthFetcher;
  onDemandTimeoutMs?: number;
  now?: () => Date;
} = {}): FlightLookup {
  const nowFn = options.now ?? (() => new Date());
  const allowOnDemand =
    options.allowOnDemandFetch ?? (Boolean(options.monthFetcher) || process.env.VITEST !== "true");
  const timeoutMs = options.onDemandTimeoutMs ?? ON_DEMAND_FETCH_TIMEOUT_MS;

  // Per-instance short memory cache + singleflight dedup map (prevents stampedes across concurrent requests).
  const memoryCache = new Map<string, MemoryMonthEntry>();
  const inFlight = new Map<string, Promise<{ days: CrawledDateFloor[]; live: boolean } | null>>();

  const defaultMonthFetcher: OnDemandMonthFetcher = async ({ originCode, destinationCode, yearMonth, signal }) => {
    if (signal?.aborted) return null;
    const fetcher = new PoliteFetcher({ minDelayMs: 250, timeoutMs });
    return await fetchBestPriceMonthlyCalendar({
      fetcher,
      originCode,
      destinationCode,
      yearMonth,
      now: nowFn,
    });
  };
  const monthFetcher = options.monthFetcher ?? defaultMonthFetcher;

  async function resolveMonthCalendar(params: {
    originCode: string;
    destinationCode: string;
    yearMonth: string;
    preCrawledCalendars: readonly CrawledMonthlyCalendar[];
    store: CrawlerStore | null;
    signal?: AbortSignal;
  }): Promise<{ days: CrawledDateFloor[]; source: "PRE_CRAWLED" | "ON_DEMAND_CACHED" | "ON_DEMAND_LIVE" } | null> {
    const preHit = params.preCrawledCalendars.find(c => c.yearMonth === params.yearMonth);
    if (preHit && preHit.days.length > 0) {
      return { days: preHit.days, source: "PRE_CRAWLED" };
    }

    const currentNow = nowFn();
    if (!isYearMonthWithinOnDemandWindow(params.yearMonth, currentNow)) {
      return null;
    }

    const cacheKey = `${params.originCode}:${params.destinationCode}:${params.yearMonth}`;
    const memHit = memoryCache.get(cacheKey);
    if (memHit && memHit.expiresAtMs > currentNow.getTime()) {
      return { days: memHit.days, source: "ON_DEMAND_CACHED" };
    }

    // DB Cache check (fast single indexed lookup, no write lock)
    if (params.store?.getFlightMonthCache) {
      try {
        const dbHit = await params.store.getFlightMonthCache({
          originCode: params.originCode,
          destinationCode: params.destinationCode,
          yearMonth: params.yearMonth,
          now: currentNow,
        });
        if (dbHit && dbHit.days.length > 0) {
          memoryCache.set(cacheKey, {
            days: dbHit.days,
            expiresAtMs: Math.min(currentNow.getTime() + MEMORY_CACHE_TTL_MS, Date.parse(dbHit.expiresAt)),
          });
          return { days: dbHit.days, source: "ON_DEMAND_CACHED" };
        }
      } catch {
        // DB transient error — fall through cleanly.
      }
    }

    if (!allowOnDemand || params.signal?.aborted) {
      return null;
    }

    // Singleflight dedup: concurrent requests for the same (route, month) share 1 polite HTTP fetch.
    let pending = inFlight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const abortController = new AbortController();
        const timer = setTimeout(() => abortController.abort(), timeoutMs);
        const onParentAbort = () => abortController.abort();
        params.signal?.addEventListener("abort", onParentAbort, { once: true });
        try {
          const fetched = await Promise.race([
            monthFetcher({
              originCode: params.originCode,
              destinationCode: params.destinationCode,
              yearMonth: params.yearMonth,
              signal: abortController.signal,
            }),
            new Promise<null>(resolve => {
              setTimeout(() => resolve(null), timeoutMs);
            }),
          ]);
          if (!fetched || fetched.calendar.days.length === 0) return null;

          // Persist to Neon DB cache (24h TTL) AFTER HTTP fetch completes so no DB connection is held during network I/O.
          if (params.store?.upsertFlightMonthCache) {
            await params.store
              .upsertFlightMonthCache({
                originCode: params.originCode,
                destinationCode: params.destinationCode,
                yearMonth: params.yearMonth,
                days: fetched.calendar.days,
                sourceUrl: fetched.sourceUrl,
                fetchedAt: fetched.calendar.fetchedAt,
                ttlMs: FLIGHT_MONTH_CACHE_TTL_MS,
              })
              .catch(() => null);
          }
          memoryCache.set(cacheKey, {
            days: fetched.calendar.days,
            expiresAtMs: nowFn().getTime() + MEMORY_CACHE_TTL_MS,
          });
          return { days: fetched.calendar.days, live: true };
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
          params.signal?.removeEventListener("abort", onParentAbort);
          inFlight.delete(cacheKey);
        }
      })();
      inFlight.set(cacheKey, pending);
    }

    const result = await pending;
    if (!result) return null;
    return { days: result.days, source: result.live ? "ON_DEMAND_LIVE" : "ON_DEMAND_CACHED" };
  }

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
      now: nowFn,
    });

    const corridor = active.data.corridors.find(
      c => c.originCode === origin && !active.excludedKeys.has(c.itemKey),
    );
    if (!corridor || corridor.airlineFares.length === 0) {
      const serpFallback = options.fallbackSerpApi?.();
      if (serpFallback) return serpFallback(query, signal);
      return { status: "NO_RESULTS" };
    }

    const preCrawledCalendars = corridor.monthlyCalendars ?? [];
    const departDateIso = isIsoDateString(query.departureDate) ? query.departureDate.trim() : null;
    const returnDateIso = isIsoDateString(query.returnDate) ? query.returnDate.trim() : null;

    // Resolve departure month (Tier 1 pre-crawled 60d -> Tier 2 on-demand 24h DB cache)
    const [departMonthResolved, returnMonthResolved] = await Promise.all([
      departDateIso
        ? resolveMonthCalendar({
            originCode: corridor.originCode,
            destinationCode: corridor.destinationCode,
            yearMonth: departDateIso.slice(0, 7),
            preCrawledCalendars,
            store: resolvedStore,
            signal,
          })
        : Promise.resolve(null),
      returnDateIso
        ? resolveMonthCalendar({
            originCode: corridor.destinationCode,
            destinationCode: corridor.originCode,
            yearMonth: returnDateIso.slice(0, 7),
            preCrawledCalendars: [],
            store: resolvedStore,
            signal,
          })
        : Promise.resolve(null),
    ]);

    const selectedDepartDateFloor =
      departDateIso && departMonthResolved
        ? buildSelectedDateFloor(departDateIso, departMonthResolved.days, departMonthResolved.source)
        : null;
    const selectedReturnDateFloor =
      returnDateIso && returnMonthResolved
        ? buildSelectedDateFloor(returnDateIso, returnMonthResolved.days, returnMonthResolved.source)
        : null;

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

    const dailyFloorsExclTax =
      departMonthResolved && departMonthResolved.days.length > 0
        ? departMonthResolved.days.map(d => ({
            dayOfMonth: Number(d.date.slice(8, 10)),
            date: d.date,
            baseFareVnd: d.baseFareVnd,
            airline: d.airline ?? null,
          }))
        : corridor.calendarDailyFloors.map(f => ({
            dayOfMonth: f.dayOfMonth,
            baseFareVnd: f.baseFareVnd,
          }));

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
      dailyFloorsExclTax,
      selectedDepartDateFloor,
      selectedReturnDateFloor,
      preCrawledMonths: preCrawledCalendars.map(c => c.yearMonth),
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
