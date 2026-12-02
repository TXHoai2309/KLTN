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
import type { HaGiangClusterId } from "./ha-giang-clusters";
import {
  fetchHaGiangOsmPois,
  OSM_SOURCE_DISPLAY_URL,
  OSM_SOURCE_KEYS,
  osmPoisToRentalItems,
  type OsmPoiRecord,
} from "./osm-overpass";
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

export const RENTALS_OSM_SOURCE_DEFINITION: CrawlerSourceDefinition = {
  sourceKey: OSM_SOURCE_KEYS.RENTALS,
  kind: "RENTALS",
  url: OSM_SOURCE_DISPLAY_URL,
  label: "OpenStreetMap (Overpass) — Thuê xe máy & Ô tô Hà Giang (GPS thật)",
  adapter: "osm-overpass-rentals",
};

export const RENTALS_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  ...RENTAL_SOURCE_DEFINITIONS.map(s => ({
    sourceKey: s.sourceKey,
    kind: "RENTALS" as const,
    url: s.url,
    label: s.label,
    adapter: "vi-rentals-listicle",
  })),
  RENTALS_OSM_SOURCE_DEFINITION,
];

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
} = {}): Promise<RentalsCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: options.onEvent });
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const runOsm = Boolean(options.enableOsmOverpass || options.osmFetcher);
  const totalSources = RENTAL_SOURCE_DEFINITIONS.length + (runOsm ? 1 : 0);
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
    const existingPrecise = isPreciseCoordinateSource(existing.coordinateSource);
    const incomingPrecise = isPreciseCoordinateSource(item.coordinateSource);
    const coordHolder = existingPrecise ? existing : incomingPrecise ? item : existing;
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

  let osmPois: OsmPoiRecord[] = [];
  if (runOsm) {
    if (disabled.has(OSM_SOURCE_KEYS.RENTALS)) {
      audit.push({
        sourceKey: OSM_SOURCE_KEYS.RENTALS,
        kind: "RENTALS",
        url: OSM_SOURCE_DISPLAY_URL,
        label: RENTALS_OSM_SOURCE_DEFINITION.label,
        adapter: RENTALS_OSM_SOURCE_DEFINITION.adapter,
        status: "DISABLED",
        httpStatus: null,
        fetchedAt: generatedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "Nguồn bị tắt bởi Admin (không giữ dữ liệu cũ).",
      });
      tick(`Bỏ qua nguồn đang tắt: ${RENTALS_OSM_SOURCE_DEFINITION.label}`);
    } else {
      const osmOutcome = await fetchHaGiangOsmPois({
        fetcher: options.osmFetcher,
        now,
        onLog: options.onLog,
      });
      if (osmOutcome.status === "OK") {
        osmPois = osmOutcome.pois.filter(p => p.category === "RENTALS");
        const osmRentals = osmPoisToRentalItems(osmPois, osmOutcome.fetchedAt);
        osmRentals.forEach(mergeItem);
        sourcesOk += 1;
        audit.push({
          sourceKey: OSM_SOURCE_KEYS.RENTALS,
          kind: "RENTALS",
          url: OSM_SOURCE_DISPLAY_URL,
          label: RENTALS_OSM_SOURCE_DEFINITION.label,
          adapter: RENTALS_OSM_SOURCE_DEFINITION.adapter,
          status: "OK",
          httpStatus: osmOutcome.httpStatus,
          fetchedAt: osmOutcome.fetchedAt,
          contentHash: osmOutcome.contentHash,
          extractedCount: osmRentals.length,
          carriedForward: false,
          detail: `Trích xuất ${osmRentals.length} cơ sở thuê xe có GPS từ OpenStreetMap`,
        });
        tick(`OpenStreetMap: ${osmRentals.length} cơ sở thuê xe`);
      } else {
        sourcesError += 1;
        const prevOsm = prevBySource.get(OSM_SOURCE_KEYS.RENTALS) ?? [];
        if (prevOsm.length > 0) {
          prevOsm.forEach(mergeItem);
          carriedForwardSources += 1;
        }
        audit.push({
          sourceKey: OSM_SOURCE_KEYS.RENTALS,
          kind: "RENTALS",
          url: OSM_SOURCE_DISPLAY_URL,
          label: RENTALS_OSM_SOURCE_DEFINITION.label,
          adapter: RENTALS_OSM_SOURCE_DEFINITION.adapter,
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
    .slice(0, 180);

  const adminOverrides = options.store?.listItemOverrides
    ? await options.store.listItemOverrides("RENTALS").catch(() => [])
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

  const catalog = crawledRentalsCatalogSchema.parse({
    schemaVersion: 1,
    generatedAt,
    items: enriched.items,
    sources: audit,
  });

  return {
    catalog,
    itemCount: catalog.items.length,
    sourceAudit: audit,
    sourcesTotal: activeSources.length + (runOsm && !disabled.has(OSM_SOURCE_KEYS.RENTALS) ? 1 : 0),
    sourcesOk,
    sourcesBlocked,
    sourcesError,
    carriedForwardSources,
  };
}
