import { haversine } from "../trip-planner/planner-geography";
import { sha256Hex } from "../transit-crawler/polite-fetcher";
import { extractVietnameseHotlines, foldVietnamese } from "../transit-crawler/vi-transit-parser";
import { activityItemExclusionKey, type CrawledActivityItem, type CrawledActivityKind } from "./activities-contract";
import { isCanonicalExploreDestination } from "./activities-parser";
import {
  buildCrawledGoogleMapsUrl,
  isInHaGiangBbox,
  isJunkCrawledPlaceName,
  MAX_CLUSTER_DEVIATION_KM,
  roundCoord,
  stripEditorialTagline,
} from "./crawler-geocoder";
import { diningItemExclusionKey, type CrawledDiningItem, type CrawledDiningKind } from "./dining-contract";
import { HA_GIANG_CLUSTERS, type HaGiangClusterId } from "./ha-giang-clusters";
import { lodgingItemExclusionKey, type CrawledLodgingItem, type CrawledLodgingKind } from "./lodging-contract";
import { rentalItemExclusionKey, type CrawledRentalItem, type CrawledRentalKind } from "./rentals-contract";

export const OSM_OVERPASS_ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
] as const;

export const OSM_HA_GIANG_BBOX = "22.15,104.30,23.40,105.58";

export const OSM_SOURCE_KEYS = {
  LODGING: "lodging:osm-overpass-ha-giang",
  DINING: "dining:osm-overpass-ha-giang",
  ACTIVITIES: "activities:osm-overpass-ha-giang",
  RENTALS: "rentals:osm-overpass-ha-giang",
} as const;

export const OSM_SOURCE_DISPLAY_URL = "https://www.openstreetmap.org/#map=10/23.0200/105.1200";

const OVERPASS_HA_GIANG_QUERY = `[out:json][timeout:25];
(
  nwr["tourism"~"^(hotel|hostel|guest_house|motel|chalet|camp_site|resort|apartment)$"]["name"](${OSM_HA_GIANG_BBOX});
  nwr["amenity"~"^(restaurant|cafe|fast_food|bar|pub|food_court|marketplace)$"]["name"](${OSM_HA_GIANG_BBOX});
  nwr["tourism"~"^(attraction|viewpoint|museum|gallery)$"]["name"](${OSM_HA_GIANG_BBOX});
  nwr["natural"~"^(waterfall|cave_entrance)$"]["name"](${OSM_HA_GIANG_BBOX});
  nwr["shop"~"^(motorcycle_rental|car_rental|motorcycle)$"]["name"](${OSM_HA_GIANG_BBOX});
  nwr["amenity"~"^(motorcycle_rental|car_rental)$"]["name"](${OSM_HA_GIANG_BBOX});
);
out tags center;`;

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/u;

const GENERIC_OSM_NOISE_NAMES = new Set([
  "market", "cho", "bia hoi", "cafe", "coffee", "ca phe", "restaurant", "nha hang",
  "quan an", "quan com", "hotel", "khach san", "homestay", "nha nghi", "hostel",
  "motel", "bar", "pub", "shop", "viewpoint", "view", "wc", "toilet", "atm",
  "bank", "pharmacy", "hospital", "clinic", "school", "ubnd", "cong an", "food",
  "fast food", "pho", "bun", "com", "tra da", "tea", "waterfall", "cave", "bridge",
]);

const NON_VENUE_OSM_RE =
  /\b(?:ubnd|uy\s+ban|truong\s+(?:hoc|tieu|thcs|thpt|mam)|benh\s+vien|tram\s+y\s+te|cong\s+an|buu\s+dien|ngan\s+hang|agribank|bidv|vietinbank|vietcombank|petrolimex|cay\s+xang|tram\s+xang)\b/iu;

export type OsmPoiCategory = "LODGING" | "DINING" | "ACTIVITIES" | "RENTALS";

export type OsmPoiRecord = {
  osmId: string;
  category: OsmPoiCategory;
  name: string;
  clusterId: HaGiangClusterId;
  clusterName: string;
  latitude: number;
  longitude: number;
  address: string | null;
  phone: string | null;
  openingHours: string | null;
  tags: Record<string, string>;
  sourceUrl: string;
};

type OverpassElement = {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
};

