import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import {
  FLIGHT_CORRIDORS,
  crawledFlightsCatalogSchema,
  getPreCrawlMonths,
  type CrawledFlightCorridor,
  type CrawledFlightsCatalog,
  type CrawledMonthlyCalendar,
  type FlightCorridorDefinition,
} from "./flights-contract";
import { fetchBestPriceMonthlyCalendar } from "./flights-monthly-calendar";
import { parseBestPriceFlightHtml } from "./flights-parser";

export type FlightSourceDefinition = {
  sourceKey: string;
  label: string;
  url: string;
  corridor: FlightCorridorDefinition;
};

export const FLIGHT_SOURCE_DEFINITIONS: readonly FlightSourceDefinition[] = FLIGHT_CORRIDORS.map(corridor => ({
  sourceKey: `flights-bestprice-${corridor.originCode.toLowerCase()}`,
  label: `BestPrice — ${corridor.originCity} (${corridor.originCode}) → Hà Nội (HAN)`,
  url: `https://www.bestprice.vn/ve-may-bay/${corridor.bestPriceSlug}`,
  corridor,
}));

export const FLIGHT_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] =
  FLIGHT_SOURCE_DEFINITIONS.map(s => ({
    sourceKey: s.sourceKey,
    kind: "FLIGHTS" as const,
    url: s.url,
    label: s.label,
    adapter: "bestprice-flights-html",
  }));

export type FlightCrawlRunResult = {
  catalog: CrawledFlightsCatalog;
  sourceAudit: CrawlerSourceAuditRow[];
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardSources: number;
};

