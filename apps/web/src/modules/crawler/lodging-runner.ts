import { PoliteFetcher, runParallelByDomain } from "../transit-crawler/polite-fetcher";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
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
import { CLUSTER_BY_ID, type HaGiangClusterId } from "./ha-giang-clusters";
import {
  crawledLodgingCatalogSchema,
  type CrawledLodgingCatalog,
  type CrawledLodgingItem,
  type CrawledLodgingKind,
} from "./lodging-contract";
import { parseLodgingListicleHtml, parseOfficialLodgingPageHtml } from "./lodging-parser";
import {
  fetchHaGiangOsmPois,
  OSM_SOURCE_DISPLAY_URL,
  OSM_SOURCE_KEYS,
  osmPoisToLodgingItems,
  type OsmPoiRecord,
} from "./osm-overpass";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";

type LodgingListicleTarget = {
  mode: "listicle";
  sourceKey: string;
  url: string;
  label: string;
  defaultClusterId: HaGiangClusterId;
};

type LodgingOfficialTarget = {
  mode: "official";
  sourceKey: string;
  url: string;
  label: string;
  propertyName: string;
  kind: CrawledLodgingKind;
  clusterId: HaGiangClusterId;
  latitude: number;
  longitude: number;
  fallbackAddress: string;
};

type LodgingSourceTarget = LodgingListicleTarget | LodgingOfficialTarget;

