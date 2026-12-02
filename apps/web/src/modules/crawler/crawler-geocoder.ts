import { createHash } from "node:crypto";
import { z } from "zod";
import { haversine } from "../trip-planner/planner-geography";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import type {
  CrawlerGeocodeCacheRecord,
  CrawlerGeocodeCacheUpsertInput,
  CrawlerStore,
  GeocodeCacheProvider,
} from "./crawler-store";
import { CLUSTER_BY_ID, matchClusterInText, type HaGiangClusterId } from "./ha-giang-clusters";

export const CRAWLED_COORDINATE_SOURCES = [
  "HTML_LINK",
  "OSM_OVERPASS",
  "STADIA",
  "NOMINATIM",
  "CLUSTER_FALLBACK",
] as const;

export type CrawledCoordinateSource = (typeof CRAWLED_COORDINATE_SOURCES)[number];
export const crawledCoordinateSourceSchema = z.enum(CRAWLED_COORDINATE_SOURCES);

export function isPreciseCoordinateSource(source?: CrawledCoordinateSource | null): boolean {
  return (
    source === "HTML_LINK" ||
    source === "OSM_OVERPASS" ||
    source === "STADIA" ||
    source === "NOMINATIM"
  );
}

export const HA_GIANG_GEOCODE_BBOX = {
  minLat: 22.0,
  maxLat: 23.5,
  minLng: 104.2,
  maxLng: 105.7,
} as const;

export const MAX_CLUSTER_DEVIATION_KM = 25;
export const GEOCODE_HIT_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const GEOCODE_MISS_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_GEOCODE_BUDGET_PER_RUN = 45;

const GOOGLE_MAPS_HOSTS = /^(?:www\.)?google\.com(?:\.vn)?$|^maps\.google\.com(?:\.vn)?$|^maps\.app\.goo\.gl$|^goo\.gl$/iu;

const GENERIC_PLACE_TOKENS = new Set([
  "homestay", "home", "stay", "hotel", "khach", "san", "nha", "nghi", "hang", "quan",
  "an", "com", "pho", "bun", "lau", "nuong", "cafe", "ca", "phe", "coffee", "tea", "tra",
  "bar", "pub", "resort", "lodge", "ecolodge", "bungalow", "villa", "hostel", "motel",
  "guesthouse", "guest", "house", "village", "garden", "panorama", "view", "retreat",
  "cho", "dem", "phien", "thac", "hang", "dong", "deo", "doc", "nui", "lang", "ban", "thon",
  "thue", "xe", "may", "o", "to", "motorbike", "bike", "scooter", "rental", "tour",
  "ha", "giang", "tuyen", "quang", "viet", "nam", "vietnam", "tinh", "huyen", "xa", "phuong",
  "thi", "tran", "tp", "tt", "khu", "du", "lich", "sinh", "thai", "pho", "co", "trung", "tam",
  "dong", "van", "meo", "vac", "quan", "ba", "yen", "minh", "lung", "cu", "du", "gia",
  "hoang", "su", "phi", "bac", "me", "sung", "la", "bang", "sa", "phin", "pa", "vi",
  "lo", "chai", "nam", "dam", "duong", "so", "ngo", "to", "km", "tai", "o", "va", "cua",
]);

const REJECTED_STADIA_LAYERS = new Set([
  "locality",
  "localadmin",
  "county",
  "region",
  "macroregion",
  "country",
  "macrocounty",
  "borough",
  "neighbourhood",
  "postalcode",
]);

const REJECTED_NOMINATIM_ADDRESSTYPES = new Set([
  "country",
  "state",
  "province",
  "region",
  "county",
  "district",
  "municipality",
  "city",
  "town",
  "village",
  "suburb",
  "quarter",
  "hamlet",
  "commune",
]);

export function isInHaGiangBbox(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= HA_GIANG_GEOCODE_BBOX.minLat &&
    latitude <= HA_GIANG_GEOCODE_BBOX.maxLat &&
    longitude >= HA_GIANG_GEOCODE_BBOX.minLng &&
    longitude <= HA_GIANG_GEOCODE_BBOX.maxLng
  );
}

export function isValidGoogleMapsHref(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!GOOGLE_MAPS_HOSTS.test(host)) return false;
    if (host === "goo.gl") return parsed.pathname.startsWith("/maps/");
    if (host === "maps.app.goo.gl") return parsed.pathname.length > 1;
    return parsed.pathname.startsWith("/maps") || host.startsWith("maps.google.");
  } catch {
    return false;
  }
}

export function cleanAddressForDisplayOrGeocode(rawAddress?: string | null): string | null {
  if (!rawAddress) return null;
  let cleaned = rawAddress
    .replace(/\([^)]{1,120}\)/gu, " ")
    .replace(/(?:0[235789]\d{1,2}[.\s-]?\d{3}[.\s-]?\d{3,4}|1[89]00[.\s-]?\d{4,6})/gu, " ")
    .replace(/\s*[–—-]\s*(?:cách|đối\s*diện|gần|phía\s*sau|bên\s*cạnh|đi\s*vào).*$/iu, "")
    .replace(/^(?:địa\s*chỉ|vị\s*trí)\s*[:：\-–]?\s*/iu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^[,.;:\-–\s]+|[,.;:\-–\s]+$/gu, "");
  if (cleaned.length < 4) return null;
  const folded = foldVietnamese(cleaned);
  if (
    folded === "ha giang" ||
    folded === "tinh ha giang" ||
    folded === "viet nam" ||
    folded === "ha giang viet nam"
  ) {
    return null;
  }
  return cleaned.slice(0, 200);
}

