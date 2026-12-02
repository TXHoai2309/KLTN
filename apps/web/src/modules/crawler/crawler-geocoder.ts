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
  "ADMIN_PIN",
  "GOOGLE_PLACES",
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
    source === "ADMIN_PIN" ||
    source === "GOOGLE_PLACES" ||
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
/** Google Maps Platform ToS Section 3.2.3b caps cached lat/lng at 30 days; place_id is indefinitely cacheable. */
export const GOOGLE_PLACES_COORD_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const GEOCODE_HIT_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const GEOCODE_MISS_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_GEOCODE_BUDGET_PER_RUN = 45;
/** Safe default web/Cron cap for Google Places Text Search Pro (5,000 free req/month). */
export const DEFAULT_GOOGLE_PLACES_BUDGET_PER_RUN = 40;
export const GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";
export const GOOGLE_PLACES_PRO_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.types";

const GOOGLE_MAPS_HOSTS = /^(?:www\.)?google\.com(?:\.vn)?$|^maps\.google\.com(?:\.vn)?$|^maps\.app\.goo\.gl$|^goo\.gl$/iu;
const GOOGLE_PLACE_ID_RE = /^[A-Za-z0-9_-]{12,300}$/u;

const EDITORIAL_TAGLINE_SUFFIX_RE =
  /\s*[–—-]\s*(?:khu\s+nghỉ\s+dưỡng\s+(?:mang|đẹp|sang)|địa\s+điểm\s+(?:check[\s-]*in|ăn\s+uống|lưu\s+trú|du\s+lịch)|nơi\s+(?:lưu\s+giữ|dừng\s+chân|nghỉ\s+dưỡng)|mang\s+[“"']|với\s+view\s+).*$/iu;

const JUNK_PLACE_NAME_PATTERNS: readonly RegExp[] = [
  /^(?:nhung|top\s+\d+|danh\s+sach|tong\s+hop|kinh\s+nghiem|review\s+|goi\s+y|bat\s+mi|kham\s+pha|diem\s+danh|nhac\s+den|mot\s+so\s+|cac\s+(?:homestay|quan|nha\s+hang|dia\s+diem))\b/u,
  /^dac\s+san\b.*\bnoi\s+tieng\b/u,
  /\b(?:gia\s+re|ngon\s+bo\s+re|dep\s+nhat|noi\s+tieng)\b.*\b20[12]\d\b/u,
  /^\d+\s+(?:cave|tree|year|years|ngay|dg|km)\b/u,
  /\b(?:ngay\s+dg|cong\s+ty\s+co\s+phan|tap\s+hoa|cua\s+hang\s+tien\s+loi|cam\s+do|karaoke|massage|cua\s+hang\s+vat\s+lieu)\b/u,
];

/**
 * Strips blog marketing taglines after a dash (e.g. `H'Mong Village – Khu nghỉ dưỡng mang "..."`)
 * while preserving genuine place subtitles (`Bà Hà - Bánh cuốn nóng`).
 */
export function stripEditorialTagline(rawName: string): string {
  return rawName
    .normalize("NFC")
    .replace(EDITORIAL_TAGLINE_SUFFIX_RE, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Detects listicle headings, editorial prose sentences, and spam OSM nodes that should never
 * enter crawled place catalogs or Google Maps queries (ADR-72).
 */
export function isJunkCrawledPlaceName(rawName: string): boolean {
  const cleaned = stripEditorialTagline(rawName);
  if (cleaned.length < 3 || cleaned.length > 88) return true;
  if (cleaned.split(/\s+/u).length > 12) return true;
  const folded = foldVietnamese(cleaned).replace(/[^a-z0-9\s]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (!folded || folded.length < 3) return true;
  return JUNK_PLACE_NAME_PATTERNS.some(re => re.test(folded));
}

export function isValidGooglePlaceId(value: unknown): value is string {
  return typeof value === "string" && GOOGLE_PLACE_ID_RE.test(value.trim());
}

/**
 * Distinguishes authentic place/pin Google Maps URLs (`/maps/place/...`, `maps.app.goo.gl/...`,
 * `?cid=...`, `?query_place_id=...`) from synthesized generic text-search URLs.
 */
export function isAuthenticGoogleMapsPinUrl(value: unknown): value is string {
  if (!isValidGoogleMapsHref(value)) return false;
  try {
    const parsed = new URL(value.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === "maps.app.goo.gl" || host === "goo.gl") return true;
    if (parsed.searchParams.has("query_place_id") || parsed.searchParams.has("cid") || parsed.searchParams.has("ftid")) {
      return true;
    }
    if (/\/maps\/place\//iu.test(parsed.pathname)) return true;
    if (/!3d2[23]\.\d+!4d10[45]\.\d+/u.test(value) || /@2[23]\.\d+,10[45]\.\d+/u.test(value)) return true;
    return false;
  } catch {
    return false;
  }
}

const GENERIC_PLACE_TOKENS = new Set([
  "homestay", "home", "stay", "hotel", "khach", "san", "nha", "nghi", "tro", "hang", "quan",
  "an", "com", "pho", "bun", "lau", "nuong", "cafe", "ca", "phe", "coffee", "tea", "tra",
  "bar", "pub", "resort", "lodge", "ecolodge", "bungalow", "villa", "hostel", "motel",
  "guesthouse", "guest", "house", "village", "garden", "panorama", "view", "retreat",
  "cho", "dem", "phien", "thac", "hang", "dong", "deo", "doc", "nui", "lang", "ban", "thon",
  "thue", "xe", "may", "o", "to", "motorbike", "bike", "scooter", "rental", "tour", "tours",
  "ha", "giang", "tuyen", "quang", "viet", "nam", "vietnam", "tinh", "huyen", "xa", "phuong",
  "thi", "tran", "tp", "tt", "khu", "du", "lich", "sinh", "thai", "pho", "co", "trung", "tam",
  "dong", "van", "meo", "vac", "quan", "ba", "yen", "minh", "lung", "cu", "du", "gia",
  "hoang", "su", "phi", "bac", "me", "sung", "la", "bang", "sa", "phin", "pa", "vi",
  "lo", "chai", "nam", "dam", "duong", "so", "ngo", "to", "km", "tai", "o", "va", "cua",
]);

/** Commune/hamlet place names that should NOT alone merge two differently named OSM venues. */
const COMMUNE_ONLY_OSM_TOKENS = new Set([
  "ma", "le", "pho", "cao", "lung", "tam", "quyet", "tien", "thong", "nguyen", "nam", "hong",
  "thanh", "thuy", "can", "ty", "xin", "man", "coc", "pai", "minh", "ngoc", "trang", "kim",
  "phuong", "do", "phuong", "thien", "ngoc", "duong", "then", "pa",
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

function cleanAddressForMapsSearchFallback(rawAddress?: string | null): string | null {
  const cleanAddr = cleanAddressForDisplayOrGeocode(rawAddress);
  if (!cleanAddr) return null;
  // Short, clean addresses (e.g. "31 Phố Cổ, Đồng Văn, Hà Giang") stay intact for search fidelity.
  const commaParts = cleanAddr.split(/\s*,\s*/u).filter(Boolean);
  if (cleanAddr.length <= 48 && commaParts.length <= 3) {
    return cleanAddr;
  }
  // Verbose 4-5 level legacy addresses ("Tổ 4, thị trấn Đồng Văn, huyện Đồng Văn, tỉnh Hà Giang")
  // often return empty on Google Maps after the 2025/2026 Hà Giang -> Tuyên Quang administrative rename.
  return null;
}

/**
 * Builds a persisted Google Maps URL stored inside each crawled catalog snapshot (ADR-71/72).
 *
 * Priority:
 * 1. Canonical `query_place_id` URL when a verified Google `place_id` is available (jumps straight to the 1 place card).
 * 2. Authentic extracted/admin Google Maps pin URL (`/maps/place/...`, `?cid=...`, `maps.app.goo.gl/...`).
 * 3. Direct coordinate pin (`?api=1&query=lat,lng`) when Google Places confirmed no listing exists
 *    yet precise GPS coordinates (OSM/Stadia/HTML) are available — eliminates zero-result clicks.
 * 4. Concise search URL (`<CleanName>, <ShortAddress or Cluster>, Hà Giang`).
 */
export function buildCrawledGoogleMapsUrl(input: {
  name: string;
  address?: string | null;
  clusterName?: string | null;
  extractedUrl?: string | null;
  googlePlaceId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinateSource?: CrawledCoordinateSource | null;
  preferCoordinatesFallback?: boolean;
}): string {
  const cleanName = stripEditorialTagline(input.name);
  if (isValidGooglePlaceId(input.googlePlaceId)) {
    const queryLabel = cleanName || input.clusterName?.trim() || "Hà Giang";
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryLabel)}&query_place_id=${encodeURIComponent(input.googlePlaceId.trim())}`;
  }
  if (isAuthenticGoogleMapsPinUrl(input.extractedUrl)) {
    return input.extractedUrl.trim();
  }
  if (
    input.preferCoordinatesFallback &&
    isPreciseCoordinateSource(input.coordinateSource) &&
    typeof input.latitude === "number" &&
    typeof input.longitude === "number" &&
    isInHaGiangBbox(input.latitude, input.longitude)
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${roundCoord(input.latitude)},${roundCoord(input.longitude)}`;
  }

  const parts: string[] = [];
  if (cleanName) parts.push(cleanName);

  const shortAddr = cleanAddressForMapsSearchFallback(input.address);
  const foldedName = foldVietnamese(cleanName);

  if (shortAddr && !foldedName.includes(foldVietnamese(shortAddr))) {
    parts.push(shortAddr);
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

export function extractCoordsFromGoogleMapsUrl(rawUrl: string): {
  latitude: number;
  longitude: number;
} | null {
  const patterns = [
    /!3d(2[23]\.\d{3,8})!4d(10[45]\.\d{3,8})/u,
    /[?&](?:q|ll|destination|query)=(2[23]\.\d{3,8})(?:,|%2C)(10[45]\.\d{3,8})/iu,
    /@(2[23]\.\d{3,8}),(10[45]\.\d{3,8})/u,
  ];
  for (const pat of patterns) {
    const cm = pat.exec(rawUrl);
    if (!cm) continue;
    const lat = Number(cm[1]);
    const lng = Number(cm[2]);
    if (isInHaGiangBbox(lat, lng)) {
      return { latitude: roundCoord(lat), longitude: roundCoord(lng) };
    }
  }
  return null;
}

export function extractPlaceIdFromGoogleMapsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const qp = parsed.searchParams.get("query_place_id")?.trim();
    if (isValidGooglePlaceId(qp)) return qp;
  } catch {
    // ignore malformed
  }
  return null;
}

/**
 * Safely validates and resolves an Admin-pasted Google Maps URL (including short `maps.app.goo.gl`
 * links via strict Google-host-only manual redirects) and auto-extracts Hà Giang coordinates + placeId.
 */
export async function resolveAdminGoogleMapsOverride(input: {
  rawUrl: string;
  latitude?: number | null;
  longitude?: number | null;
  fetcher?: typeof fetch;
}): Promise<
  | {
      ok: true;
      googleMapsUrl: string;
      googlePlaceId: string | null;
      latitude: number | null;
      longitude: number | null;
    }
  | { ok: false; reason: string }
> {
  const trimmed = input.rawUrl.trim();
  if (!isValidGoogleMapsHref(trimmed)) {
    return {
      ok: false,
      reason: "Liên kết phải là đường dẫn HTTPS hợp lệ của Google Maps (google.com/maps hoặc maps.app.goo.gl).",
    };
  }

  let effectiveUrl = trimmed;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (host === "maps.app.goo.gl" || host === "goo.gl") {
      const fetchFn = input.fetcher ?? fetch;
      let current = trimmed;
      for (let hop = 0; hop < 4; hop += 1) {
        const res = await fetchFn(current, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(6_000),
          headers: { accept: "text/html,application/xhtml+xml,*/*" },
        });
        const location = res.headers.get("location");
        if (!location || res.status < 300 || res.status >= 400) break;
        const resolvedNext = new URL(location, current).toString();
        if (!isValidGoogleMapsHref(resolvedNext)) break;
        current = resolvedNext;
        effectiveUrl = current;
        const nextHost = new URL(current).hostname.toLowerCase();
        if (nextHost !== "maps.app.goo.gl" && nextHost !== "goo.gl") break;
      }
    }
  } catch {
    // Keep the validated original short link if upstream redirect lookup fails transiently.
  }

  const extractedCoords = extractCoordsFromGoogleMapsUrl(effectiveUrl);
  const extractedPlaceId =
    extractPlaceIdFromGoogleMapsUrl(effectiveUrl) ?? extractPlaceIdFromGoogleMapsUrl(trimmed);

  let latitude: number | null = null;
  let longitude: number | null = null;
  if (input.latitude != null || input.longitude != null) {
    if (
      typeof input.latitude !== "number" ||
      typeof input.longitude !== "number" ||
      !isInHaGiangBbox(input.latitude, input.longitude)
    ) {
      return {
        ok: false,
        reason: "Tọa độ nhập tay phải nằm trong phạm vi địa lý Hà Giang (vĩ độ 22.0–23.5, kinh độ 104.2–105.7).",
      };
    }
    latitude = roundCoord(input.latitude);
    longitude = roundCoord(input.longitude);
  } else if (extractedCoords) {
    latitude = extractedCoords.latitude;
    longitude = extractedCoords.longitude;
  }

  return {
    ok: true,
    googleMapsUrl: effectiveUrl.slice(0, 1000),
    googlePlaceId: extractedPlaceId,
    latitude,
    longitude,
  };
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
    const found = extractCoordsFromGoogleMapsUrl(raw);
    if (found) {
      if (cluster && haversine(cluster, found) > MAX_CLUSTER_DEVIATION_KM) {
        continue;
      }
      coords = found;
      if (!validUrl) validUrl = raw;
      break;
    }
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
  googleMapsApiKey?: string | null;
  stadiaApiKey?: string | null;
  nominatimEndpoint?: string;
  nominatimContact?: string | null;
  fetcher?: typeof fetch;
  /** Polite pacing between Google Places requests (default 80ms, override to 0 in unit tests). */
  googlePlacesDelayMs?: number;
  /** Polite delay before Nominatim requests (default 1100ms, override to 0 in unit tests). */
  nominatimDelayMs?: number;
  /** Polite pacing between Stadia requests (default 120ms, override to 0 in unit tests). */
  stadiaDelayMs?: number;
};

const googlePlacesSearchResponseSchema = z.object({
  places: z
    .array(
      z.object({
        id: z.string().min(4).max(300),
        displayName: z.object({ text: z.string().max(400) }).optional(),
        formattedAddress: z.string().max(500).optional(),
        location: z.object({ latitude: z.number(), longitude: z.number() }),
        googleMapsUri: z.string().max(1000).optional(),
        types: z.array(z.string().max(80)).max(30).optional(),
      }),
    )
    .max(10)
    .optional(),
});

export type GooglePlaceSearchCandidate = {
  id: string;
  displayName: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  googleMapsUri: string | null;
  types: string[];
};

const REJECTED_GOOGLE_ONLY_TYPES = new Set([
  "locality",
  "sublocality",
  "sublocality_level_1",
  "sublocality_level_2",
  "administrative_area_level_1",
  "administrative_area_level_2",
  "administrative_area_level_3",
  "administrative_area_level_4",
  "political",
  "route",
  "country",
  "postal_code",
  "neighborhood",
  "colloquial_area",
  "geocode",
]);

const BOOKING_ROOM_SUBLISTING_RE =
  /\b(?:double\s+room|twin\s+room|single\s+room|triple\s+room|quadruple\s+room|bed\s+in\s+\d+-bed|shared\s+toilet|dormitory\s+room|private\s+room\s+with|bungalow\s+with\s+mountain|standard\s+room\s+-)\b/iu;

export function computeGooglePlacesQueryHash(input: {
  name: string;
  address?: string | null;
  clusterId: HaGiangClusterId;
}): { queryHash: string; normalizedText: string } {
  const cleanName = stripEditorialTagline(input.name);
  const cleanAddr = cleanAddressForDisplayOrGeocode(input.address) ?? "";
  const normalizedText = foldVietnamese(`gplaces|${input.clusterId}|${cleanName}|${cleanAddr}`)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 320);
  const queryHash = createHash("sha256").update(normalizedText).digest("hex");
  return { queryHash, normalizedText };
}

export function buildGooglePlacesRectangle(
  clusterId: HaGiangClusterId,
  osmAnchor?: { latitude: number; longitude: number } | null,
): { low: { latitude: number; longitude: number }; high: { latitude: number; longitude: number } } {
  const clamp = (lat: number, lng: number) => ({
    latitude: Math.min(HA_GIANG_GEOCODE_BBOX.maxLat, Math.max(HA_GIANG_GEOCODE_BBOX.minLat, lat)),
    longitude: Math.min(HA_GIANG_GEOCODE_BBOX.maxLng, Math.max(HA_GIANG_GEOCODE_BBOX.minLng, lng)),
  });
  if (osmAnchor && isInHaGiangBbox(osmAnchor.latitude, osmAnchor.longitude)) {
    const dLat = 0.045; // ~5 km
    const dLng = 0.05;
    return {
      low: clamp(osmAnchor.latitude - dLat, osmAnchor.longitude - dLng),
      high: clamp(osmAnchor.latitude + dLat, osmAnchor.longitude + dLng),
    };
  }
  const cluster = CLUSTER_BY_ID.get(clusterId);
  if (cluster) {
    const dLat = 0.24; // ~26 km
    const dLng = 0.27;
    return {
      low: clamp(cluster.latitude - dLat, cluster.longitude - dLng),
      high: clamp(cluster.latitude + dLat, cluster.longitude + dLng),
    };
  }
  return {
    low: { latitude: HA_GIANG_GEOCODE_BBOX.minLat, longitude: HA_GIANG_GEOCODE_BBOX.minLng },
    high: { latitude: HA_GIANG_GEOCODE_BBOX.maxLat, longitude: HA_GIANG_GEOCODE_BBOX.maxLng },
  };
}

export function buildGooglePlacesTextQuery(input: {
  name: string;
  address?: string | null;
  clusterName: string;
}): string {
  const cleanName = stripEditorialTagline(input.name);
  const foldedName = foldVietnamese(cleanName);
  const cluster = input.clusterName.trim();
  // Keep query concise and province-agnostic (works identically under both "Hà Giang" and 2025/2026 "Tuyên Quang"
  // since locationRestriction.rectangle already constrains results strictly to the cluster).
  const cleanAddr = cleanAddressForDisplayOrGeocode(input.address);
  if (cleanAddr) {
    const firstSeg = cleanAddr.split(/\s*,\s*/u)[0]?.trim() ?? "";
    const firstFolded = foldVietnamese(firstSeg);
    if (
      firstSeg.length >= 3 &&
      firstSeg.length <= 28 &&
      !foldedName.includes(firstFolded) &&
      !/^(?:to\s+\d+|so\s+\d+|trung\s+tam|pho\s+co|thi\s+tran|huyen|tinh)\b/u.test(firstFolded)
    ) {
      return `${cleanName}, ${firstSeg}`;
    }
  }
  if (cluster && !foldedName.includes(foldVietnamese(cluster))) {
    return `${cleanName}, ${cluster}`;
  }
  return cleanName;
}

export async function queryGooglePlacesTextSearch(
  textQuery: string,
  options: {
    apiKey: string;
    rectangle: { low: { latitude: number; longitude: number }; high: { latitude: number; longitude: number } };
    fetcher?: typeof fetch;
  },
): Promise<GooglePlaceSearchCandidate[]> {
  try {
    const res = await (options.fetcher ?? fetch)(GOOGLE_PLACES_TEXT_SEARCH_URL, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "X-Goog-Api-Key": options.apiKey,
        "X-Goog-FieldMask": GOOGLE_PLACES_PRO_FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery,
        languageCode: "vi",
        regionCode: "VN",
        pageSize: 5,
        locationRestriction: { rectangle: options.rectangle },
      }),
    });
    if (!res.ok) return [];
    const parsed = googlePlacesSearchResponseSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    return (parsed.data.places ?? [])
      .filter(p => isValidGooglePlaceId(p.id) && Boolean(p.displayName?.text?.trim()))
      .map(p => ({
        id: p.id.trim(),
        displayName: p.displayName!.text.trim(),
        formattedAddress: (p.formattedAddress ?? "").trim(),
        latitude: roundCoord(p.location.latitude),
        longitude: roundCoord(p.location.longitude),
        googleMapsUri: isValidGoogleMapsHref(p.googleMapsUri) ? p.googleMapsUri.trim() : null,
        types: p.types ?? [],
      }));
  } catch {
    return [];
  }
}