const LODGING_TARGETS: readonly LodgingSourceTarget[] = [
  // Official property sites
  {
    mode: "official",
    sourceKey: "lodging:official-hmong-village",
    url: "https://hmongvillage.com.vn/phong-nghi/",
    label: "H'mong Village Resort (Quản Bạ — chính chủ)",
    propertyName: "H'mong Village Resort",
    kind: "HOTEL",
    clusterId: "quan-ba",
    latitude: 23.0588,
    longitude: 105.0432,
    fallbackAddress: "Khu Tráng Kìm, xã Đông Hà, Quản Bạ, Hà Giang",
  },
  {
    mode: "official",
    sourceKey: "lodging:official-lolo-village",
    url: "https://lolovillagehomestay.com/",
    label: "Lolo Village Homestay (Lô Lô Chải — chính chủ)",
    propertyName: "Lolo Village Homestay",
    kind: "HOMESTAY",
    clusterId: "lung-cu",
    latitude: 23.3622,
    longitude: 105.3127,
    fallbackAddress: "Thôn Lô Lô Chải, xã Lũng Cú, Đồng Văn, Hà Giang",
  },
  {
    mode: "official",
    sourceKey: "lodging:official-hoang-su-phi-lodge",
    url: "https://hoangsuphilodge.com/",
    label: "Hoang Su Phi Lodge (Hoàng Su Phì — chính chủ)",
    propertyName: "Hoang Su Phi Lodge",
    kind: "HOTEL",
    clusterId: "hoang-su-phi",
    latitude: 22.695,
    longitude: 104.702,
    fallbackAddress: "Thôn Nậm Hồng, xã Thông Nguyên, Hoàng Su Phì, Hà Giang",
  },
  {
    mode: "official",
    sourceKey: "lodging:official-papiu-bac-me",
    url: "https://papiu.vn/",
    label: "P'apiu Resort (Bắc Mê — chính chủ)",
    propertyName: "P'apiu Resort Bắc Mê",
    kind: "HOTEL",
    clusterId: "bac-me",
    latitude: 22.7536,
    longitude: 105.2877,
    fallbackAddress: "Km18, xã Yên Định, huyện Bắc Mê, Hà Giang",
  },
  // Cluster guide pages (HTTP 200 verified)
  { mode: "listicle", sourceKey: "lodging:motogo-ha-giang", url: "https://motogo.vn/homestay-ha-giang/", label: "MOTOGO — Homestay TP Hà Giang & toàn tỉnh", defaultClusterId: "tp-ha-giang" },
  { mode: "listicle", sourceKey: "lodging:motogo-quan-ba", url: "https://motogo.vn/homestay-quan-ba/", label: "MOTOGO — Homestay Nặm Đăm / Quản Bạ", defaultClusterId: "quan-ba" },
  { mode: "listicle", sourceKey: "lodging:motogo-dong-van", url: "https://motogo.vn/homestay-dong-van/", label: "MOTOGO — Homestay Phố cổ Đồng Văn", defaultClusterId: "dong-van" },
  { mode: "listicle", sourceKey: "lodging:motogo-lo-lo-chai", url: "https://motogo.vn/homestay-lo-lo-chai/", label: "MOTOGO — Homestay Lô Lô Chải / Lũng Cú", defaultClusterId: "lung-cu" },
  { mode: "listicle", sourceKey: "lodging:motogo-pa-vi", url: "https://motogo.vn/homestay-pa-vi/", label: "MOTOGO — Homestay Làng Pả Vi / Mèo Vạc", defaultClusterId: "meo-vac" },
  { mode: "listicle", sourceKey: "lodging:motogo-meo-vac", url: "https://motogo.vn/homestay-meo-vac/", label: "MOTOGO — Homestay TT Mèo Vạc", defaultClusterId: "meo-vac" },
  { mode: "listicle", sourceKey: "lodging:motogo-du-gia", url: "https://motogo.vn/homestay-du-gia/", label: "MOTOGO — Homestay Du Già", defaultClusterId: "du-gia" },
  { mode: "listicle", sourceKey: "lodging:motogo-lao-xa-sung-la", url: "https://motogo.vn/homestay-lao-xa/", label: "MOTOGO — Homestay Lao Xa / Sủng Là", defaultClusterId: "sung-la-pho-bang" },
  { mode: "listicle", sourceKey: "lodging:atravel-yen-minh", url: "https://atravel.vn/homestay-yen-minh", label: "Atravel — Homestay Yên Minh", defaultClusterId: "yen-minh" },
  { mode: "listicle", sourceKey: "lodging:atravel-hoang-su-phi", url: "https://atravel.vn/homestay-hoang-su-phi", label: "Atravel — Homestay Hoàng Su Phì / Bản Phùng", defaultClusterId: "hoang-su-phi" },
  { mode: "listicle", sourceKey: "lodging:atravel-ha-giang", url: "https://atravel.vn/homestay-ha-giang", label: "Atravel — Homestay Hà Giang (Thôn Tha / Bản Tùy)", defaultClusterId: "tp-ha-giang" },
  { mode: "listicle", sourceKey: "lodging:kenhhomestay-ha-giang", url: "https://kenhhomestay.com/homestay-ha-giang/", label: "KenhHomestay — Homestay Hà Giang (Cao Bồ / Núi Cấm)", defaultClusterId: "tp-ha-giang" },
];

export const LODGING_OSM_SOURCE_DEFINITION: CrawlerSourceDefinition = {
  sourceKey: OSM_SOURCE_KEYS.LODGING,
  kind: "LODGING",
  url: OSM_SOURCE_DISPLAY_URL,
  label: "OpenStreetMap (Overpass) — Lưu trú 10 cụm Hà Giang (GPS thật)",
  adapter: "osm-overpass-lodging",
};

export const LODGING_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  ...LODGING_TARGETS.map(t => ({
    sourceKey: t.sourceKey,
    kind: "LODGING" as const,
    url: t.url,
    label: t.label,
    adapter: t.mode === "official" ? "lodging-official-html" : "lodging-listicle-html",
  })),
  LODGING_OSM_SOURCE_DEFINITION,
];