/**
 * Builds a persisted Google Maps URL stored inside each crawled catalog snapshot (ADR-71).
 * Keeps an authentic extracted Google Maps URL when available; otherwise builds a normalized
 * place search URL (`Name, Address/Cluster, Hà Giang`) so opening Google Maps displays the real
 * venue card (photos, reviews, hours) instead of a bare coordinate pin.
 */
export function buildCrawledGoogleMapsUrl(input: {
  name: string;
  address?: string | null;
  clusterName?: string | null;
  extractedUrl?: string | null;
}): string {
  if (isValidGoogleMapsHref(input.extractedUrl)) {
    return input.extractedUrl.trim();
  }
  const parts: string[] = [];
  const name = input.name.replace(/\s+/gu, " ").trim();
  if (name) parts.push(name);

  const cleanAddr = cleanAddressForDisplayOrGeocode(input.address);
  const foldedName = foldVietnamese(name);

  if (cleanAddr && !foldedName.includes(foldVietnamese(cleanAddr))) {
    parts.push(cleanAddr);
  } else if (input.clusterName?.trim()) {
    const cluster = input.clusterName.trim();
    if (!foldedName.includes(foldVietnamese(cluster))) {
      parts.push(cluster);
    }
  }

  const joinedFolded = foldVietnamese(parts.join(" "));
  if (!joinedFolded.includes("ha giang") && !joinedFolded.includes("tuyen quang")) {
    parts.push("Hà Giang");
  }

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(", "))}`;
}

export type ExtractedHtmlMapsInfo = {
  url: string | null;
  latitude: number | null;
  longitude: number | null;
};

/**
 * Extracts embedded Google Maps links or iframe coordinates directly from a crawled article HTML slice.
 * Coordinates are validated against the Hà Giang bbox and `<= 25 km` from the assigned cluster centroid.
 */
export function extractGoogleMapsFromHtml(
  sectionHtml: string,
  clusterId: HaGiangClusterId,
): ExtractedHtmlMapsInfo {
  if (!sectionHtml) return { url: null, latitude: null, longitude: null };
  const cluster = CLUSTER_BY_ID.get(clusterId);
  const urlMatches = [
    ...sectionHtml.matchAll(
      /(?:href|src)=["'](https:\/\/(?:(?:www\.|maps\.)?google\.com(?:\.vn)?\/maps[^"'\s<>]{1,600}|maps\.app\.goo\.gl\/[^"'\s<>]{2,120}|goo\.gl\/maps\/[^"'\s<>]{2,120}))["']/giu,
    ),
  ];

  let validUrl: string | null = null;
  let coords: { latitude: number; longitude: number } | null = null;

  for (const m of urlMatches) {
    const raw = (m[1] ?? "").replace(/&amp;/gu, "&").trim();
    if (!isValidGoogleMapsHref(raw)) continue;
    if (!validUrl && !raw.includes("/embed")) {
      validUrl = raw;
    }
    const patterns = [
      /!3d(2[23]\.\d{3,8})!4d(10[45]\.\d{3,8})/u,
      /[?&](?:q|ll|destination)=(2[23]\.\d{3,8})(?:,|%2C)(10[45]\.\d{3,8})/iu,
      /@(2[23]\.\d{3,8}),(10[45]\.\d{3,8})/u,
    ];
    for (const pat of patterns) {
      const cm = pat.exec(raw);
      if (!cm) continue;
      const lat = Number(cm[1]);
      const lng = Number(cm[2]);
      if (!isInHaGiangBbox(lat, lng)) continue;
      if (cluster && haversine(cluster, { latitude: lat, longitude: lng }) > MAX_CLUSTER_DEVIATION_KM) {
        continue;
      }
      coords = { latitude: roundCoord(lat), longitude: roundCoord(lng) };
      if (!validUrl) validUrl = raw;
      break;
    }
    if (coords) break;
  }

  return {
    url: validUrl,
    latitude: coords?.latitude ?? null,
    longitude: coords?.longitude ?? null,
  };
}

export function roundCoord(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}

export function distinctiveTokens(text: string): string[] {
  const folded = foldVietnamese(text);
  if (!folded) return [];
  return [
    ...new Set(
      folded
        .replace(/[^a-z0-9]+/gu, " ")
        .trim()
        .split(/\s+/u)
        .filter(t => t.length >= 2 && !GENERIC_PLACE_TOKENS.has(t)),
    ),
  ];
}

export function computeGeocodeQueryHash(input: {
  name: string;
  address?: string | null;
  clusterId: HaGiangClusterId;
}): { queryHash: string; normalizedText: string } {
  const cleanAddr = cleanAddressForDisplayOrGeocode(input.address) ?? "";
  const normalizedText = foldVietnamese(`${input.clusterId}|${input.name}|${cleanAddr}`)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 320);
  const queryHash = createHash("sha256").update(normalizedText).digest("hex");
  return { queryHash, normalizedText };
}

export function buildGeocodeQueries(input: {
  name: string;
  address?: string | null;
  clusterName: string;
}): Array<{ text: string; mode: "NAME_AND_ADDRESS" | "ADDRESS_ONLY" | "NAME_AND_CLUSTER" }> {
  const queries: Array<{ text: string; mode: "NAME_AND_ADDRESS" | "ADDRESS_ONLY" | "NAME_AND_CLUSTER" }> = [];
  const seen = new Set<string>();
  const add = (text: string, mode: "NAME_AND_ADDRESS" | "ADDRESS_ONLY" | "NAME_AND_CLUSTER") => {
    const clean = text.replace(/\s+/gu, " ").trim();
    const key = foldVietnamese(clean);
    if (!clean || !key || seen.has(key)) return;
    seen.add(key);
    queries.push({ text: clean, mode });
  };

  const name = input.name.replace(/\s+/gu, " ").trim();
  const cleanAddr = cleanAddressForDisplayOrGeocode(input.address);
  const ensureHaGiang = (s: string) =>
    /ha\s+giang|tuyen\s+quang/u.test(foldVietnamese(s)) ? s : `${s}, Hà Giang`;

  if (cleanAddr) {
    const fixedAddr = cleanAddr.replace(/\bNặm\s*,\s*Đăm\b/giu, "Nặm Đăm");
    add(ensureHaGiang(`${name}, ${fixedAddr}`), "NAME_AND_ADDRESS");
    // Always append a shorter `Name, Cluster, Hà Giang` fallback so blog typos or verbose ward labels
    // don't prevent matching a real POI indexed under its name + district (e.g. "Lý Quốc Thắng Homestay, Quản Bạ").
    const nameClusterBase = foldVietnamese(name).includes(foldVietnamese(input.clusterName))
      ? name
      : `${name}, ${input.clusterName}`;
    add(ensureHaGiang(nameClusterBase), "NAME_AND_CLUSTER");

    // Only try pure address query if address contains a street/number/hamlet (not just "Trung tâm Đồng Văn")
    const addrFolded = foldVietnamese(fixedAddr);
    const hasSpecificStreet =
      /\b(?:\d+[a-z]?|duong|pho|ngo|to\s+\d+|thon|ban|lang|km\s*\d+|quoc\s+lo|ql\s*\d+|nguyen|tran|le|ly|hoang|minh\s+khai|quang\s+trung)\b/u.test(
        addrFolded,
      );
    if (hasSpecificStreet) {
      const withCluster = addrFolded.includes(foldVietnamese(input.clusterName))
        ? fixedAddr
        : `${fixedAddr}, ${input.clusterName}`;
      add(ensureHaGiang(withCluster), "ADDRESS_ONLY");
    }
  } else {
    const base = foldVietnamese(name).includes(foldVietnamese(input.clusterName))
      ? name
      : `${name}, ${input.clusterName}`;
    add(ensureHaGiang(base), "NAME_AND_CLUSTER");
  }

  return queries;
}

export type RawGeocodeCandidate = {
  provider: "STADIA" | "NOMINATIM";
  latitude: number;
  longitude: number;
  name: string;
  displayName: string;
  layer: string;
  precision: "point" | "centroid" | "unknown";
  street?: string | null;
  addressType?: string | null;
};

const PARENT_DISTRICT_COMPAT: Partial<Record<HaGiangClusterId, readonly HaGiangClusterId[]>> = {
  "lung-cu": ["dong-van"],
  "sung-la-pho-bang": ["dong-van"],
  "du-gia": ["yen-minh"],
};

function isCompatibleDistrict(expected: HaGiangClusterId, observed: HaGiangClusterId): boolean {
  if (expected === observed) return true;
  if (PARENT_DISTRICT_COMPAT[expected]?.includes(observed)) return true;
  if (PARENT_DISTRICT_COMPAT[observed]?.includes(expected)) return true;
  return false;
}

/**
 * Mandatory 4-layer Sanity Gate (ADR-71):
 * 1. Inside Hà Giang bounding box (`22.0..23.5`, `104.2..105.7`).
 * 2. Concrete point/address/street precision (rejects locality/county/province centroids).
 * 3. Within `<= 25 km` Haversine of the item's assigned cluster centroid AND no explicit conflicting district.
 * 4. Identity match: POI candidates must share distinctive name tokens with the crawled venue;
 *    street/address candidates must match a street or address token present in the raw address.
 */
export function validateGeocodeCandidate(
  candidate: RawGeocodeCandidate,
  context: {
    name: string;
    address?: string | null;
    clusterId: HaGiangClusterId;
    queryMode: "NAME_AND_ADDRESS" | "ADDRESS_ONLY" | "NAME_AND_CLUSTER";
  },
): boolean {
  // Gate 1: Hà Giang BBox
  if (!isInHaGiangBbox(candidate.latitude, candidate.longitude)) return false;

  // Gate 2: Anti-Centroid / concrete layer check
  if (candidate.precision === "centroid") return false;
  const layer = candidate.layer.toLowerCase();
  if (candidate.provider === "STADIA") {
    if (REJECTED_STADIA_LAYERS.has(layer)) return false;
  } else {
    const addrType = (candidate.addressType ?? "").toLowerCase();
    if (layer === "boundary" || layer === "place") return false;
    if (addrType && REJECTED_NOMINATIM_ADDRESSTYPES.has(addrType)) return false;
  }

  // Gate 3: Cluster proximity <= 25 km + explicit district consistency
  const cluster = CLUSTER_BY_ID.get(context.clusterId);
  if (cluster) {
    const distKm = haversine(cluster, {
      latitude: candidate.latitude,
      longitude: candidate.longitude,
    });
    if (distKm > MAX_CLUSTER_DEVIATION_KM) return false;
  }
  const observedCluster = matchClusterInText(candidate.displayName);
  if (observedCluster && !isCompatibleDistrict(context.clusterId, observedCluster.clusterId)) {
    return false;
  }

  // Gate 4: Identity / street token match
  const itemTokens = distinctiveTokens(context.name);
  const candTokens = distinctiveTokens(candidate.name);
  const isAddressOrStreet =
    layer === "address" ||
    layer === "street" ||
    layer === "highway" ||
    candidate.addressType === "road" ||
    candidate.addressType === "house_number";

  if (isAddressOrStreet) {
    if (context.queryMode === "NAME_AND_CLUSTER") return false;
    const cleanAddr = cleanAddressForDisplayOrGeocode(context.address);
    if (!cleanAddr) return false;
    const addrFolded = foldVietnamese(cleanAddr);
    const streetText = foldVietnamese(candidate.street || candidate.name);
    const streetWords = streetText
      .replace(/[^a-z0-9]+/gu, " ")
      .trim()
      .split(/\s+/u)
      .filter(w => w.length >= 2 && !GENERIC_PLACE_TOKENS.has(w));
    if (streetWords.length === 0) return false;
    const streetHits = streetWords.filter(w => addrFolded.includes(w)).length;
    return streetHits / streetWords.length >= 0.5;
  }

  // POI / venue / tourism / amenity candidate: require distinctive name overlap
  if (itemTokens.length === 0 || candTokens.length === 0) {
    const normItem = foldVietnamese(context.name).replace(/[^a-z0-9]+/gu, " ").trim();
    const normCand = foldVietnamese(candidate.name).replace(/[^a-z0-9]+/gu, " ").trim();
    return Boolean(normItem && normCand && (normItem === normCand || normCand.includes(normItem) || normItem.includes(normCand)));
  }

  const candSet = new Set(candTokens);
  const shared = itemTokens.filter(t => candSet.has(t));
  if (shared.length === 0) return false;

  const minRatio = shared.length / Math.min(itemTokens.length, candTokens.length);
  const maxRatio = shared.length / Math.max(itemTokens.length, candTokens.length);
  if (itemTokens.length === 1) {
    return shared.length === 1 && candTokens.length === 1;
  }
  return minRatio >= 0.6 && maxRatio >= 0.45 && (shared.length >= 2 || itemTokens.length <= 2);
}

const stadiaResponseSchema = z.object({
  features: z
    .array(
      z.object({
        geometry: z.object({
          coordinates: z.tuple([z.number(), z.number()]),
        }),
        properties: z.object({
          name: z.string().min(1).max(400),
          layer: z.string().max(64).optional(),
          precision: z.string().max(32).optional(),
          coarse_location: z.string().max(400).optional(),
          street: z.string().max(200).optional(),
        }),
      }),
    )
    .max(10),
});

const nominatimResponseSchema = z
  .array(
    z.object({
      lat: z.string().max(32),
      lon: z.string().max(32),
      name: z.string().max(400).optional(),
      display_name: z.string().min(1).max(1000),
      class: z.string().max(64).optional(),
      type: z.string().max(64).optional(),
      addresstype: z.string().max(64).optional(),
    }),
  )
  .max(10);

export type GeocodeProviders = {
  stadiaApiKey?: string | null;
  nominatimEndpoint?: string;
  nominatimContact?: string | null;
  fetcher?: typeof fetch;
  /** Polite delay before Nominatim requests (default 1100ms, override to 0 in unit tests). */
  nominatimDelayMs?: number;
  /** Polite pacing between Stadia requests (default 120ms, override to 0 in unit tests). */
  stadiaDelayMs?: number;
};

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function queryStadiaGeocode(
  text: string,
  apiKey: string,
  fetcher: typeof fetch = fetch,
): Promise<RawGeocodeCandidate[]> {
  try {
    const url = new URL("https://api.stadiamaps.com/geocoding/v2/search");
    url.searchParams.set("text", text);
    url.searchParams.set("boundary.country", "VN");
    url.searchParams.set("boundary.rect.min_lat", String(HA_GIANG_GEOCODE_BBOX.minLat));
    url.searchParams.set("boundary.rect.max_lat", String(HA_GIANG_GEOCODE_BBOX.maxLat));
    url.searchParams.set("boundary.rect.min_lon", String(HA_GIANG_GEOCODE_BBOX.minLng));
    url.searchParams.set("boundary.rect.max_lon", String(HA_GIANG_GEOCODE_BBOX.maxLng));
    url.searchParams.set("lang", "vi");
    url.searchParams.set("size", "4");

    const res = await fetcher(url, {
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
      cache: "no-store",
      headers: {
        accept: "application/json",
        authorization: `Stadia-Auth ${apiKey}`,
      },
    });
    if (!res.ok) return [];
    const parsed = stadiaResponseSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    return parsed.data.features.map(f => {
      const [longitude, latitude] = f.geometry.coordinates;
      const p = f.properties;
      const precision: RawGeocodeCandidate["precision"] =
        p.precision === "point" ? "point" : p.precision === "centroid" ? "centroid" : "unknown";
      return {
        provider: "STADIA" as const,
        latitude: roundCoord(latitude),
        longitude: roundCoord(longitude),
        name: p.name.trim(),
        displayName: [p.name, p.coarse_location].filter(Boolean).join(", ").slice(0, 300),
        layer: (p.layer ?? "unknown").toLowerCase(),
        precision,
        street: p.street ?? null,
      };
    });
  } catch {
    return [];
  }
}

export async function queryNominatimGeocode(
  text: string,
  options: { endpoint: string; contact: string; fetcher?: typeof fetch },
): Promise<RawGeocodeCandidate[]> {
  try {
    const url = new URL(options.endpoint);
    url.searchParams.set("q", text);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("countrycodes", "vn");
    url.searchParams.set("viewbox", `${HA_GIANG_GEOCODE_BBOX.minLng},${HA_GIANG_GEOCODE_BBOX.maxLat},${HA_GIANG_GEOCODE_BBOX.maxLng},${HA_GIANG_GEOCODE_BBOX.minLat}`);
    url.searchParams.set("bounded", "1");
    url.searchParams.set("limit", "4");

    const res = await (options.fetcher ?? fetch)(url, {
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
      cache: "no-store",
      headers: {
        "user-agent": `KLTN-HaGiang-Crawler/1.0 (${options.contact})`,
        accept: "application/json",
        "accept-language": "vi,en;q=0.8",
      },
    });
    if (!res.ok) return [];
    const parsed = nominatimResponseSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    const out: RawGeocodeCandidate[] = [];
    for (const item of parsed.data) {
      const latitude = Number(item.lat);
      const longitude = Number(item.lon);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
      out.push({
        provider: "NOMINATIM",
        latitude: roundCoord(latitude),
        longitude: roundCoord(longitude),
        name: (item.name || item.display_name.split(",")[0] || "").trim(),
        displayName: item.display_name.trim().slice(0, 300),
        layer: (item.class ?? "unknown").toLowerCase(),
        precision: "point",
        addressType: (item.addresstype ?? item.type ?? null)?.toLowerCase() ?? null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export type LocalOsmMatchCandidate = {
  name: string;
  clusterId: HaGiangClusterId;
  latitude: number;
  longitude: number;
  address?: string | null;
};

/**
 * Matches a blog-crawled place against already-fetched Hà Giang OSM POIs in the same cluster
 * using normalized distinctive tokens (`0` external geocode requests).
 */
export function matchLocalOsmPoi(
  item: { name: string; clusterId: HaGiangClusterId },
  osmPois: readonly LocalOsmMatchCandidate[],
): LocalOsmMatchCandidate | null {
  if (osmPois.length === 0) return null;
  const itemFolded = foldVietnamese(item.name).replace(/[^a-z0-9]+/gu, " ").trim();
  const itemTokens = distinctiveTokens(item.name);

  let best: LocalOsmMatchCandidate | null = null;
  let bestScore = 0;

  for (const poi of osmPois) {
    if (poi.clusterId !== item.clusterId) continue;
    const poiFolded = foldVietnamese(poi.name).replace(/[^a-z0-9]+/gu, " ").trim();
    if (!poiFolded) continue;
    if (poiFolded === itemFolded) return poi;

    const poiTokens = distinctiveTokens(poi.name);
    if (itemTokens.length === 0 || poiTokens.length === 0) continue;
    const poiSet = new Set(poiTokens);
    const shared = itemTokens.filter(t => poiSet.has(t));
    if (shared.length === 0) continue;

    const union = new Set([...itemTokens, ...poiTokens]).size;
    const jaccard = shared.length / union;
    const minRatio = shared.length / Math.min(itemTokens.length, poiTokens.length);
    const matches =
      (shared.length >= 2 && minRatio >= 0.75) ||
      (itemTokens.length === 1 && poiTokens.length === 1 && shared.length === 1) ||
      jaccard >= 0.75;
    if (matches && jaccard > bestScore) {
      bestScore = jaccard;
      best = poi;
    }
  }

  return best;
}

export type GeocodableCrawledPlace = {
  itemKey: string;
  name: string;
  clusterId: HaGiangClusterId;
  clusterName: string;
  address: string | null;
  latitude: number;
  longitude: number;
  googleMapsUrl?: string | null;
  coordinateSource?: CrawledCoordinateSource | null;
  geocodedAt?: string | null;
};

export type GeocodeEnrichmentStats = {
  total: number;
  preciseCount: number;
  htmlLinked: number;
  osmMatched: number;
  inheritedFromPrevious: number;
  cacheHits: number;
  cacheMisses: number;
  liveGeocoded: number;
  liveMisses: number;
  clusterFallback: number;
  budgetDeferred: number;
};

export function resolveEnvGeocodeProviders(overrides?: GeocodeProviders): GeocodeProviders {
  return {
    stadiaApiKey: overrides?.stadiaApiKey !== undefined ? overrides.stadiaApiKey : (process.env.STADIA_MAPS_API_KEY?.trim() || null),
    nominatimEndpoint:
      overrides?.nominatimEndpoint ??
      (process.env.NOMINATIM_SEARCH_ENDPOINT?.trim() || "https://nominatim.openstreetmap.org/search"),
    nominatimContact:
      overrides?.nominatimContact !== undefined
        ? overrides.nominatimContact
        : (process.env.NOMINATIM_CONTACT?.trim() || "https://ha-giang-travel-assistant.local/contact"),
    fetcher: overrides?.fetcher ?? fetch,
    nominatimDelayMs: overrides?.nominatimDelayMs ?? 1_100,
    stadiaDelayMs: overrides?.stadiaDelayMs ?? 120,
  };
}

/**
 * Enriches crawled place items with deterministic coordinates and persisted `googleMapsUrl` (ADR-71):
 * 0. Already precise (`HTML_LINK` / `OSM_OVERPASS`) -> keep coords.
 * 1. Carry forward precise coordinates from `previousItems` when `(itemKey, address)` is unchanged.
 * 2. Local name+cluster match against already-fetched OSM POIs (`0` network calls).
 * 3. Batch read persistent DB `crawler_geocode_cache` (90d HIT / 14d MISS).
 * 4. Bounded live lookup (Stadia -> Nominatim) guarded by the 4-layer Sanity Gate, persisting results to cache.
 * 5. Always persists `googleMapsUrl` and `coordinateSource` (`CLUSTER_FALLBACK` when unresolved).
 */
export async function enrichCrawledPlacesWithGeocoding<T extends GeocodableCrawledPlace>(options: {
  items: readonly T[];
  previousItems?: readonly GeocodableCrawledPlace[] | null;
  osmPois?: readonly LocalOsmMatchCandidate[];
  store?: CrawlerStore | null;
  providers?: GeocodeProviders;
  /** Max uncached live geocode calls in this run (default 60; set Infinity for CLI backfill). */
  maxLiveLookups?: number;
  /** Set true to skip live external geocoders (used in offline tests or when disabled). */
  disableLiveGeocoding?: boolean;
  now?: () => Date;
  onLog?: (message: string) => void;
}): Promise<{ items: T[]; stats: GeocodeEnrichmentStats }> {
  const now = (options.now ?? (() => new Date()))();
  const nowIso = now.toISOString();
  const maxLive = options.disableLiveGeocoding
    ? 0
    : (options.maxLiveLookups ?? DEFAULT_GEOCODE_BUDGET_PER_RUN);
  const providers = resolveEnvGeocodeProviders(options.providers);
  const osmPois = options.osmPois ?? [];

  const prevByKey = new Map<string, GeocodableCrawledPlace>();
  for (const prev of options.previousItems ?? []) {
    prevByKey.set(prev.itemKey, prev);
  }

  const stats: GeocodeEnrichmentStats = {
    total: options.items.length,
    preciseCount: 0,
    htmlLinked: 0,
    osmMatched: 0,
    inheritedFromPrevious: 0,
    cacheHits: 0,
    cacheMisses: 0,
    liveGeocoded: 0,
    liveMisses: 0,
    clusterFallback: 0,
    budgetDeferred: 0,
  };

  // Pre-compute query hashes for items that still need resolution
  type PendingEntry = {
    index: number;
    item: T;
    queryHash: string;
    normalizedText: string;
  };
  const resolved: T[] = options.items.map(item => ({ ...item }));
  const pending: PendingEntry[] = [];

  for (let i = 0; i < resolved.length; i += 1) {
    const item = resolved[i]!;
    const currentSource = item.coordinateSource ?? null;

    // Step 0: Already precise from HTML link or OSM Overpass source
    if (currentSource === "HTML_LINK" || currentSource === "OSM_OVERPASS") {
      if (currentSource === "HTML_LINK") stats.htmlLinked += 1;
      else stats.osmMatched += 1;
      resolved[i] = {
        ...item,
        latitude: roundCoord(item.latitude),
        longitude: roundCoord(item.longitude),
        coordinateSource: currentSource,
        geocodedAt: item.geocodedAt ?? nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl,
        }),
      };
      continue;
    }

    // Step 1: Inherit precise coords from previous active snapshot when address didn't change
    const prev = prevByKey.get(item.itemKey);
    const prevAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(prev?.address) ?? "");
    const currAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(item.address) ?? "");
    if (
      prev &&
      isPreciseCoordinateSource(prev.coordinateSource) &&
      prevAddrNorm === currAddrNorm &&
      isInHaGiangBbox(prev.latitude, prev.longitude)
    ) {
      stats.inheritedFromPrevious += 1;
      resolved[i] = {
        ...item,
        latitude: roundCoord(prev.latitude),
        longitude: roundCoord(prev.longitude),
        coordinateSource: prev.coordinateSource!,
        geocodedAt: prev.geocodedAt ?? nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl ?? prev.googleMapsUrl,
        }),
      };
      continue;
    }

    // Step 2: Local match against OSM POIs in the same cluster (0 network calls)
    const osmHit = matchLocalOsmPoi(item, osmPois);
    if (osmHit && isInHaGiangBbox(osmHit.latitude, osmHit.longitude)) {
      stats.osmMatched += 1;
      resolved[i] = {
        ...item,
        address: item.address ?? osmHit.address ?? null,
        latitude: roundCoord(osmHit.latitude),
        longitude: roundCoord(osmHit.longitude),
        coordinateSource: "OSM_OVERPASS",
        geocodedAt: nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address ?? osmHit.address ?? null,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl,
        }),
      };
      continue;
    }

    const { queryHash, normalizedText } = computeGeocodeQueryHash({
      name: item.name,
      address: item.address,
      clusterId: item.clusterId,
    });
    pending.push({ index: i, item, queryHash, normalizedText });
  }

  // Step 3: Batch DB cache lookup
  const cacheMap: Map<string, CrawlerGeocodeCacheRecord> =
    pending.length > 0 && options.store?.getGeocodeCacheBatch
      ? await options.store.getGeocodeCacheBatch(
          pending.map(p => p.queryHash),
          now,
        ).catch(() => new Map<string, CrawlerGeocodeCacheRecord>())
      : new Map();

  const toGeocodeLive: PendingEntry[] = [];
  for (const entry of pending) {
    const cached = cacheMap.get(entry.queryHash);
    if (cached) {
      if (
        cached.status === "HIT" &&
        cached.latitude !== null &&
        cached.longitude !== null &&
        cached.provider &&
        isInHaGiangBbox(cached.latitude, cached.longitude)
      ) {
        stats.cacheHits += 1;
        resolved[entry.index] = {
          ...entry.item,
          latitude: roundCoord(cached.latitude),
          longitude: roundCoord(cached.longitude),
          coordinateSource: cached.provider,
          geocodedAt: cached.fetchedAt,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: entry.item.name,
            address: entry.item.address,
            clusterName: entry.item.clusterName,
            extractedUrl: entry.item.googleMapsUrl,
          }),
        };
      } else {
        stats.cacheMisses += 1;
        resolved[entry.index] = {
          ...entry.item,
          latitude: roundCoord(entry.item.latitude),
          longitude: roundCoord(entry.item.longitude),
          coordinateSource: "CLUSTER_FALLBACK",
          geocodedAt: cached.fetchedAt,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: entry.item.name,
            address: entry.item.address,
            clusterName: entry.item.clusterName,
            extractedUrl: entry.item.googleMapsUrl,
          }),
        };
      }
      continue;
    }
    toGeocodeLive.push(entry);
  }

  // Step 4: Bounded live geocode (Stadia -> Nominatim) with 4-layer Sanity Gate
  const upserts: CrawlerGeocodeCacheUpsertInput[] = [];
  let liveUsed = 0;
  let lastStadiaAt = 0;
  let lastNominatimAt = 0;
  const inRunMemo = new Map<string, { status: "HIT" | "MISS"; provider: GeocodeCacheProvider | null; latitude: number | null; longitude: number | null; displayName: string | null }>();

  for (const entry of toGeocodeLive) {
    const memo = inRunMemo.get(entry.queryHash);
    if (memo) {
      if (memo.status === "HIT" && memo.latitude !== null && memo.longitude !== null && memo.provider) {
        stats.cacheHits += 1;
        resolved[entry.index] = {
          ...entry.item,
          latitude: memo.latitude,
          longitude: memo.longitude,
          coordinateSource: memo.provider,
          geocodedAt: nowIso,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: entry.item.name,
            address: entry.item.address,
            clusterName: entry.item.clusterName,
            extractedUrl: entry.item.googleMapsUrl,
          }),
        };
      } else {
        resolved[entry.index] = {
          ...entry.item,
          latitude: roundCoord(entry.item.latitude),
          longitude: roundCoord(entry.item.longitude),
          coordinateSource: "CLUSTER_FALLBACK",
          geocodedAt: nowIso,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: entry.item.name,
            address: entry.item.address,
            clusterName: entry.item.clusterName,
            extractedUrl: entry.item.googleMapsUrl,
          }),
        };
      }
      continue;
    }

    if (liveUsed >= maxLive || (!providers.stadiaApiKey && !providers.nominatimContact)) {
      if (liveUsed >= maxLive && maxLive > 0) stats.budgetDeferred += 1;
      resolved[entry.index] = {
        ...entry.item,
        latitude: roundCoord(entry.item.latitude),
        longitude: roundCoord(entry.item.longitude),
        coordinateSource: "CLUSTER_FALLBACK",
        geocodedAt: null,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: entry.item.name,
          address: entry.item.address,
          clusterName: entry.item.clusterName,
          extractedUrl: entry.item.googleMapsUrl,
        }),
      };
      continue;
    }

    liveUsed += 1;
    const queries = buildGeocodeQueries({
      name: entry.item.name,
      address: entry.item.address,
      clusterName: entry.item.clusterName,
    });

    let accepted: RawGeocodeCandidate | null = null;

    // Layer 3a: Try Stadia Geocoding v2 across the query cascade first (fast, indexes OSM + Pelias + WoF).
    // For NAME_AND_CLUSTER queries with Vietnamese diacritics, also try an ASCII-folded variant when accented
    // text misses — Stadia Pelias v2 occasionally fails to match certain accented Vietnamese POI tokens.
    if (providers.stadiaApiKey) {
      for (const q of queries) {
        const variants = [q.text];
        if (q.mode === "NAME_AND_CLUSTER") {
          const ascii = q.text
            .normalize("NFKD")
            .replace(/[\p{M}\p{Cf}]/gu, "")
            .replace(/đ/gu, "d")
            .replace(/Đ/gu, "D")
            .trim();
          if (ascii && ascii !== q.text) variants.push(ascii);
        }
        for (const textVariant of variants) {
          const wait = (providers.stadiaDelayMs ?? 120) - (Date.now() - lastStadiaAt);
          if (lastStadiaAt > 0 && wait > 0) await sleep(wait);
          lastStadiaAt = Date.now();
          const stadiaCands = await queryStadiaGeocode(textVariant, providers.stadiaApiKey, providers.fetcher);
          accepted =
            stadiaCands.find(c =>
              validateGeocodeCandidate(c, {
                name: entry.item.name,
                address: entry.item.address,
                clusterId: entry.item.clusterId,
                queryMode: q.mode,
              }),
            ) ?? null;
          if (accepted) break;
        }
        if (accepted) break;
      }
    }

    // Layer 3b: Nominatim/OSM fallback (polite >= 1.1s pacing).
    // When Stadia is configured, only fall back to Nominatim on the primary query for items with an explicit
    // cleaned address (since Stadia already indexes OSM POIs); when Stadia is unconfigured, try Nominatim for all items.
    const shouldTryNominatim =
      !accepted &&
      Boolean(providers.nominatimEndpoint && providers.nominatimContact) &&
      (!providers.stadiaApiKey || Boolean(cleanAddressForDisplayOrGeocode(entry.item.address)));

    if (shouldTryNominatim && queries[0]) {
      const q = queries[0];
      const wait = (providers.nominatimDelayMs ?? 1_100) - (Date.now() - lastNominatimAt);
      if (lastNominatimAt > 0 && wait > 0) await sleep(wait);
      lastNominatimAt = Date.now();
      const nomCands = await queryNominatimGeocode(q.text, {
        endpoint: providers.nominatimEndpoint!,
        contact: providers.nominatimContact!,
        fetcher: providers.fetcher,
      });
      accepted =
        nomCands.find(c =>
          validateGeocodeCandidate(c, {
            name: entry.item.name,
            address: entry.item.address,
            clusterId: entry.item.clusterId,
            queryMode: q.mode,
          }),
        ) ?? null;
    }

    if (accepted) {
      stats.liveGeocoded += 1;
      const cacheEntry = {
        status: "HIT" as const,
        provider: accepted.provider,
        latitude: accepted.latitude,
        longitude: accepted.longitude,
        displayName: accepted.displayName,
      };
      inRunMemo.set(entry.queryHash, cacheEntry);
      upserts.push({
        queryHash: entry.queryHash,
        normalizedText: entry.normalizedText,
        clusterId: entry.item.clusterId,
        ...cacheEntry,
        fetchedAt: nowIso,
        expiresAt: new Date(now.getTime() + GEOCODE_HIT_TTL_MS).toISOString(),
      });
      resolved[entry.index] = {
        ...entry.item,
        latitude: accepted.latitude,
        longitude: accepted.longitude,
        coordinateSource: accepted.provider,
        geocodedAt: nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: entry.item.name,
          address: entry.item.address,
          clusterName: entry.item.clusterName,
          extractedUrl: entry.item.googleMapsUrl,
        }),
      };
    } else {
      stats.liveMisses += 1;
      const cacheEntry = {
        status: "MISS" as const,
        provider: null,
        latitude: null,
        longitude: null,
        displayName: null,
      };
      inRunMemo.set(entry.queryHash, cacheEntry);
      upserts.push({
        queryHash: entry.queryHash,
        normalizedText: entry.normalizedText,
        clusterId: entry.item.clusterId,
        ...cacheEntry,
        fetchedAt: nowIso,
        expiresAt: new Date(now.getTime() + GEOCODE_MISS_TTL_MS).toISOString(),
      });
      resolved[entry.index] = {
        ...entry.item,
        latitude: roundCoord(entry.item.latitude),
        longitude: roundCoord(entry.item.longitude),
        coordinateSource: "CLUSTER_FALLBACK",
        geocodedAt: nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: entry.item.name,
          address: entry.item.address,
          clusterName: entry.item.clusterName,
          extractedUrl: entry.item.googleMapsUrl,
        }),
      };
    }
  }

  if (upserts.length > 0 && options.store?.upsertGeocodeCache) {
    await options.store.upsertGeocodeCache(upserts).catch(() => undefined);
  }

  for (const item of resolved) {
    if (isPreciseCoordinateSource(item.coordinateSource)) {
      stats.preciseCount += 1;
    } else {
      stats.clusterFallback += 1;
    }
  }

  options.onLog?.(
    `Định vị tọa độ & lưu URL bản đồ: ${stats.preciseCount}/${stats.total} mục chính xác ` +
      `(OSM ${stats.osmMatched}, HTML ${stats.htmlLinked}, cache/kế thừa ${stats.cacheHits + stats.inheritedFromPrevious}, geocode mới ${stats.liveGeocoded}, tâm cụm ${stats.clusterFallback}` +
      `${stats.budgetDeferred > 0 ? `, chờ lượt sau ${stats.budgetDeferred}` : ""}).`,
  );

  return { items: resolved, stats };
}
