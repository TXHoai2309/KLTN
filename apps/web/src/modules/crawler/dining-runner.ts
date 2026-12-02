import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import {
  DEFAULT_GEOCODE_BUDGET_PER_RUN,
  DEFAULT_GOOGLE_PLACES_BUDGET_PER_RUN,
  enrichCrawledPlacesWithGeocoding,
  isJunkCrawledPlaceName,
  isPreciseCoordinateSource,
  stripEditorialTagline,
  type GeocodeProviders,
} from "./crawler-geocoder";
import type { CrawlerStore } from "./crawler-store";
import {
  crawledDiningCatalogSchema,
  diningItemExclusionKey,
  type CrawledDiningCatalog,
  type CrawledDiningItem,
  type CrawledDiningKind,
} from "./dining-contract";
import { parseDiningListicleHtml } from "./dining-parser";
import { matchClusterInText, type HaGiangClusterId } from "./ha-giang-clusters";
import {
  fetchHaGiangOsmPois,
  OSM_SOURCE_DISPLAY_URL,
  OSM_SOURCE_KEYS,
  osmPoisToDiningItems,
  type OsmPoiRecord,
} from "./osm-overpass";

export type DiningSourceDefinition = {
  sourceKey: string;
  label: string;
  url: string;
  defaultClusterId: HaGiangClusterId;
  defaultKind?: CrawledDiningKind;
};

export const DINING_SOURCE_DEFINITIONS: readonly DiningSourceDefinition[] = [
  {
    sourceKey: "dining-dulich9-ha-giang",
    label: "DuLich9 — Quán ăn ngon nổi tiếng Hà Giang",
    url: "https://dulich9.com/dia-chi-quan-an-ngon-noi-tieng-o-ha-giang-dong-khach-nhat.html",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "dining-dulich9-dong-van",
    label: "DuLich9 — Quán ăn ngon Đồng Văn",
    url: "https://dulich9.com/cac-quan-an-ngon-o-dong-van-thuc-don-dia-chi-dien-thoai.html",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "dining-dulich9-an-sang",
    label: "DuLich9 — Quán ăn sáng ngon Hà Giang",
    url: "https://dulich9.com/quan-an-sang-o-ha-giang-ngon.html",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "dining-dulich9-cafe",
    label: "DuLich9 — Quán cafe đẹp ở Hà Giang",
    url: "https://dulich9.com/quan-cafe-dep-o-ha-giang.html",
    defaultClusterId: "tp-ha-giang",
    defaultKind: "CAFE",
  },
  {
    sourceKey: "dining-motortrip-dong-van",
    label: "MotorTrip — Quán ăn ngon ở Đồng Văn",
    url: "https://motortrip.vn/quan-an-ngon-o-dong-van-176141.html",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "dining-motortrip-nha-hang",
    label: "MotorTrip — Nhà hàng ngon Hà Giang",
    url: "https://motortrip.vn/nha-hang-ha-giang-179498.html",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "dining-motortrip-chao-au-tau",
    label: "MotorTrip — Quán cháo ấu tẩu Hà Giang",
    url: "https://motortrip.vn/chao-au-tau-ha-giang-178338.html",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "dining-motortrip-banh-cuon",
    label: "MotorTrip — Bánh cuốn Đồng Văn",
    url: "https://motortrip.vn/banh-cuon-dong-van-ha-giang-178481.html",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "dining-sinhtour-dong-van",
    label: "SinhTour — Nhà hàng Cao nguyên Đồng Văn",
    url: "https://sinhtour.vn/nha-hang-cao-nguyen-dong-van/",
    defaultClusterId: "dong-van",
  },
  {
    sourceKey: "dining-justfly-ha-giang",
    label: "JustFly — Nhà hàng & quán ăn ngon Hà Giang",
    url: "https://justfly.vn/discovery/vietnam/ha-giang/nha-hang-quan-an-ngon",
    defaultClusterId: "tp-ha-giang",
  },
  {
    sourceKey: "dining-motogo-du-gia-cafe",
    label: "Motogo — Cà phê & điểm dừng chân Du Già",
    url: "https://motogo.vn/homestay-du-gia/",
    defaultClusterId: "du-gia",
    defaultKind: "CAFE",
  },
  {
    sourceKey: "dining-dulich9-hoang-su-phi",
    label: "DuLich9 — Ẩm thực & điểm ăn Hoàng Su Phì",
    url: "https://dulich9.com/kinh-nghiem-du-lich-hoang-su-phi.html",
    defaultClusterId: "hoang-su-phi",
  },
  {
    sourceKey: "dining-dulich9-meo-vac",
    label: "DuLich9 — Ẩm thực & quán ăn Mèo Vạc",
    url: "https://dulich9.com/kinh-nghiem-du-lich-meo-vac-ha-giang.html",
    defaultClusterId: "meo-vac",
  },
] as const;