function mergeLodgingItems(items: readonly CrawledLodgingItem[]): CrawledLodgingItem[] {
  const byNormName = new Map<string, CrawledLodgingItem>();
  for (const item of items) {
    const dedupKey = `${item.clusterId}:${foldVietnamese(item.name).replace(/[^a-z0-9]+/gu, "")}`;
    const existing = byNormName.get(dedupKey);
    if (!existing) {
      byNormName.set(dedupKey, item);
      continue;
    }
    // Prefer richer record (blog/official pricing + phone + address), while upgrading coordinates from precise OSM/HTML sources.
    const score = (x: CrawledLodgingItem) =>
      (x.minVndPerNight != null ? 5 : 0)
      + (x.phone ? 2 : 0)
      + (x.address ? 1 : 0)
      + (x.sourceKey.includes(":official-") ? 4 : 0)
      + (x.sourceKey === OSM_SOURCE_KEYS.LODGING ? 0 : 2);
    const primary = score(item) > score(existing) ? item : existing;
    const secondary = primary === item ? existing : item;
    const primaryPrecise = isPreciseCoordinateSource(primary.coordinateSource);
    const secondaryPrecise = isPreciseCoordinateSource(secondary.coordinateSource);
    const coordHolder = primaryPrecise ? primary : secondaryPrecise ? secondary : primary;

    byNormName.set(dedupKey, {
      ...primary,
      address: primary.address ?? secondary.address,
      phone: primary.phone ?? secondary.phone,
      checkInOut: primary.checkInOut ?? secondary.checkInOut ?? null,
      roomSummary: primary.roomSummary ?? secondary.roomSummary,
      minVndPerNight: primary.minVndPerNight ?? secondary.minVndPerNight,
      maxVndPerNight: primary.maxVndPerNight ?? secondary.maxVndPerNight,
      latitude: coordHolder.latitude,
      longitude: coordHolder.longitude,
      coordinateSource: coordHolder.coordinateSource ?? primary.coordinateSource ?? "CLUSTER_FALLBACK",
      geocodedAt: coordHolder.geocodedAt ?? primary.geocodedAt ?? null,
      googleMapsUrl: primary.googleMapsUrl ?? secondary.googleMapsUrl ?? null,
    });
  }
  return [...byNormName.values()].slice(0, 550);
}

export type LodgingCrawlRunResult = {
  catalog: CrawledLodgingCatalog;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  carriedForwardSources: number;
};

