import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import {
  FLIGHT_CORRIDORS,
  crawledFlightsCatalogSchema,
  type CrawledFlightCorridor,
  type CrawledFlightsCatalog,
  type FlightCorridorDefinition,
} from "./flights-contract";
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
  onEvent?: (event: FetcherLogEvent) => void;
  onProgress?: (completed: number, total: number, detail: string) => void;
  now?: () => Date;
} = {}): Promise<FlightCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: options.onEvent });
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
        corridorsByCode.set(parsed.originCode, parsed);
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
          extractedCount: parsed.airlineFares.length,
          carriedForward: false,
          detail: `${parsed.originCode}→HAN: ${parsed.airlineFares.length} hãng, ${parsed.calendarDailyFloors.length} ngày sàn`,
        });
        tick(`${parsed.originCode}→HAN: ${parsed.airlineFares.length} hãng`);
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