export const DINING_OSM_SOURCE_DEFINITION: CrawlerSourceDefinition = {
  sourceKey: OSM_SOURCE_KEYS.DINING,
  kind: "DINING",
  url: OSM_SOURCE_DISPLAY_URL,
  label: "OpenStreetMap (Overpass) — Ẩm thực & Cà phê 10 cụm Hà Giang (GPS thật)",
  adapter: "osm-overpass-dining",
};

export const DINING_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  ...DINING_SOURCE_DEFINITIONS.map(s => ({
    sourceKey: s.sourceKey,
    kind: "DINING" as const,
    url: s.url,
    label: s.label,
    adapter: "vi-dining-listicle",
  })),
  DINING_OSM_SOURCE_DEFINITION,
];

export type DiningCrawlRunResult = {
  catalog: CrawledDiningCatalog;
  sourceAudit: CrawlerSourceAuditRow[];
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardSources: number;
};

export async function runDiningCrawl(options: {
  fetcher?: PoliteFetcher;
  disabledSourceKeys?: ReadonlySet<string>;
  previousCatalog?: CrawledDiningCatalog | null;
  store?: CrawlerStore | null;
  enableOsmOverpass?: boolean;
  osmFetcher?: typeof fetch;
  enableLiveGeocoding?: boolean;
  geocodeProviders?: GeocodeProviders;
  maxGooglePlacesLookups?: number;
  maxLiveGeocodeLookups?: number;
  onLog?: (message: string) => void;
  onEvent?: (event: FetcherLogEvent) => void;
  onProgress?: (completed: number, total: number, detail: string) => void;
  now?: () => Date;
} = {}): Promise<DiningCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: options.onEvent });
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const runOsm = Boolean(options.enableOsmOverpass || options.osmFetcher);
  const totalSources = DINING_SOURCE_DEFINITIONS.length + (runOsm ? 1 : 0);
  let completedSources = 0;
  const tick = (detail: string) => {
    completedSources += 1;
    options.onProgress?.(completedSources, totalSources, detail);
  };

  const prevBySource = new Map<string, CrawledDiningItem[]>();
  for (const item of options.previousCatalog?.items ?? []) {
    const arr = prevBySource.get(item.sourceKey) ?? [];
    arr.push(item);
    prevBySource.set(item.sourceKey, arr);
  }

  const activeSources = DINING_SOURCE_DEFINITIONS.filter(s => !disabled.has(s.sourceKey));
  const audit: CrawlerSourceAuditRow[] = [];
  const itemsByKey = new Map<string, CrawledDiningItem>();
  let sourcesOk = 0;
  let sourcesBlocked = 0;
  let sourcesError = 0;
  let carriedForwardSources = 0;

  for (const s of DINING_SOURCE_DEFINITIONS) {
    if (disabled.has(s.sourceKey)) {
      audit.push({
        sourceKey: s.sourceKey,
        kind: "DINING",
        url: s.url,
        label: s.label,
        adapter: "vi-dining-listicle",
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

  const mergeItem = (item: CrawledDiningItem) => {
    const existing = itemsByKey.get(item.itemKey);
    if (!existing) {
      itemsByKey.set(item.itemKey, item);
      return;
    }
    const existingPrecise = isPreciseCoordinateSource(existing.coordinateSource);
    const incomingPrecise = isPreciseCoordinateSource(item.coordinateSource);
    const coordHolder = existingPrecise ? existing : incomingPrecise ? item : existing;
    itemsByKey.set(item.itemKey, {
      ...existing,
      address: existing.address ?? item.address,
      phone: existing.phone ?? item.phone,
      openingHours: existing.openingHours ?? item.openingHours ?? null,
      minVndPerMeal: existing.minVndPerMeal ?? item.minVndPerMeal,
      maxVndPerMeal: existing.maxVndPerMeal ?? item.maxVndPerMeal,
      specialties: [...new Set([...existing.specialties, ...item.specialties])].slice(0, 6),
      latitude: coordHolder.latitude,
      longitude: coordHolder.longitude,
      coordinateSource: coordHolder.coordinateSource ?? existing.coordinateSource ?? "CLUSTER_FALLBACK",
      geocodedAt: coordHolder.geocodedAt ?? existing.geocodedAt ?? null,
      googleMapsUrl: existing.googleMapsUrl ?? item.googleMapsUrl ?? null,
    });
  };

  await runParallelByDomain(activeSources, s => s.url, async source => {
    const res = await fetcher.fetchHtml(source.url, { accept: "text/html,application/xhtml+xml" });

    if (res.status === "OK") {
      const extracted = parseDiningListicleHtml({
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
          kind: "DINING",
          url: source.url,
          label: source.label,
          adapter: "vi-dining-listicle",
          status: "OK",
          httpStatus: res.httpStatus,
          fetchedAt: generatedAt,
          contentHash: res.contentHash,
          extractedCount: extracted.length,
          carriedForward: false,
          detail: `Trích xuất ${extracted.length} quán ăn / cà phê`,
        });
        tick(`${source.label}: ${extracted.length} quán`);
        return;
      }
    }

    const isBlocked = res.status === "BLOCKED_BY_POLICY";
    if (isBlocked) sourcesBlocked += 1;
    else sourcesError += 1;

    const prev = prevBySource.get(source.sourceKey) ?? [];
    if (prev.length > 0) {
      prev.forEach(oldItem => {
        // Re-verify cluster from explicit address/name when carrying forward so legacy misassignments self-heal.
        const healed = !isPreciseCoordinateSource(oldItem.coordinateSource)
          ? matchClusterInText(`${oldItem.name} ${oldItem.address ?? ""}`)
          : null;
        if (healed && healed.clusterId !== oldItem.clusterId) {
          mergeItem({
            ...oldItem,
            itemKey: diningItemExclusionKey(healed.clusterId, oldItem.name),
            clusterId: healed.clusterId,
            clusterName: healed.clusterName,
            latitude: healed.latitude,
            longitude: healed.longitude,
          });
        } else {
          mergeItem(oldItem);
        }
      });
      carriedForwardSources += 1;
    }
    audit.push({
      sourceKey: source.sourceKey,
      kind: "DINING",
      url: source.url,
      label: source.label,
      adapter: "vi-dining-listicle",
      status: prev.length > 0 ? "CARRIED_FORWARD" : isBlocked ? "BLOCKED_BY_POLICY" : "ERROR",
      httpStatus: res.httpStatus,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: prev.length,
      carriedForward: prev.length > 0,
      detail: (res.status === "OK"
        ? "Không trích xuất được mục ẩm thực nào từ HTML."
        : ("detail" in res && res.detail ? res.detail : res.status)).slice(0, 320),
    });
    tick(`${source.label}: ${prev.length > 0 ? "giữ bản trước" : isBlocked ? "bị chặn" : "lỗi"}`);
  });

  let osmPois: OsmPoiRecord[] = [];
  if (runOsm) {
    if (disabled.has(OSM_SOURCE_KEYS.DINING)) {
      audit.push({
        sourceKey: OSM_SOURCE_KEYS.DINING,
        kind: "DINING",
        url: OSM_SOURCE_DISPLAY_URL,
        label: DINING_OSM_SOURCE_DEFINITION.label,
        adapter: DINING_OSM_SOURCE_DEFINITION.adapter,
        status: "DISABLED",
        httpStatus: null,
        fetchedAt: generatedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "Nguồn bị tắt bởi Admin (không giữ dữ liệu cũ).",
      });
      tick(`Bỏ qua nguồn đang tắt: ${DINING_OSM_SOURCE_DEFINITION.label}`);
    } else {
      const osmOutcome = await fetchHaGiangOsmPois({
        fetcher: options.osmFetcher,
        now,
        onLog: options.onLog,
      });
      if (osmOutcome.status === "OK") {
        osmPois = osmOutcome.pois.filter(p => p.category === "DINING");
        const osmDining = osmPoisToDiningItems(osmPois, osmOutcome.fetchedAt);
        osmDining.forEach(mergeItem);
        sourcesOk += 1;
        audit.push({
          sourceKey: OSM_SOURCE_KEYS.DINING,
          kind: "DINING",
          url: OSM_SOURCE_DISPLAY_URL,
          label: DINING_OSM_SOURCE_DEFINITION.label,
          adapter: DINING_OSM_SOURCE_DEFINITION.adapter,
          status: "OK",
          httpStatus: osmOutcome.httpStatus,
          fetchedAt: osmOutcome.fetchedAt,
          contentHash: osmOutcome.contentHash,
          extractedCount: osmDining.length,
          carriedForward: false,
          detail: `Trích xuất ${osmDining.length} quán ăn / cà phê có GPS từ OpenStreetMap`,
        });
        tick(`OpenStreetMap: ${osmDining.length} quán ăn/cà phê`);
      } else {
        sourcesError += 1;
        const prevOsm = prevBySource.get(OSM_SOURCE_KEYS.DINING) ?? [];
        if (prevOsm.length > 0) {
          prevOsm.forEach(mergeItem);
          carriedForwardSources += 1;
        }
        audit.push({
          sourceKey: OSM_SOURCE_KEYS.DINING,
          kind: "DINING",
          url: OSM_SOURCE_DISPLAY_URL,
          label: DINING_OSM_SOURCE_DEFINITION.label,
          adapter: DINING_OSM_SOURCE_DEFINITION.adapter,
          status: prevOsm.length > 0 ? "CARRIED_FORWARD" : "ERROR",
          httpStatus: osmOutcome.httpStatus,
          fetchedAt: osmOutcome.fetchedAt,
          contentHash: null,
          extractedCount: prevOsm.length,
          carriedForward: prevOsm.length > 0,
          detail: osmOutcome.detail.slice(0, 320),
        });
        tick(`OpenStreetMap: ${prevOsm.length > 0 ? "giữ bản trước" : "lỗi"}`);
      }
    }
  }

  const sortedItems = [...itemsByKey.values()]
    .filter(item => !isJunkCrawledPlaceName(item.name))
    .map(item => ({ ...item, name: stripEditorialTagline(item.name) }))
    .sort((a, b) => a.clusterId.localeCompare(b.clusterId) || a.name.localeCompare(b.name, "vi"))
    .slice(0, 550);

  const adminOverrides = options.store?.listItemOverrides
    ? await options.store.listItemOverrides("DINING").catch(() => [])
    : [];
  const enriched = await enrichCrawledPlacesWithGeocoding({
    items: sortedItems,
    previousItems: options.previousCatalog?.items,
    osmPois,
    overrides: adminOverrides,
    store: options.store,
    providers: options.geocodeProviders,
    maxGooglePlacesLookups: options.maxGooglePlacesLookups ?? DEFAULT_GOOGLE_PLACES_BUDGET_PER_RUN,
    maxLiveLookups: options.maxLiveGeocodeLookups ?? DEFAULT_GEOCODE_BUDGET_PER_RUN,
    disableLiveGeocoding: !options.enableLiveGeocoding && !options.geocodeProviders,
    now,
    onLog: options.onLog,
  });

  // Drop cross-cluster duplicate ghost records where the exact same venue name exists in another cluster
  // with precise geocoded coordinates while this duplicate only fell back to a listicle's defaultClusterId.
  const preciseByFoldedName = new Map<string, string>();
  for (const item of enriched.items) {
    if (!isPreciseCoordinateSource(item.coordinateSource)) continue;
    const norm = item.name
      .normalize("NFKD")
      .replace(/[\p{M}\p{Cf}]/gu, "")
      .replace(/đ/giu, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, " ")
      .trim();
    if (norm.length >= 8 && !preciseByFoldedName.has(norm)) {
      preciseByFoldedName.set(norm, item.clusterId);
    }
  }
  const dedupedCrossCluster = enriched.items.filter(item => {
    if (isPreciseCoordinateSource(item.coordinateSource)) return true;
    const norm = item.name
      .normalize("NFKD")
      .replace(/[\p{M}\p{Cf}]/gu, "")
      .replace(/đ/giu, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, " ")
      .trim();
    const authoritativeCluster = preciseByFoldedName.get(norm);
    return !authoritativeCluster || authoritativeCluster === item.clusterId;
  });

  const catalog = crawledDiningCatalogSchema.parse({
    schemaVersion: 1,
    generatedAt,
    items: dedupedCrossCluster,
    sources: audit,
  });

  return {
    catalog,
    sourceAudit: audit,
    sourcesTotal: activeSources.length + (runOsm && !disabled.has(OSM_SOURCE_KEYS.DINING) ? 1 : 0),
    sourcesOk,
    sourcesBlocked,
    sourcesError,
    carriedForwardSources,
  };
}