export async function runLodgingCrawl(options: {
  fetcher: PoliteFetcher;
  previousCatalog?: CrawledLodgingCatalog | null;
  disabledSourceKeys?: ReadonlySet<string>;
  store?: CrawlerStore | null;
  enableOsmOverpass?: boolean;
  osmFetcher?: typeof fetch;
  enableLiveGeocoding?: boolean;
  geocodeProviders?: GeocodeProviders;
  maxGooglePlacesLookups?: number;
  maxLiveGeocodeLookups?: number;
  onLog?: (message: string) => void;
  now?: () => Date;
  onProgress?: (completed: number, total: number, detail: string) => void;
}): Promise<LodgingCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const prev = options.previousCatalog ?? CRAWLED_LODGING_CATALOG;
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const runOsm = Boolean(options.enableOsmOverpass || options.osmFetcher);
  const total = LODGING_TARGETS.length + (runOsm ? 1 : 0);
  let completed = 0;
  let carriedForwardSources = 0;
  const sourceAudit: CrawlerSourceAuditRow[] = [];

  const tick = (detail: string) => {
    completed += 1;
    options.onProgress?.(completed, total, detail);
  };

  const results = await runParallelByDomain<LodgingSourceTarget, CrawledLodgingItem[]>(
    LODGING_TARGETS,
    t => t.url,
    async target => {
      const adapter = target.mode === "official" ? "lodging-official-html" : "lodging-listicle-html";
      if (disabled.has(target.sourceKey)) {
        sourceAudit.push({
          sourceKey: target.sourceKey,
          kind: "LODGING",
          url: target.url,
          label: target.label,
          adapter,
          status: "DISABLED",
          httpStatus: null,
          fetchedAt: now().toISOString(),
          contentHash: null,
          extractedCount: 0,
          carriedForward: false,
          detail: "Nguồn đang tắt theo cấu hình Quản trị viên.",
        });
        tick(`Bỏ qua nguồn đang tắt: ${target.label}`);
        return [];
      }

      const outcome = await options.fetcher.fetchHtml(target.url);
      if (outcome.status === "OK") {
        let extracted: CrawledLodgingItem[] = [];
        if (target.mode === "official") {
          const cluster = CLUSTER_BY_ID.get(target.clusterId)!;
          const item = parseOfficialLodgingPageHtml({
            html: outcome.html,
            sourceKey: target.sourceKey,
            sourceUrl: target.url,
            propertyName: target.propertyName,
            kind: target.kind,
            clusterId: target.clusterId,
            clusterName: cluster.name,
            latitude: target.latitude,
            longitude: target.longitude,
            fallbackAddress: target.fallbackAddress,
            fetchedAt: outcome.fetchedAt,
          });
          if (item) extracted = [item];
        } else {
          extracted = parseLodgingListicleHtml({
            html: outcome.html,
            sourceKey: target.sourceKey,
            sourceUrl: target.url,
            defaultClusterId: target.defaultClusterId,
            fetchedAt: outcome.fetchedAt,
          });
        }

        if (extracted.length > 0) {
          sourceAudit.push({
            sourceKey: target.sourceKey,
            kind: "LODGING",
            url: target.url,
            label: target.label,
            adapter,
            status: "OK",
            httpStatus: outcome.httpStatus,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
            extractedCount: extracted.length,
            carriedForward: false,
            detail: `Trích xuất ${extracted.length} cơ sở lưu trú.`,
          });
          tick(`${target.label}: ${extracted.length} cơ sở`);
          return extracted;
        }
      }

      // Source failed, blocked, or returned 0 items -> Source carry-forward from previous active snapshot.
      const prevItems = prev.items
        .filter(item => item.sourceKey === target.sourceKey)
        .map(item => ({ ...item, carriedForward: true }));
      const statusLabel =
        outcome.status === "BLOCKED_BY_POLICY" ? "BLOCKED_BY_POLICY" : "ERROR";
      const detailText = "detail" in outcome ? outcome.detail : "EMPTY_EXTRACT";

      if (prevItems.length > 0) {
        carriedForwardSources += 1;
        sourceAudit.push({
          sourceKey: target.sourceKey,
          kind: "LODGING",
          url: target.url,
          label: target.label,
          adapter,
          status: "CARRIED_FORWARD",
          httpStatus: outcome.httpStatus ?? null,
          fetchedAt: outcome.fetchedAt,
          contentHash: null,
          extractedCount: prevItems.length,
          carriedForward: true,
          detail: `Giữ lại ${prevItems.length} cơ sở từ bản trước (${detailText}).`,
        });
        tick(`${target.label}: giữ lại ${prevItems.length} cơ sở từ bản trước`);
        return prevItems;
      }

      sourceAudit.push({
        sourceKey: target.sourceKey,
        kind: "LODGING",
        url: target.url,
        label: target.label,
        adapter,
        status: statusLabel,
        httpStatus: outcome.httpStatus ?? null,
        fetchedAt: outcome.fetchedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: detailText,
      });
      tick(`${target.label}: ${statusLabel}`);
      return [];
    },
  );

  let osmPois: OsmPoiRecord[] = [];
  let osmItems: CrawledLodgingItem[] = [];
  if (runOsm) {
    if (disabled.has(OSM_SOURCE_KEYS.LODGING)) {
      sourceAudit.push({
        sourceKey: OSM_SOURCE_KEYS.LODGING,
        kind: "LODGING",
        url: OSM_SOURCE_DISPLAY_URL,
        label: LODGING_OSM_SOURCE_DEFINITION.label,
        adapter: LODGING_OSM_SOURCE_DEFINITION.adapter,
        status: "DISABLED",
        httpStatus: null,
        fetchedAt: generatedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "Nguồn đang tắt theo cấu hình Quản trị viên.",
      });
      tick(`Bỏ qua nguồn đang tắt: ${LODGING_OSM_SOURCE_DEFINITION.label}`);
    } else {
      const osmOutcome = await fetchHaGiangOsmPois({
        fetcher: options.osmFetcher,
        now,
        onLog: options.onLog,
      });
      if (osmOutcome.status === "OK") {
        osmPois = osmOutcome.pois.filter(p => p.category === "LODGING");
        osmItems = osmPoisToLodgingItems(osmPois, osmOutcome.fetchedAt);
        sourceAudit.push({
          sourceKey: OSM_SOURCE_KEYS.LODGING,
          kind: "LODGING",
          url: OSM_SOURCE_DISPLAY_URL,
          label: LODGING_OSM_SOURCE_DEFINITION.label,
          adapter: LODGING_OSM_SOURCE_DEFINITION.adapter,
          status: "OK",
          httpStatus: osmOutcome.httpStatus,
          fetchedAt: osmOutcome.fetchedAt,
          contentHash: osmOutcome.contentHash,
          extractedCount: osmItems.length,
          carriedForward: false,
          detail: `Trích xuất ${osmItems.length} cơ sở lưu trú có tọa độ GPS từ OpenStreetMap.`,
        });
        tick(`OpenStreetMap: ${osmItems.length} cơ sở lưu trú`);
      } else {
        const prevOsm = prev.items
          .filter(item => item.sourceKey === OSM_SOURCE_KEYS.LODGING)
          .map(item => ({ ...item, carriedForward: true }));
        if (prevOsm.length > 0) {
          carriedForwardSources += 1;
          osmItems = prevOsm;
        }
        sourceAudit.push({
          sourceKey: OSM_SOURCE_KEYS.LODGING,
          kind: "LODGING",
          url: OSM_SOURCE_DISPLAY_URL,
          label: LODGING_OSM_SOURCE_DEFINITION.label,
          adapter: LODGING_OSM_SOURCE_DEFINITION.adapter,
          status: prevOsm.length > 0 ? "CARRIED_FORWARD" : "ERROR",
          httpStatus: osmOutcome.httpStatus,
          fetchedAt: osmOutcome.fetchedAt,
          contentHash: null,
          extractedCount: prevOsm.length,
          carriedForward: prevOsm.length > 0,
          detail:
            prevOsm.length > 0
              ? `Giữ lại ${prevOsm.length} cơ sở OSM từ bản trước (${osmOutcome.detail}).`
              : osmOutcome.detail,
        });
        tick(`OpenStreetMap: ${prevOsm.length > 0 ? `giữ lại ${prevOsm.length} cơ sở` : "tạm lỗi"}`);
      }
    }
  }

  const merged = mergeLodgingItems([...results.flat(), ...osmItems])
    .filter(item => !isJunkCrawledPlaceName(item.name))
    .map(item => ({ ...item, name: stripEditorialTagline(item.name) }));
  const adminOverrides = options.store?.listItemOverrides
    ? await options.store.listItemOverrides("LODGING").catch(() => [])
    : [];
  const enriched = await enrichCrawledPlacesWithGeocoding({
    items: merged.length > 0 ? merged : prev.items,
    previousItems: prev.items,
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

  // Drop cross-cluster duplicate ghost records where the exact same property name already has precise coords in another cluster.
  const preciseByFoldedName = new Map<string, string>();
  for (const item of enriched.items) {
    if (!isPreciseCoordinateSource(item.coordinateSource)) continue;
    const norm = foldVietnamese(item.name).replace(/[^a-z0-9]+/gu, " ").trim();
    if (norm.length >= 8 && !preciseByFoldedName.has(norm)) {
      preciseByFoldedName.set(norm, item.clusterId);
    }
  }
  const dedupedCrossCluster = enriched.items.filter(item => {
    if (isPreciseCoordinateSource(item.coordinateSource)) return true;
    const norm = foldVietnamese(item.name).replace(/[^a-z0-9]+/gu, " ").trim();
    const authoritativeCluster = preciseByFoldedName.get(norm);
    return !authoritativeCluster || authoritativeCluster === item.clusterId;
  });

  const catalog = crawledLodgingCatalogSchema.parse({
    schemaVersion: "1.0",
    generatedAt,
    items: dedupedCrossCluster,
  });

  return {
    catalog,
    itemCount: catalog.items.length,
    sourceAudit,
    carriedForwardSources,
  };
}