function cleanOsmName(tags: Record<string, string>): string | null {
  const raw = stripEditorialTagline(
    (tags["name:vi"] || tags.name || "")
      .normalize("NFC")
      .replace(/[\u0000-\u001f\u007f]/gu, " ")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  if (raw.length < 3 || raw.length > 90) return null;
  if (CJK_RE.test(raw)) return null;
  if (isJunkCrawledPlaceName(raw)) return null;
  const folded = foldVietnamese(raw).replace(/[^a-z0-9]+/gu, " ").trim();
  if (!folded || folded.length < 3) return null;
  if (GENERIC_OSM_NOISE_NAMES.has(folded)) return null;
  if (NON_VENUE_OSM_RE.test(folded)) return null;
  return raw;
}

function buildOsmAddress(tags: Record<string, string>): string | null {
  if (tags["addr:full"]?.trim()) {
    return tags["addr:full"].replace(/\s+/gu, " ").trim().slice(0, 220);
  }
  const parts = [
    tags["addr:housenumber"]?.trim(),
    tags["addr:street"]?.trim(),
    tags["addr:hamlet"]?.trim() || tags["addr:village"]?.trim() || tags["addr:suburb"]?.trim(),
    tags["addr:district"]?.trim() || tags["addr:city"]?.trim(),
  ].filter((p): p is string => Boolean(p && !CJK_RE.test(p)));
  if (parts.length === 0) return null;
  const joined = parts.join(", ").replace(/\s+/gu, " ").trim();
  return joined.length >= 5 ? joined.slice(0, 220) : null;
}

function cleanOsmPhone(tags: Record<string, string>): string | null {
  const raw = tags.phone || tags["contact:phone"] || tags["contact:mobile"] || "";
  if (!raw.trim()) return null;
  const extracted = extractVietnameseHotlines(raw.replace(/^\+?84\s*/u, "0"));
  if (extracted[0]) return extracted[0];
  const digits = raw.replace(/[^\d+]/gu, "");
  if (digits.length >= 9 && digits.length <= 13) return raw.trim().slice(0, 32);
  return null;
}

function formatOsmOpeningHours(raw?: string): string | null {
  if (!raw?.trim()) return null;
  const trimmed = raw.replace(/\s+/gu, " ").trim();
  if (/^24\s*\/\s*7$/iu.test(trimmed)) return "Mở cả ngày";
  const timeMatch = /\b([01]?\d|2[0-4]):([0-5]\d)\s*[-–]\s*([01]?\d|2[0-4]):([0-5]\d)\b/u.exec(trimmed);
  if (timeMatch) {
    return `${timeMatch[1]!.padStart(2, "0")}:${timeMatch[2]} – ${timeMatch[3]!.padStart(2, "0")}:${timeMatch[4]}`;
  }
  return trimmed.length <= 50 ? trimmed : null;
}

function nearestHaGiangCluster(latitude: number, longitude: number): {
  clusterId: HaGiangClusterId;
  clusterName: string;
  distanceKm: number;
} | null {
  let best: { clusterId: HaGiangClusterId; clusterName: string; distanceKm: number } | null = null;
  for (const cluster of HA_GIANG_CLUSTERS) {
    const dMain = haversine({ latitude, longitude }, cluster);
    if (!best || dMain < best.distanceKm) {
      best = { clusterId: cluster.id, clusterName: cluster.name, distanceKm: dMain };
    }
    for (const sub of cluster.subAreas) {
      const dSub = haversine({ latitude, longitude }, sub);
      if (dSub < best.distanceKm) {
        best = { clusterId: cluster.id, clusterName: cluster.name, distanceKm: dSub };
      }
    }
  }
  if (!best || best.distanceKm > MAX_CLUSTER_DEVIATION_KM) return null;
  return best;
}

function classifyOsmElement(name: string, tags: Record<string, string>): OsmPoiCategory | null {
  const tourism = (tags.tourism || "").toLowerCase();
  const amenity = (tags.amenity || "").toLowerCase();
  const shop = (tags.shop || "").toLowerCase();
  const natural = (tags.natural || "").toLowerCase();
  const folded = foldVietnamese(name);

  if (
    shop === "motorcycle_rental" ||
    shop === "car_rental" ||
    amenity === "motorcycle_rental" ||
    amenity === "car_rental" ||
    /\b(?:thue\s+xe|motorbike\s+rental|scooter\s+rental|bike\s+rental)\b/u.test(folded)
  ) {
    return "RENTALS";
  }

  if (
    /^(?:hotel|hostel|guest_house|motel|chalet|camp_site|resort|apartment)$/u.test(tourism)
  ) {
    return "LODGING";
  }

  if (/^(?:restaurant|cafe|fast_food|bar|pub|food_court)$/u.test(amenity)) {
    return "DINING";
  }

  if (
    /^(?:attraction|viewpoint|museum|gallery)$/u.test(tourism) ||
    /^(?:waterfall|cave_entrance)$/u.test(natural) ||
    amenity === "marketplace"
  ) {
    return "ACTIVITIES";
  }

  return null;
}

/**
 * Pure parser turning a raw Overpass JSON payload into clean, cluster-assigned Hà Giang POIs.
 */
export function parseOverpassHaGiangPayload(rawJson: unknown): OsmPoiRecord[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const elements = Array.isArray((rawJson as { elements?: unknown }).elements)
    ? ((rawJson as { elements: OverpassElement[] }).elements)
    : [];

  const out: OsmPoiRecord[] = [];
  const seen = new Set<string>();

  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = cleanOsmName(tags);
    if (!name) continue;
    const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const lon = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number" || !isInHaGiangBbox(lat, lon)) {
      continue;
    }

    const category = classifyOsmElement(name, tags);
    if (!category) continue;

    const cluster = nearestHaGiangCluster(lat, lon);
    if (!cluster) continue;

    const dedupKey = `${category}:${cluster.clusterId}:${foldVietnamese(name).replace(/[^a-z0-9]+/gu, "")}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const osmType = el.type === "way" || el.type === "relation" ? el.type : "node";
    const osmId = `${osmType}/${el.id ?? out.length}`;
    out.push({
      osmId,
      category,
      name,
      clusterId: cluster.clusterId,
      clusterName: cluster.clusterName,
      latitude: roundCoord(lat),
      longitude: roundCoord(lon),
      address: buildOsmAddress(tags),
      phone: cleanOsmPhone(tags),
      openingHours: formatOsmOpeningHours(tags.opening_hours),
      tags,
      sourceUrl:
        typeof el.id === "number"
          ? `https://www.openstreetmap.org/${osmType}/${el.id}`
          : OSM_SOURCE_DISPLAY_URL,
    });
  }

  return out;
}

