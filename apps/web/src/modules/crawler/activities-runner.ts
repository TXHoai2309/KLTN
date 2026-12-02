import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import {
  crawledActivitiesCatalogSchema,
  type CrawledActivitiesCatalog,
  type CrawledActivityItem,
} from "./activities-contract";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  isCanonicalExploreDestination,
  parseActivitiesListicleHtml,
} from "./activities-parser";
import type { HaGiangClusterId } from "./ha-giang-clusters";

export type ActivitySourceDefinition = {
  sourceKey: string;
  label: string;
  url: string;
  defaultClusterId: HaGiangClusterId;
};

export const ACTIVITY_SOURCE_DEFINITIONS: readonly ActivitySourceDefinition[] = [
  {
    sourceKey: "activities-justfly-ha-giang",
    label: "JustFly — Điểm du lịch & check-in Hà Giang",
    url: "https://justfly.vn/discovery/vietnam/ha-giang/dia-diem-du-lich",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-sinhtour-ha-giang",
    label: "SinhTour — Điểm tham quan & trải nghiệm Hà Giang",
    url: "https://sinhtour.vn/dia-diem-du-lich-ha-giang/",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-motogo-khu-du-lich",
    label: "MOTOGO — Khu du lịch & điểm dừng chân Hà Giang",
    url: "https://motogo.vn/khu-du-lich-ha-giang/",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-motogo-cho-phien",
    label: "MOTOGO — Các chợ phiên vùng cao Hà Giang",
    url: "https://motogo.vn/cho-phien-ha-giang/",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "activities-motogo-ha-giang-co-gi",
    label: "MOTOGO — Hà Giang có gì chơi & check-in",
    url: "https://motogo.vn/ha-giang-co-gi/",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "activities-motogo-dong-van",
    label: "MOTOGO — Khám phá Đồng Văn & Lũng Cú",
    url: "https://motogo.vn/dong-van-ha-giang/",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "activities-motogo-hoang-su-phi",
    label: "MOTOGO — Khám phá Hoàng Su Phì & bản làng",
    url: "https://motogo.vn/hoang-su-phi/",
    defaultClusterId: "hoang-su-phi",
  },
  {
    sourceKey: "activities-dulich9-ha-giang",
    label: "DuLich9 — Địa điểm du lịch đẹp nổi tiếng Hà Giang",
    url: "https://dulich9.com/cac-dia-diem-du-lich-o-ha-giang-dep-noi-tieng-nhat.html",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-motogo-ma-pi-leng",
    label: "MOTOGO — Điểm check-in quanh Đèo Mã Pì Lèng",
    url: "https://motogo.vn/deo-ma-pi-leng/",
    defaultClusterId: "meo-vac",
  },
  {
    sourceKey: "activities-motogo-ho-noong",
    label: "MOTOGO — Hồ Noong & điểm gần TP Hà Giang",
    url: "https://motogo.vn/ho-noong-co-gi/",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-motogo-du-lich-ha-giang",
    label: "MOTOGO — Tổng hợp điểm du lịch Hà Giang (Bắc Mê)",
    url: "https://motogo.vn/du-lich-ha-giang/",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "activities-motortrip-du-gia",
    label: "MotorTrip — Khám phá Du Già (Thác, suối & chợ phiên Du Già)",
    url: "https://motortrip.vn/du-gia-ha-giang-176633.html",
    defaultClusterId: "du-gia",
  },
] as const;

export const ACTIVITIES_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] =
  ACTIVITY_SOURCE_DEFINITIONS.map(s => ({
    sourceKey: s.sourceKey,
    kind: "ACTIVITIES" as const,
    url: s.url,
    label: s.label,
    adapter: "vi-activities-listicle",
  }));

export type ActivitiesCrawlRunResult = {
  catalog: CrawledActivitiesCatalog;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardSources: number;
};