/**
 * 4-layer Sanity Gate & ranker for Google Places API (New) Text Search Pro candidates (ADR-72):
 * 1. Inside Hà Giang bbox.
 * 2. Concrete establishment/POI (rejects pure locality/political/route centroids).
 * 3. Within `<= 25 km` of cluster centroid (and `<= 3.5 km` of pure-OSM GPS anchor when present)
 *    with no incompatible explicit cluster conflict.
 * 4. Distinctive name-token identity overlap, ranking main properties ahead of Booking.com room sub-listings.
 */
export function selectBestGooglePlaceCandidate(
  candidates: readonly GooglePlaceSearchCandidate[],
  context: {
    name: string;
    clusterId: HaGiangClusterId;
    osmAnchor?: { latitude: number; longitude: number } | null;
  },
): GooglePlaceSearchCandidate | null {
  if (candidates.length === 0) return null;
  const cleanName = stripEditorialTagline(context.name);
  const normItem = foldVietnamese(cleanName).replace(/[^a-z0-9]+/gu, " ").trim();
  const itemTokens = distinctiveTokens(cleanName);
  const cluster = CLUSTER_BY_ID.get(context.clusterId);

  let best: GooglePlaceSearchCandidate | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    // Gate 1: Hà Giang BBox
    if (!isInHaGiangBbox(cand.latitude, cand.longitude)) continue;

    // Gate 2: Reject pure administrative/political/route results
    const types = cand.types.map(t => t.toLowerCase());
    if (types.length > 0 && types.every(t => REJECTED_GOOGLE_ONLY_TYPES.has(t))) continue;

    // Gate 3: Cluster proximity <= 25 km (and <= 3.5 km from pure-OSM anchor) + district compatibility
    let clusterDistKm = 0;
    if (cluster) {
      clusterDistKm = haversine(cluster, { latitude: cand.latitude, longitude: cand.longitude });
      if (clusterDistKm > MAX_CLUSTER_DEVIATION_KM) continue;
    }
    let osmDistKm: number | null = null;
    if (context.osmAnchor) {
      osmDistKm = haversine(context.osmAnchor, { latitude: cand.latitude, longitude: cand.longitude });
      if (osmDistKm > 3.5) continue;
    }
    const observedCluster = matchClusterInText(cand.formattedAddress);
    if (observedCluster && !isCompatibleDistrict(context.clusterId, observedCluster.clusterId)) {
      continue;
    }

    // Gate 4: Identity match
    const normCand = foldVietnamese(cand.displayName).replace(/[^a-z0-9]+/gu, " ").trim();
    const candTokens = distinctiveTokens(cand.displayName);
    const exactMatch = Boolean(normItem && normCand && normItem === normCand);

    let jaccard = 0;
    let minRatio = 0;

    if (exactMatch) {
      jaccard = 1;
      minRatio = 1;
    } else if (itemTokens.length === 0 || candTokens.length === 0) {
      if (!normItem || !normCand) continue;
      if (!normCand.includes(normItem) && !normItem.includes(normCand)) continue;
      jaccard = 0.7;
      minRatio = 0.85;
    } else {
      const candSet = new Set(candTokens);
      const shared = itemTokens.filter(t => candSet.has(t));
      if (shared.length === 0) continue;

      const union = new Set([...itemTokens, ...candTokens]).size;
      jaccard = shared.length / union;
      minRatio = shared.length / Math.min(itemTokens.length, candTokens.length);
      const maxRatio = shared.length / Math.max(itemTokens.length, candTokens.length);

      let accepted = false;
      if (itemTokens.length === 1) {
        accepted =
          shared.length === 1 &&
          (candTokens.length === 1 || (candTokens.length === 2 && (normCand.includes(normItem) || osmDistKm !== null)));
      } else {
        accepted = minRatio >= 0.6 && maxRatio >= 0.4 && (shared.length >= 2 || itemTokens.length <= 2);
      }
      if (!accepted) continue;
    }

    let score = jaccard * 100 + minRatio * 30;
    if (exactMatch) score += 25;
    if (BOOKING_ROOM_SUBLISTING_RE.test(cand.displayName)) score -= 60;
    if (osmDistKm !== null) {
      score -= osmDistKm * 4;
    } else {
      score -= clusterDistKm * 0.2;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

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
 * Tightened in ADR-72 so commune-only overlaps (e.g. `Má Lé`) never cross-match neighboring homestays.
 */
export function matchLocalOsmPoi(
  item: { name: string; clusterId: HaGiangClusterId },
  osmPois: readonly LocalOsmMatchCandidate[],
): LocalOsmMatchCandidate | null {
  if (osmPois.length === 0) return null;
  const cleanItemName = stripEditorialTagline(item.name);
  const itemFolded = foldVietnamese(cleanItemName).replace(/[^a-z0-9]+/gu, " ").trim();
  const itemTokens = distinctiveTokens(cleanItemName);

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
    const allSharedAreCommuneOnly = shared.every(t => COMMUNE_ONLY_OSM_TOKENS.has(t));
    if (allSharedAreCommuneOnly && jaccard < 0.85) continue;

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
  googlePlaceId?: string | null;
  googleMapsUrl?: string | null;
  coordinateSource?: CrawledCoordinateSource | null;
  geocodedAt?: string | null;
  sourceKey?: string;
};

export type GeocodeAdminPinOverride = {
  itemKey: string;
  googleMapsUrl: string;
  googlePlaceId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  updatedAt?: string | null;
};

export type GeocodeEnrichmentStats = {
  total: number;
  preciseCount: number;
  adminPinned: number;
  googlePlacesMatched: number;
  googlePlacesLive: number;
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
  // Guard unit tests passing a custom mock fetcher without googleMapsApiKey from accidentally hitting Google Places.
  const defaultGoogleKey =
    overrides?.fetcher === undefined ? (process.env.GOOGLE_MAPS_API_KEY?.trim() || null) : null;
  return {
    googleMapsApiKey:
      overrides?.googleMapsApiKey !== undefined ? overrides.googleMapsApiKey : defaultGoogleKey,
    stadiaApiKey:
      overrides?.stadiaApiKey !== undefined
        ? overrides.stadiaApiKey
        : (process.env.STADIA_MAPS_API_KEY?.trim() || null),
    nominatimEndpoint:
      overrides?.nominatimEndpoint ??
      (process.env.NOMINATIM_SEARCH_ENDPOINT?.trim() || "https://nominatim.openstreetmap.org/search"),
    nominatimContact:
      overrides?.nominatimContact !== undefined
        ? overrides.nominatimContact
        : (process.env.NOMINATIM_CONTACT?.trim() || "https://ha-giang-travel-assistant.local/contact"),
    fetcher: overrides?.fetcher ?? fetch,
    googlePlacesDelayMs: overrides?.googlePlacesDelayMs ?? 80,
    nominatimDelayMs: overrides?.nominatimDelayMs ?? 1_100,
    stadiaDelayMs: overrides?.stadiaDelayMs ?? 120,
  };
}

/**
 * Enriches crawled place items with deterministic coordinates, canonical `googlePlaceId`,
 * and persisted `googleMapsUrl` (ADR-71 & ADR-72):
 * -1. Persistent `ADMIN_PIN` overrides (`crawler_item_override`) always win.
 *  0. Google Places API (New) Text Search Pro (carry-forward <=30d -> DB cache -> bounded live lookup)
 *     for exact 0m pins & `query_place_id` direct links (within 5,000 free req/month).
 *  1. Authentic `HTML_LINK` or pure `OSM_OVERPASS` coordinates.
 *  2. Previous snapshot carry-forward when `(itemKey, address)` is unchanged.
 *  3. Tightened local OSM match (`0` network calls).
 *  4. Persistent DB cache + bounded Stadia/Nominatim live geocode guarded by 4-layer Sanity Gate.
 *  5. Fallback URL uses direct `lat,lng` when Google Places confirmed no listing yet precise GPS exists.
 */
export async function enrichCrawledPlacesWithGeocoding<T extends GeocodableCrawledPlace>(options: {
  items: readonly T[];
  previousItems?: readonly GeocodableCrawledPlace[] | null;
  osmPois?: readonly LocalOsmMatchCandidate[];
  overrides?: readonly GeocodeAdminPinOverride[] | null;
  store?: CrawlerStore | null;
  providers?: GeocodeProviders;
  /** Max uncached live Google Places Pro calls in this run (default 40; Infinity for CLI backfill). */
  maxGooglePlacesLookups?: number;
  /** Max uncached live Stadia/Nominatim geocode calls in this run (default 45; Infinity for CLI backfill). */
  maxLiveLookups?: number;
  /** Set true to skip all live external geocoders (used in offline tests or when disabled). */
  disableLiveGeocoding?: boolean;
  now?: () => Date;
  onLog?: (message: string) => void;
}): Promise<{ items: T[]; stats: GeocodeEnrichmentStats }> {
  const now = (options.now ?? (() => new Date()))();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const maxLive = options.disableLiveGeocoding
    ? 0
    : (options.maxLiveLookups ?? DEFAULT_GEOCODE_BUDGET_PER_RUN);
  const maxGoogleLive = options.disableLiveGeocoding
    ? 0
    : (options.maxGooglePlacesLookups ?? DEFAULT_GOOGLE_PLACES_BUDGET_PER_RUN);
  const providers = resolveEnvGeocodeProviders(options.providers);
  const osmPois = options.osmPois ?? [];

  const prevByKey = new Map<string, GeocodableCrawledPlace>();
  for (const prev of options.previousItems ?? []) {
    prevByKey.set(prev.itemKey, prev);
  }
  const overrideByKey = new Map<string, GeocodeAdminPinOverride>();
  for (const ov of options.overrides ?? []) {
    overrideByKey.set(ov.itemKey, ov);
  }

  const stats: GeocodeEnrichmentStats = {
    total: options.items.length,
    preciseCount: 0,
    adminPinned: 0,
    googlePlacesMatched: 0,
    googlePlacesLive: 0,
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

  const resolved: T[] = options.items.map(item => ({ ...item }));
  const lockedIndices = new Set<number>();
  const googleMissedIndices = new Set<number>();
  const upserts: CrawlerGeocodeCacheUpsertInput[] = [];

  // Step -1: Persistent Admin manual pin overrides (highest priority — survives every crawl)
  for (let i = 0; i < resolved.length; i += 1) {
    const item = resolved[i]!;
    const ov = overrideByKey.get(item.itemKey);
    if (!ov || !isValidGoogleMapsHref(ov.googleMapsUrl)) continue;
    const hasCoords =
      typeof ov.latitude === "number" &&
      typeof ov.longitude === "number" &&
      isInHaGiangBbox(ov.latitude, ov.longitude);
    stats.adminPinned += 1;
    lockedIndices.add(i);
    resolved[i] = {
      ...item,
      latitude: hasCoords ? roundCoord(ov.latitude!) : roundCoord(item.latitude),
      longitude: hasCoords ? roundCoord(ov.longitude!) : roundCoord(item.longitude),
      googlePlaceId: ov.googlePlaceId ?? item.googlePlaceId ?? null,
      googleMapsUrl: ov.googleMapsUrl.trim(),
      coordinateSource: "ADMIN_PIN",
      geocodedAt: ov.updatedAt ?? nowIso,
    };
  }

  // Step 0: Google Places API (New) Text Search Pro (exact Google pin + canonical query_place_id URL)
  if (providers.googleMapsApiKey && !options.disableLiveGeocoding) {
    type GooglePendingEntry = {
      index: number;
      item: T;
      queryHash: string;
      normalizedText: string;
      osmAnchor: { latitude: number; longitude: number } | null;
    };
    const googlePending: GooglePendingEntry[] = [];

    for (let i = 0; i < resolved.length; i += 1) {
      if (lockedIndices.has(i)) continue;
      const item = resolved[i]!;
      const prev = prevByKey.get(item.itemKey);
      const prevAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(prev?.address) ?? "");
      const currAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(item.address) ?? "");
      const prevFetchedMs = prev?.geocodedAt ? Date.parse(prev.geocodedAt) : Number.NaN;
      const withinGoogleTtl =
        Number.isFinite(prevFetchedMs) && nowMs - prevFetchedMs < GOOGLE_PLACES_COORD_TTL_MS;

      // Inherit fresh (<=30d) Google Places resolution from previous active snapshot (0 API calls)
      if (
        prev &&
        prev.coordinateSource === "GOOGLE_PLACES" &&
        isValidGooglePlaceId(prev.googlePlaceId) &&
        prevAddrNorm === currAddrNorm &&
        withinGoogleTtl &&
        isInHaGiangBbox(prev.latitude, prev.longitude)
      ) {
        stats.googlePlacesMatched += 1;
        stats.inheritedFromPrevious += 1;
        lockedIndices.add(i);
        resolved[i] = {
          ...item,
          latitude: roundCoord(prev.latitude),
          longitude: roundCoord(prev.longitude),
          googlePlaceId: prev.googlePlaceId,
          coordinateSource: "GOOGLE_PLACES",
          geocodedAt: prev.geocodedAt ?? nowIso,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: item.name,
            address: item.address,
            clusterName: item.clusterName,
            googlePlaceId: prev.googlePlaceId,
            extractedUrl: prev.googleMapsUrl,
          }),
        };
        continue;
      }

      const { queryHash, normalizedText } = computeGooglePlacesQueryHash({
        name: item.name,
        address: item.address,
        clusterId: item.clusterId,
      });
      const isPureOsm =
        Boolean(item.sourceKey?.includes("osm-overpass")) &&
        item.coordinateSource === "OSM_OVERPASS" &&
        isInHaGiangBbox(item.latitude, item.longitude);
      googlePending.push({
        index: i,
        item,
        queryHash,
        normalizedText,
        osmAnchor: isPureOsm ? { latitude: item.latitude, longitude: item.longitude } : null,
      });
    }

    // Batch DB cache lookup for Google Places entries
    const googleCacheMap: Map<string, CrawlerGeocodeCacheRecord> =
      googlePending.length > 0 && options.store?.getGeocodeCacheBatch
        ? await options.store
            .getGeocodeCacheBatch(
              googlePending.map(p => p.queryHash),
              now,
            )
            .catch(() => new Map<string, CrawlerGeocodeCacheRecord>())
        : new Map();

    const googleToQueryLive: GooglePendingEntry[] = [];
    for (const entry of googlePending) {
      const cached = googleCacheMap.get(entry.queryHash);
      if (cached) {
        if (
          cached.status === "HIT" &&
          cached.provider === "GOOGLE_PLACES" &&
          isValidGooglePlaceId(cached.googlePlaceId) &&
          cached.latitude !== null &&
          cached.longitude !== null &&
          isInHaGiangBbox(cached.latitude, cached.longitude)
        ) {
          stats.googlePlacesMatched += 1;
          stats.cacheHits += 1;
          lockedIndices.add(entry.index);
          resolved[entry.index] = {
            ...entry.item,
            latitude: roundCoord(cached.latitude),
            longitude: roundCoord(cached.longitude),
            googlePlaceId: cached.googlePlaceId,
            coordinateSource: "GOOGLE_PLACES",
            geocodedAt: cached.fetchedAt,
            googleMapsUrl: buildCrawledGoogleMapsUrl({
              name: cached.displayName || entry.item.name,
              address: entry.item.address,
              clusterName: entry.item.clusterName,
              googlePlaceId: cached.googlePlaceId,
              extractedUrl: cached.googleMapsUrl,
            }),
          };
        } else {
          googleMissedIndices.add(entry.index);
        }
        continue;
      }
      googleToQueryLive.push(entry);
    }

    // Bounded live Google Places Text Search Pro lookups
    let googleLiveUsed = 0;
    let lastGoogleAt = 0;
    const googleInRunMemo = new Map<
      string,
      {
        status: "HIT" | "MISS";
        latitude: number | null;
        longitude: number | null;
        displayName: string | null;
        googlePlaceId: string | null;
        googleMapsUrl: string | null;
      }
    >();

    for (const entry of googleToQueryLive) {
      const memo = googleInRunMemo.get(entry.queryHash);
      if (memo) {
        if (
          memo.status === "HIT" &&
          memo.googlePlaceId &&
          memo.latitude !== null &&
          memo.longitude !== null
        ) {
          stats.googlePlacesMatched += 1;
          stats.cacheHits += 1;
          lockedIndices.add(entry.index);
          resolved[entry.index] = {
            ...entry.item,
            latitude: memo.latitude,
            longitude: memo.longitude,
            googlePlaceId: memo.googlePlaceId,
            coordinateSource: "GOOGLE_PLACES",
            geocodedAt: nowIso,
            googleMapsUrl:
              memo.googleMapsUrl ??
              buildCrawledGoogleMapsUrl({
                name: memo.displayName || entry.item.name,
                clusterName: entry.item.clusterName,
                googlePlaceId: memo.googlePlaceId,
              }),
          };
        } else {
          googleMissedIndices.add(entry.index);
        }
        continue;
      }

      if (googleLiveUsed >= maxGoogleLive) {
        if (maxGoogleLive > 0) stats.budgetDeferred += 1;
        continue;
      }

      googleLiveUsed += 1;
      const wait = (providers.googlePlacesDelayMs ?? 80) - (Date.now() - lastGoogleAt);
      if (lastGoogleAt > 0 && wait > 0) await sleep(wait);
      lastGoogleAt = Date.now();

      const textQuery = buildGooglePlacesTextQuery({
        name: entry.item.name,
        address: entry.item.address,
        clusterName: entry.item.clusterName,
      });
      const rectangle = buildGooglePlacesRectangle(entry.item.clusterId, entry.osmAnchor);
      const candidates = await queryGooglePlacesTextSearch(textQuery, {
        apiKey: providers.googleMapsApiKey,
        rectangle,
        fetcher: providers.fetcher,
      });
      const matched = selectBestGooglePlaceCandidate(candidates, {
        name: entry.item.name,
        clusterId: entry.item.clusterId,
        osmAnchor: entry.osmAnchor,
      });

      if (matched) {
        const canonicalUrl = buildCrawledGoogleMapsUrl({
          name: matched.displayName || entry.item.name,
          clusterName: entry.item.clusterName,
          googlePlaceId: matched.id,
        });
        stats.googlePlacesMatched += 1;
        stats.googlePlacesLive += 1;
        lockedIndices.add(entry.index);
        googleInRunMemo.set(entry.queryHash, {
          status: "HIT",
          latitude: matched.latitude,
          longitude: matched.longitude,
          displayName: matched.displayName,
          googlePlaceId: matched.id,
          googleMapsUrl: canonicalUrl,
        });
        upserts.push({
          queryHash: entry.queryHash,
          normalizedText: entry.normalizedText,
          clusterId: entry.item.clusterId,
          status: "HIT",
          provider: "GOOGLE_PLACES",
          latitude: matched.latitude,
          longitude: matched.longitude,
          displayName: matched.displayName,
          googlePlaceId: matched.id,
          googleMapsUrl: canonicalUrl,
          fetchedAt: nowIso,
          expiresAt: new Date(nowMs + GOOGLE_PLACES_COORD_TTL_MS).toISOString(),
        });
        resolved[entry.index] = {
          ...entry.item,
          latitude: matched.latitude,
          longitude: matched.longitude,
          googlePlaceId: matched.id,
          coordinateSource: "GOOGLE_PLACES",
          geocodedAt: nowIso,
          googleMapsUrl: canonicalUrl,
        };
      } else {
        googleMissedIndices.add(entry.index);
        googleInRunMemo.set(entry.queryHash, {
          status: "MISS",
          latitude: null,
          longitude: null,
          displayName: null,
          googlePlaceId: null,
          googleMapsUrl: null,
        });
        upserts.push({
          queryHash: entry.queryHash,
          normalizedText: entry.normalizedText,
          clusterId: entry.item.clusterId,
          status: "MISS",
          provider: null,
          latitude: null,
          longitude: null,
          displayName: null,
          googlePlaceId: null,
          googleMapsUrl: null,
          fetchedAt: nowIso,
          expiresAt: new Date(nowMs + GEOCODE_MISS_TTL_MS).toISOString(),
        });
      }
    }
  }

  // Pre-compute query hashes for items not resolved by Admin Pin or Google Places
  type PendingEntry = {
    index: number;
    item: T;
    queryHash: string;
    normalizedText: string;
  };
  const pending: PendingEntry[] = [];

  for (let i = 0; i < resolved.length; i += 1) {
    if (lockedIndices.has(i)) continue;
    const item = resolved[i]!;
    const currentSource = item.coordinateSource ?? null;
    const preferCoords = googleMissedIndices.has(i);

    // Step 1: Already precise from HTML link or OSM Overpass source
    if (currentSource === "HTML_LINK" || currentSource === "OSM_OVERPASS") {
      if (currentSource === "HTML_LINK") stats.htmlLinked += 1;
      else stats.osmMatched += 1;
      const lat = roundCoord(item.latitude);
      const lng = roundCoord(item.longitude);
      resolved[i] = {
        ...item,
        latitude: lat,
        longitude: lng,
        coordinateSource: currentSource,
        geocodedAt: item.geocodedAt ?? nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl,
          latitude: lat,
          longitude: lng,
          coordinateSource: currentSource,
          preferCoordinatesFallback: preferCoords,
        }),
      };
      continue;
    }

    // Step 2: Inherit precise non-Google coords from previous active snapshot when address didn't change
    const prev = prevByKey.get(item.itemKey);
    const prevAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(prev?.address) ?? "");
    const currAddrNorm = foldVietnamese(cleanAddressForDisplayOrGeocode(item.address) ?? "");
    if (
      prev &&
      prev.coordinateSource &&
      prev.coordinateSource !== "GOOGLE_PLACES" &&
      prev.coordinateSource !== "ADMIN_PIN" &&
      isPreciseCoordinateSource(prev.coordinateSource) &&
      prevAddrNorm === currAddrNorm &&
      isInHaGiangBbox(prev.latitude, prev.longitude)
    ) {
      stats.inheritedFromPrevious += 1;
      const lat = roundCoord(prev.latitude);
      const lng = roundCoord(prev.longitude);
      resolved[i] = {
        ...item,
        latitude: lat,
        longitude: lng,
        coordinateSource: prev.coordinateSource,
        geocodedAt: prev.geocodedAt ?? nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl ?? prev.googleMapsUrl,
          latitude: lat,
          longitude: lng,
          coordinateSource: prev.coordinateSource,
          preferCoordinatesFallback: preferCoords,
        }),
      };
      continue;
    }

    // Step 3: Tightened local match against OSM POIs in the same cluster (0 network calls)
    const osmHit = matchLocalOsmPoi(item, osmPois);
    if (osmHit && isInHaGiangBbox(osmHit.latitude, osmHit.longitude)) {
      stats.osmMatched += 1;
      const lat = roundCoord(osmHit.latitude);
      const lng = roundCoord(osmHit.longitude);
      resolved[i] = {
        ...item,
        address: item.address ?? osmHit.address ?? null,
        latitude: lat,
        longitude: lng,
        coordinateSource: "OSM_OVERPASS",
        geocodedAt: nowIso,
        googleMapsUrl: buildCrawledGoogleMapsUrl({
          name: item.name,
          address: item.address ?? osmHit.address ?? null,
          clusterName: item.clusterName,
          extractedUrl: item.googleMapsUrl,
          latitude: lat,
          longitude: lng,
          coordinateSource: "OSM_OVERPASS",
          preferCoordinatesFallback: preferCoords,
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

  // Step 4: Batch DB cache lookup for Stadia/Nominatim
  const cacheMap: Map<string, CrawlerGeocodeCacheRecord> =
    pending.length > 0 && options.store?.getGeocodeCacheBatch
      ? await options.store
          .getGeocodeCacheBatch(
            pending.map(p => p.queryHash),
            now,
          )
          .catch(() => new Map<string, CrawlerGeocodeCacheRecord>())
      : new Map();

  const toGeocodeLive: PendingEntry[] = [];
  for (const entry of pending) {
    const cached = cacheMap.get(entry.queryHash);
    const preferCoords = googleMissedIndices.has(entry.index);
    if (cached) {
      if (
        cached.status === "HIT" &&
        cached.latitude !== null &&
        cached.longitude !== null &&
        cached.provider &&
        isInHaGiangBbox(cached.latitude, cached.longitude)
      ) {
        stats.cacheHits += 1;
        const lat = roundCoord(cached.latitude);
        const lng = roundCoord(cached.longitude);
        resolved[entry.index] = {
          ...entry.item,
          latitude: lat,
          longitude: lng,
          coordinateSource: cached.provider,
          geocodedAt: cached.fetchedAt,
          googleMapsUrl: buildCrawledGoogleMapsUrl({
            name: entry.item.name,
            address: entry.item.address,
            clusterName: entry.item.clusterName,
            extractedUrl: entry.item.googleMapsUrl,
            latitude: lat,
            longitude: lng,
            coordinateSource: cached.provider,
            preferCoordinatesFallback: preferCoords,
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

  // Step 5: Bounded live geocode (Stadia -> Nominatim) with 4-layer Sanity Gate
  let liveUsed = 0;
  let lastStadiaAt = 0;
  let lastNominatimAt = 0;
  const inRunMemo = new Map<
    string,
    {
      status: "HIT" | "MISS";
      provider: GeocodeCacheProvider | null;
      latitude: number | null;
      longitude: number | null;
      displayName: string | null;
    }
  >();

  for (const entry of toGeocodeLive) {
    const preferCoords = googleMissedIndices.has(entry.index);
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
            latitude: memo.latitude,
            longitude: memo.longitude,
            coordinateSource: memo.provider,
            preferCoordinatesFallback: preferCoords,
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
        expiresAt: new Date(nowMs + GEOCODE_HIT_TTL_MS).toISOString(),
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
          latitude: accepted.latitude,
          longitude: accepted.longitude,
          coordinateSource: accepted.provider,
          preferCoordinatesFallback: preferCoords,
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
        expiresAt: new Date(nowMs + GEOCODE_MISS_TTL_MS).toISOString(),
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
    `Định vị tọa độ & khóa link Google Maps: ${stats.preciseCount}/${stats.total} mục chính xác ` +
      `(Ghim Admin ${stats.adminPinned}, Google Maps ${stats.googlePlacesMatched}, OSM ${stats.osmMatched}, HTML ${stats.htmlLinked}, cache/kế thừa ${stats.cacheHits + stats.inheritedFromPrevious}, geocode mới ${stats.liveGeocoded}, tâm cụm ${stats.clusterFallback}` +
      `${stats.budgetDeferred > 0 ? `, chờ lượt sau ${stats.budgetDeferred}` : ""}).`,
  );

  return { items: resolved, stats };
}