export async function runFlightsCrawl(options: {
  fetcher?: PoliteFetcher;
  disabledSourceKeys?: ReadonlySet<string>;
  previousCatalog?: CrawledFlightsCatalog | null;
  /** Override target `YYYY-MM` months to pre-crawl (defaults to 60-day horizon from `now`). Pass `[]` to skip monthly calls in unit tests. */
  preCrawlMonths?: readonly string[];
  onEvent?: (event: FetcherLogEvent) => void;
  onProgress?: (completed: number, total: number, detail: string) => void;
  now?: () => Date;
} = {}): Promise<FlightCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const targetMonths = options.preCrawlMonths ?? getPreCrawlMonths(now());
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 2200, timeoutMs: 15_000, onEvent: options.onEvent });
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const totalSources = FLIGHT_SOURCE_DEFINITIONS.length;
  let completedSources = 0;
  const tick = (detail: string) => {
    completedSources += 1;
    options.onProgress?.(completedSources, totalSources, detail);
  };
  const previousBySource = new Map<string, CrawledFlightCorridor>();
  for (const corridor of options.previousCatalog?.corridors ?? []) {
    previousBySource.set(corridor.sourceKey, corridor);
  }

  const activeSources = FLIGHT_SOURCE_DEFINITIONS.filter(s => !disabled.has(s.sourceKey));
  const audit: CrawlerSourceAuditRow[] = [];
  const corridorsByCode = new Map<string, CrawledFlightCorridor>();
  let sourcesOk = 0;
  let sourcesBlocked = 0;
  let sourcesError = 0;
  let carriedForwardSources = 0;

  for (const s of FLIGHT_SOURCE_DEFINITIONS) {
    if (disabled.has(s.sourceKey)) {
      audit.push({
        sourceKey: s.sourceKey,
        kind: "FLIGHTS",
        url: s.url,
        label: s.label,
        adapter: "bestprice-flights-html",
        status: "DISABLED",
        httpStatus: null,
        fetchedAt: generatedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "Nguồn bị tắt bởi Admin (không giữ dữ liệu cũ).",
      });
      tick(`Bỏ qua nguồn đang tắt: ${s.label}`);
    }
  }

  await runParallelByDomain(activeSources, s => s.url, async source => {
    const res = await fetcher.fetchHtml(source.url, { accept: "text/html,application/xhtml+xml" });

    if (res.status === "OK") {
      const parsed = parseBestPriceFlightHtml({
        html: res.html,
        corridor: source.corridor,
        sourceKey: source.sourceKey,
        sourceUrl: source.url,
        fetchedAt: generatedAt,
      });
      if (parsed) {
        const prevCalendars = new Map<string, CrawledMonthlyCalendar>();
        for (const cal of previousBySource.get(source.sourceKey)?.monthlyCalendars ?? []) {
          prevCalendars.set(cal.yearMonth, cal);
        }
        const embeddedByMonth = new Map<string, CrawledMonthlyCalendar>();
        for (const cal of parsed.monthlyCalendars ?? []) {
          embeddedByMonth.set(cal.yearMonth, cal);
        }
        const monthlyCalendars: CrawledMonthlyCalendar[] = [];
        for (const yearMonth of targetMonths) {
          const embedded = embeddedByMonth.get(yearMonth);
          if (embedded && embedded.days.length >= 15) {
            monthlyCalendars.push(embedded);
            continue;
          }
          const monthRes = await fetchBestPriceMonthlyCalendar({
            fetcher,
            originCode: parsed.originCode,
            destinationCode: parsed.destinationCode,
            yearMonth,
            now,
          });
          if (monthRes) {
            monthlyCalendars.push(monthRes.calendar);
          } else if (embedded) {
            monthlyCalendars.push(embedded);
          } else {
            const carried = prevCalendars.get(yearMonth);
            if (carried) monthlyCalendars.push(carried);
          }
        }
        const totalCalendarDays = monthlyCalendars.reduce((sum, cal) => sum + cal.days.length, 0);
        const enriched: CrawledFlightCorridor = {
          ...parsed,
          monthlyCalendars,
        };
        corridorsByCode.set(enriched.originCode, enriched);
        sourcesOk += 1;
        audit.push({
          sourceKey: source.sourceKey,
          kind: "FLIGHTS",
          url: source.url,
          label: source.label,
          adapter: "bestprice-flights-html",
          status: "OK",
          httpStatus: res.httpStatus,
          fetchedAt: generatedAt,
          contentHash: res.contentHash,
          extractedCount: enriched.airlineFares.length,
          carriedForward: false,
          detail: `${enriched.originCode}→HAN: ${enriched.airlineFares.length} hãng, ${totalCalendarDays > 0 ? `${totalCalendarDays} ngày (${monthlyCalendars.map(c => c.yearMonth).join(", ")})` : `${enriched.calendarDailyFloors.length} ngày sàn`}`,
        });
        tick(`${enriched.originCode}→HAN: ${enriched.airlineFares.length} hãng (${monthlyCalendars.length} tháng)`);
        return;
      }
    }

    const isBlocked = res.status === "BLOCKED_BY_POLICY";
    if (isBlocked) sourcesBlocked += 1;
    else sourcesError += 1;

    const prev = previousBySource.get(source.sourceKey);
    if (prev) {
      corridorsByCode.set(prev.originCode, prev);
      carriedForwardSources += 1;
    }
    audit.push({
      sourceKey: source.sourceKey,
      kind: "FLIGHTS",
      url: source.url,
      label: source.label,
      adapter: "bestprice-flights-html",
      status: prev ? "CARRIED_FORWARD" : isBlocked ? "BLOCKED_BY_POLICY" : "ERROR",
      httpStatus: res.httpStatus,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: prev ? prev.airlineFares.length : 0,
      carriedForward: Boolean(prev),
      detail: (res.status === "OK"
        ? "Không trích xuất được bảng giá hãng từ HTML."
        : ("detail" in res && res.detail ? res.detail : res.status)).slice(0, 320),
    });
    tick(`${source.corridor.originCode}→HAN: ${prev ? "giữ bản trước" : isBlocked ? "bị chặn" : "lỗi"}`);
  });

  const corridors = FLIGHT_CORRIDORS
    .map(def => corridorsByCode.get(def.originCode))
    .filter((c): c is CrawledFlightCorridor => Boolean(c));

  const catalog = crawledFlightsCatalogSchema.parse({
    schemaVersion: 1,
    generatedAt,
    corridors,
    sources: audit,
  });

  return {
    catalog,
    sourceAudit: audit,
    sourcesTotal: activeSources.length,
    sourcesOk,
    sourcesBlocked,
    sourcesError,
    carriedForwardSources,
  };
}