export async function runActivitiesCrawl(options: {
  fetcher?: PoliteFetcher;
  disabledSourceKeys?: ReadonlySet<string>;
  previousCatalog?: CrawledActivitiesCatalog | null;
  excludeExploreNames?: readonly string[];
  onEvent?: (event: FetcherLogEvent) => void;
  onProgress?: (completed: number, total: number, detail: string) => void;
  now?: () => Date;
} = {}): Promise<ActivitiesCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: options.onEvent });
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const excludeExploreSet = new Set(
    (options.excludeExploreNames ?? []).map(foldVietnamese).filter(Boolean),
  );
  const totalSources = ACTIVITY_SOURCE_DEFINITIONS.length;
  let completedSources = 0;
  const tick = (detail: string) => {
    completedSources += 1;
    options.onProgress?.(completedSources, totalSources, detail);
  };

  const prevBySource = new Map<string, CrawledActivityItem[]>();
  for (const item of options.previousCatalog?.items ?? []) {
    const arr = prevBySource.get(item.sourceKey) ?? [];
    arr.push(item);
    prevBySource.set(item.sourceKey, arr);
  }

  const activeSources = ACTIVITY_SOURCE_DEFINITIONS.filter(s => !disabled.has(s.sourceKey));
  const audit: CrawlerSourceAuditRow[] = [];
  const itemsByKey = new Map<string, CrawledActivityItem>();
  let sourcesOk = 0;
  let sourcesBlocked = 0;
  let sourcesError = 0;
  let carriedForwardSources = 0;

  for (const s of ACTIVITY_SOURCE_DEFINITIONS) {
    if (disabled.has(s.sourceKey)) {
      audit.push({
        sourceKey: s.sourceKey,
        kind: "ACTIVITIES",
        url: s.url,
        label: s.label,
        adapter: "vi-activities-listicle",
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

  const mergeItem = (item: CrawledActivityItem) => {
    if (isCanonicalExploreDestination(item.name, excludeExploreSet)) return;
    const existing = itemsByKey.get(item.itemKey);
    if (!existing) {
      itemsByKey.set(item.itemKey, item);
      return;
    }
    itemsByKey.set(item.itemKey, {
      ...existing,
      address: existing.address ?? item.address,
      openingHours: existing.openingHours ?? item.openingHours ?? null,
      marketSchedule: existing.marketSchedule ?? item.marketSchedule ?? null,
      ticketPrice: existing.ticketPrice ?? item.ticketPrice ?? null,
      highlight: existing.highlight ?? item.highlight,
    });
  };

  await runParallelByDomain(activeSources, s => s.url, async source => {
    const res = await fetcher.fetchHtml(source.url, { accept: "text/html,application/xhtml+xml" });

    if (res.status === "OK") {
      const extracted = parseActivitiesListicleHtml({
        html: res.html,
        sourceKey: source.sourceKey,
        sourceUrl: source.url,
        defaultClusterId: source.defaultClusterId,
        fetchedAt: generatedAt,
        excludeExploreNames: excludeExploreSet,
      });
      if (extracted.length > 0) {
        extracted.forEach(mergeItem);
        sourcesOk += 1;
        audit.push({
          sourceKey: source.sourceKey,
          kind: "ACTIVITIES",
          url: source.url,
          label: source.label,
          adapter: "vi-activities-listicle",
          status: "OK",
          httpStatus: res.httpStatus,
          fetchedAt: generatedAt,
          contentHash: res.contentHash,
          extractedCount: extracted.length,
          carriedForward: false,
          detail: `Trích xuất ${extracted.length} điểm tham quan / check-in phụ`,
        });
        tick(`${source.label}: ${extracted.length} điểm`);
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
      kind: "ACTIVITIES",
      url: source.url,
      label: source.label,
      adapter: "vi-activities-listicle",
      status: prev.length > 0 ? "CARRIED_FORWARD" : isBlocked ? "BLOCKED_BY_POLICY" : "ERROR",
      httpStatus: res.httpStatus,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: prev.length,
      carriedForward: prev.length > 0,
      detail: (res.status === "OK"
        ? "Không trích xuất được điểm tham quan nào từ HTML."
        : ("detail" in res && res.detail ? res.detail : res.status)).slice(0, 320),
    });
    tick(`${source.label}: ${prev.length > 0 ? "giữ bản trước" : isBlocked ? "bị chặn" : "lỗi"}`);
  });

  const items = [...itemsByKey.values()].sort((a, b) =>
    a.clusterId.localeCompare(b.clusterId) || a.name.localeCompare(b.name, "vi"),
  );

  const catalog = crawledActivitiesCatalogSchema.parse({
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