export type FetchOsmPoisOutcome =
  | {
      status: "OK";
      endpoint: string;
      httpStatus: number;
      fetchedAt: string;
      contentHash: string;
      pois: OsmPoiRecord[];
    }
  | {
      status: "ERROR";
      httpStatus: number | null;
      fetchedAt: string;
      detail: string;
    };

// Short-lived in-process memo so a single `ALL` crawl shares 1 Overpass query across all 4 place domains.
const OSM_MEMO_TTL_MS = 5 * 60 * 1000;
let osmMemo: { atMs: number; outcome: FetchOsmPoisOutcome } | null = null;

export function clearOsmOverpassMemo(): void {
  osmMemo = null;
}

/**
 * Fetches Hà Giang POIs from OpenStreetMap Overpass API with polite mirror failover (0 API key, ODbL 1.0).
 */
export async function fetchHaGiangOsmPois(options: {
  fetcher?: typeof fetch;
  endpoints?: readonly string[];
  timeoutMs?: number;
  now?: () => Date;
  bypassMemo?: boolean;
  onLog?: (message: string) => void;
} = {}): Promise<FetchOsmPoisOutcome> {
  const nowDate = (options.now ?? (() => new Date()))();
  if (
    !options.bypassMemo &&
    !options.fetcher &&
    osmMemo &&
    osmMemo.outcome.status === "OK" &&
    nowDate.getTime() - osmMemo.atMs < OSM_MEMO_TTL_MS
  ) {
    return osmMemo.outcome;
  }

  const fetcher = options.fetcher ?? fetch;
  const endpoints = options.endpoints ?? OSM_OVERPASS_ENDPOINTS;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const contact = process.env.NOMINATIM_CONTACT?.trim() || "https://ha-giang-travel-assistant.local";

  let lastStatus: number | null = null;
  let lastDetail = "OVERPASS_UNAVAILABLE";

  for (const endpoint of endpoints) {
    try {
      const res = await fetcher(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": `KLTN-HaGiang-Crawler/1.0 (${contact})`,
          accept: "*/*",
        },
        body: `data=${encodeURIComponent(OVERPASS_HA_GIANG_QUERY)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      lastStatus = res.status;
      if (!res.ok) {
        lastDetail = `HTTP ${res.status} từ ${new URL(endpoint).hostname}`;
        options.onLog?.(`OSM Overpass ${new URL(endpoint).hostname} trả HTTP ${res.status}, thử mirror tiếp theo...`);
        continue;
      }
      const rawText = await res.text();
      const json = JSON.parse(rawText);
      const pois = parseOverpassHaGiangPayload(json);
      if (pois.length === 0) {
        lastDetail = `EMPTY_OVERPASS từ ${new URL(endpoint).hostname}`;
        continue;
      }
      const outcome: FetchOsmPoisOutcome = {
        status: "OK",
        endpoint,
        httpStatus: res.status,
        fetchedAt: nowDate.toISOString(),
        contentHash: sha256Hex(rawText),
        pois,
      };
      if (!options.fetcher) {
        osmMemo = { atMs: nowDate.getTime(), outcome };
      }
      return outcome;
    } catch (err) {
      lastDetail = err instanceof Error ? err.message.slice(0, 180) : "NETWORK_ERROR";
      options.onLog?.(`OSM Overpass ${endpoint} lỗi (${lastDetail}), thử mirror tiếp theo...`);
    }
  }

  return {
    status: "ERROR",
    httpStatus: lastStatus,
    fetchedAt: nowDate.toISOString(),
    detail: lastDetail,
  };
}

function inferOsmLodgingKind(name: string, tags: Record<string, string>): CrawledLodgingKind {
  const tourism = (tags.tourism || "").toLowerCase();
  const folded = foldVietnamese(name);
  if (/\bhomestay\b/u.test(folded)) return "HOMESTAY";
  if (tourism === "hotel" || tourism === "resort" || /\b(?:hotel|khach\s+san|resort|lodge|ecolodge)\b/u.test(folded)) {
    return "HOTEL";
  }
  if (tourism === "motel" || tourism === "hostel" || /\b(?:nha\s+nghi|nha\s+khach|motel|hostel)\b/u.test(folded)) {
    return "GUESTHOUSE";
  }
  return "HOMESTAY";
}

function inferOsmDiningKind(name: string, tags: Record<string, string>): CrawledDiningKind {
  const amenity = (tags.amenity || "").toLowerCase();
  const folded = foldVietnamese(name);
  if (/\b(?:cho\s+dem|cho\s+am\s+thuc)\b/u.test(folded)) return "NIGHT_MARKET";
  if (amenity === "cafe" || amenity === "bar" || amenity === "pub" || /\b(?:cafe|ca\s+phe|coffee|tea|tra|bar|pub)\b/u.test(folded)) {
    return "CAFE";
  }
  return "RESTAURANT";
}

function inferOsmActivityKind(name: string, tags: Record<string, string>): CrawledActivityKind {
  const tourism = (tags.tourism || "").toLowerCase();
  const natural = (tags.natural || "").toLowerCase();
  const amenity = (tags.amenity || "").toLowerCase();
  const folded = foldVietnamese(name);
  if (amenity === "marketplace" || /\bcho\b/u.test(folded)) return "MARKET";
  if (natural === "waterfall" || natural === "cave_entrance" || /\b(?:thac|hang|dong|suoi|ho\s+)\b/u.test(folded)) {
    return "NATURE";
  }
  if (tourism === "museum" || tourism === "gallery" || /\b(?:bao\s+tang|chua|den|di\s+tich)\b/u.test(folded)) {
    return "CULTURE";
  }
  if (/\b(?:lang|ban|thon)\b/u.test(folded)) return "VILLAGE";
  return "VIEWPOINT";
}

function inferOsmSpecialties(tags: Record<string, string>, kind: CrawledDiningKind): string[] {
  if (kind === "CAFE") return ["Cà phê & đồ uống"];
  const cuisine = (tags.cuisine || "").toLowerCase();
  const out: string[] = [];
  if (cuisine.includes("coffee") || cuisine.includes("tea")) out.push("Cà phê & đồ uống");
  if (cuisine.includes("vietnamese") || cuisine.includes("local")) out.push("Món Việt địa phương");
  if (cuisine.includes("noodle") || cuisine.includes("pho")) out.push("Phở / Bún");
  if (cuisine.includes("bbq") || cuisine.includes("grill")) out.push("Đồ nướng");
  if (cuisine.includes("hotpot")) out.push("Lẩu");
  if (cuisine.includes("vegetarian") || cuisine.includes("vegan")) out.push("Đồ chay");
  return out.slice(0, 3);
}

export function osmPoisToLodgingItems(
  pois: readonly OsmPoiRecord[],
  fetchedAt: string,
): CrawledLodgingItem[] {
  return pois
    .filter(p => p.category === "LODGING")
    .map(p => ({
      itemKey: lodgingItemExclusionKey(p.clusterId, p.name),
      name: p.name.slice(0, 120),
      kind: inferOsmLodgingKind(p.name, p.tags),
      clusterId: p.clusterId,
      clusterName: p.clusterName,
      address: p.address,
      phone: p.phone,
      checkInOut: null,
      roomSummary: null,
      minVndPerNight: null,
      maxVndPerNight: null,
      latitude: p.latitude,
      longitude: p.longitude,
      googleMapsUrl: buildCrawledGoogleMapsUrl({
        name: p.name,
        address: p.address,
        clusterName: p.clusterName,
      }),
      coordinateSource: "OSM_OVERPASS" as const,
      geocodedAt: fetchedAt,
      sourceKey: OSM_SOURCE_KEYS.LODGING,
      sourceUrl: p.sourceUrl,
      fetchedAt,
    }));
}

export function osmPoisToDiningItems(
  pois: readonly OsmPoiRecord[],
  fetchedAt: string,
): CrawledDiningItem[] {
  return pois
    .filter(p => p.category === "DINING")
    .map(p => {
      const kind = inferOsmDiningKind(p.name, p.tags);
      return {
        itemKey: diningItemExclusionKey(p.clusterId, p.name),
        name: p.name.slice(0, 120),
        kind,
        clusterId: p.clusterId,
        clusterName: p.clusterName,
        address: p.address,
        phone: p.phone,
        openingHours: p.openingHours,
        specialties: inferOsmSpecialties(p.tags, kind),
        minVndPerMeal: null,
        maxVndPerMeal: null,
        latitude: p.latitude,
        longitude: p.longitude,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: p.name,
          address: p.address,
          clusterName: p.clusterName,
        }),
        coordinateSource: "OSM_OVERPASS" as const,
        geocodedAt: fetchedAt,
        sourceKey: OSM_SOURCE_KEYS.DINING,
        sourceUrl: p.sourceUrl,
        fetchedAt,
      };
    });
}

export function osmPoisToActivityItems(
  pois: readonly OsmPoiRecord[],
  fetchedAt: string,
  excludeExploreFoldedNames?: ReadonlySet<string>,
): CrawledActivityItem[] {
  return pois
    .filter(p => p.category === "ACTIVITIES" && !isCanonicalExploreDestination(p.name, excludeExploreFoldedNames))
    .map(p => ({
      itemKey: activityItemExclusionKey(p.clusterId, p.name),
      name: p.name.slice(0, 120),
      kind: inferOsmActivityKind(p.name, p.tags),
      clusterId: p.clusterId,
      clusterName: p.clusterName,
      address: p.address,
      openingHours: p.openingHours,
      marketSchedule: null,
      ticketPrice: null,
      highlight: null,
      latitude: p.latitude,
      longitude: p.longitude,
      googleMapsUrl: buildCrawledGoogleMapsUrl({
        name: p.name,
        address: p.address,
        clusterName: p.clusterName,
      }),
      coordinateSource: "OSM_OVERPASS" as const,
      geocodedAt: fetchedAt,
      sourceKey: OSM_SOURCE_KEYS.ACTIVITIES,
      sourceUrl: p.sourceUrl,
      fetchedAt,
    }));
}

export function osmPoisToRentalItems(
  pois: readonly OsmPoiRecord[],
  fetchedAt: string,
): CrawledRentalItem[] {
  return pois
    .filter(p => p.category === "RENTALS")
    .map(p => {
      const folded = foldVietnamese(p.name);
      const kind: CrawledRentalKind = /\b(?:o\s+to|car\s+rental)\b/u.test(folded) ? "CAR" : "MOTORBIKE";
      return {
        itemKey: rentalItemExclusionKey(p.clusterId, p.name),
        name: p.name.slice(0, 120),
        kind,
        clusterId: p.clusterId,
        clusterName: p.clusterName,
        address: p.address,
        phone: p.phone,
        openingHours: p.openingHours,
        minVndPerDay: null,
        maxVndPerDay: null,
        vehicleModels: [],
        earlyRestFree: false,
        busStationDelivery: false,
        latitude: p.latitude,
        longitude: p.longitude,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: p.name,
          address: p.address,
          clusterName: p.clusterName,
        }),
        coordinateSource: "OSM_OVERPASS" as const,
        geocodedAt: fetchedAt,
        sourceKey: OSM_SOURCE_KEYS.RENTALS,
        sourceUrl: p.sourceUrl,
        fetchedAt,
      };
    });
}
