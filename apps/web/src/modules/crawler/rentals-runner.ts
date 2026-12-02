import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import type { HaGiangClusterId } from "./ha-giang-clusters";
import {
  crawledRentalsCatalogSchema,
  type CrawledRentalItem,
  type CrawledRentalKind,
  type CrawledRentalsCatalog,
} from "./rentals-contract";
import { parseRentalsListicleHtml } from "./rentals-parser";

export type RentalSourceDefinition = {
  sourceKey: string;
  label: string;
  url: string;
  defaultClusterId: HaGiangClusterId;
  defaultKind?: CrawledRentalKind;
};

export const RENTAL_SOURCE_DEFINITIONS: readonly RentalSourceDefinition[] = [
  {
    sourceKey: "rentals-motogo-tp-ha-giang",
    label: "MOTOGO — Thuê xe máy TP Hà Giang (có chỗ nghỉ sớm)",
    url: "https://motogo.vn/thue-xe-may-ha-giang/",
    defaultClusterId: "tp-ha-giang",
    defaultKind: "MOTORBIKE",
  },
  {
    sourceKey: "rentals-motogo-dong-van",
    label: "MOTOGO — Thuê xe máy tại Đồng Văn",
    url: "https://motogo.vn/thue-xe-may-dong-van/",
    defaultClusterId: "dong-van",
    defaultKind: "MOTORBIKE",
  },
];

export const RENTALS_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] =
  RENTAL_SOURCE_DEFINITIONS.map(s => ({
    sourceKey: s.sourceKey,
    kind: "RENTALS" as const,
    url: s.url,
    label: s.label,
    adapter: "vi-rentals-listicle",
  }));

export type RentalsCrawlRunResult = {
  catalog: CrawledRentalsCatalog;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardSources: number;
};

export async function runRentalsCrawl(options: {
  fetcher?: PoliteFetcher;
  disabledSourceKeys?: ReadonlySet<string>;
  previousCatalog?: CrawledRentalsCatalog | null;
  onEvent?: (event: FetcherLogEvent) => void;
  onProgress?: (completed: number, total: number, detail: string) => void;
  now?: () => Date;
} = {}): Promise<RentalsCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: options.onEvent });
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const totalSources = RENTAL_SOURCE_DEFINITIONS.length;
  let completedSources = 0;
  const tick = (detail: string) => {
    completedSources += 1;
    options.onProgress?.(completedSources, totalSources, detail);
  };

  const prevBySource = new Map<string, CrawledRentalItem[]>();
  for (const item of options.previousCatalog?.items ?? []) {
    const arr = prevBySource.get(item.sourceKey) ?? [];
    arr.push(item);
    prevBySource.set(item.sourceKey, arr);
  }

  const activeSources = RENTAL_SOURCE_DEFINITIONS.filter(s => !disabled.has(s.sourceKey));
  const audit: CrawlerSourceAuditRow[] = [];
  const itemsByKey = new Map<string, CrawledRentalItem>();
  let sourcesOk = 0;
  let sourcesBlocked = 0;
  let sourcesError = 0;
  let carriedForwardSources = 0;

  for (const s of RENTAL_SOURCE_DEFINITIONS) {
    if (disabled.has(s.sourceKey)) {
      audit.push({
        sourceKey: s.sourceKey,
        kind: "RENTALS",
        url: s.url,
        label: s.label,
        adapter: "vi-rentals-listicle",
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

  const mergeItem = (item: CrawledRentalItem) => {
    const existing = itemsByKey.get(item.itemKey);
    if (!existing) {
      itemsByKey.set(item.itemKey, item);
      return;
    }
    itemsByKey.set(item.itemKey, {
      ...existing,
      address: existing.address ?? item.address,
      phone: existing.phone ?? item.phone,
      openingHours: existing.openingHours ?? item.openingHours ?? null,
      minVndPerDay: existing.minVndPerDay ?? item.minVndPerDay,
      maxVndPerDay: existing.maxVndPerDay ?? item.maxVndPerDay,
      vehicleModels: [...new Set([...existing.vehicleModels, ...item.vehicleModels])].slice(0, 6),
      earlyRestFree: existing.earlyRestFree || item.earlyRestFree,
      busStationDelivery: existing.busStationDelivery || item.busStationDelivery,
    });
  };

  await runParallelByDomain(activeSources, s => s.url, async source => {
    const res = await fetcher.fetchHtml(source.url, { accept: "text/html,application/xhtml+xml" });

    if (res.status === "OK") {
      const extracted = parseRentalsListicleHtml({
        html: res.html,
        sourceKey: source.sourceKey,
        sourceUrl: source.url,
        defaultClusterId: source.defaultClusterId,
        defaultKind: source.defaultKind,
        fetchedAt: generatedAt,
      });
      if (extracted.length > 0) {
        extracted.forEach(mergeItem);
        sourcesOk += 1;
        audit.push({
          sourceKey: source.sourceKey,
          kind: "RENTALS",
          url: source.url,
          label: source.label,
          adapter: "vi-rentals-listicle",
          status: "OK",
          httpStatus: res.httpStatus,
          fetchedAt: generatedAt,
          contentHash: res.contentHash,
          extractedCount: extracted.length,
          carriedForward: false,
          detail: `Trích xuất ${extracted.length} cơ sở thuê xe Hà Giang`,
        });
        tick(`${source.label}: ${extracted.length} cơ sở`);
        return;
      }
    }

    const isBlocked = res.status === "BLOCKED_BY_POLICY";
    if (isBlocked) sourcesBlocked += 1;
    else sourcesError += 1;

    const prev = prevBySource.get(source.sourceKey) ?? [];
    if (prev.length > 0) {
      prev.forEach(mergeItem);
      carriedForwardSources += 1;
    }
    audit.push({
      sourceKey: source.sourceKey,
      kind: "RENTALS",
      url: source.url,
      label: source.label,
      adapter: "vi-rentals-listicle",
      status: prev.length > 0 ? "CARRIED_FORWARD" : isBlocked ? "BLOCKED_BY_POLICY" : "ERROR",
      httpStatus: res.httpStatus,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: prev.length,
      carriedForward: prev.length > 0,
      detail: (res.status === "OK"
        ? "Không trích xuất được cơ sở thuê xe nào từ HTML."
        : ("detail" in res && res.detail ? res.detail : res.status)).slice(0, 320),
    });
    tick(`${source.label}: ${prev.length > 0 ? "giữ bản trước" : isBlocked ? "bị chặn" : "lỗi"}`);
  });

  const items = [...itemsByKey.values()].sort((a, b) =>
    a.clusterId.localeCompare(b.clusterId) || a.name.localeCompare(b.name, "vi"),
  );

  const catalog = crawledRentalsCatalogSchema.parse({
    schemaVersion: 1,
    generatedAt,
    items,
    sources: audit,
  });

  return {
    catalog,
    itemCount: catalog.items.length,
    sourceAudit: audit,
    sourcesTotal: activeSources.length,
    sourcesOk,
    sourcesBlocked,
    sourcesError,
    carriedForwardSources,
  };
}
