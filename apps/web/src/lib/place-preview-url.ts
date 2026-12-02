/**
 * Pure URL builders for Place preview (Ticket 09 / ADR-71).
 * Uses ONLY the browser Google Maps key (`NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`) when configured,
 * with a zero-key iframe fallback for catalog coordinates and crawled Hà Giang reference items.
 * All URLs are built strictly from system-supplied catalog coordinates/verified URLs or system place IDs — never from AI prose.
 */

export type PlacePreviewTarget =
  | {
      kind: "GOOGLE_PLACE";
      name: string;
      placeId: string;
      latitude?: number | null;
      longitude?: number | null;
      address?: string | null;
      verifiedGoogleMapsUrl?: string | null;
      coordinatesExact?: boolean;
    }
  | {
      kind: "CATALOG";
      name: string;
      latitude: number;
      longitude: number;
      address?: string | null;
      description?: string | null;
      verifiedGoogleMapsUrl?: string | null;
    };

const PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{3,300}$/;
const CRAWLED_PLACE_ID_PATTERN = /^crawled:(?:dining|lodging|activity|rental):[a-z0-9-]+:[a-z0-9-]+$/;
const GOOGLE_MAPS_HOSTS = /^(?:www\.)?google\.com(?:\.vn)?$|^maps\.google\.com(?:\.vn)?$|^maps\.app\.goo\.gl$|^goo\.gl$/i;

export function isValidCoordinates(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

export function isValidPlaceId(placeId: unknown): placeId is string {
  return typeof placeId === "string" && PLACE_ID_PATTERN.test(placeId.trim());
}

export function isCrawledPlaceId(placeId: unknown): boolean {
  return typeof placeId === "string" && CRAWLED_PLACE_ID_PATTERN.test(placeId.trim());
}

function crawledMapsSearchQuery(name: string, address?: string | null): string {
  const parts = [name.trim()];
  const cleanAddr = address?.trim();
  if (cleanAddr && !name.toLowerCase().includes(cleanAddr.toLowerCase()) && !/^hà\s*giang$/iu.test(cleanAddr)) {
    parts.push(cleanAddr);
  }
  const joined = parts.join(", ");
  return /hà\s*giang|tuyên\s*quang/iu.test(joined) ? joined : `${joined}, Hà Giang`;
}

export function isVerifiedGoogleMapsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2000) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && GOOGLE_MAPS_HOSTS.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function canPreviewPlace(target: PlacePreviewTarget | null | undefined): target is PlacePreviewTarget {
  if (!target || !target.name.trim()) return false;
  if (target.kind === "GOOGLE_PLACE") return isValidPlaceId(target.placeId) || isCrawledPlaceId(target.placeId);
  return isValidCoordinates(target.latitude, target.longitude);
}

export function browserGoogleMapsEmbedKey(envKey?: string | null): string | null {
  const raw = envKey !== undefined ? envKey : process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Builds the Place preview iframe URL.
 * Uses Maps Embed API v1 when the browser key is configured; otherwise falls back to keyless
 * `maps.google.com/maps?q=...&output=embed` for catalog stops and crawled reference items
 * (using exact `lat,lng` for geocoded coordinates and `name, address, Hà Giang` for cluster fallbacks).
 */
export function buildPlacePreviewEmbedUrl(
  target: PlacePreviewTarget | null | undefined,
  apiKey: string | null | undefined = browserGoogleMapsEmbedKey(),
): string | null {
  if (!canPreviewPlace(target)) return null;
  const key = apiKey?.trim();
  if (!key) {
    if (target.kind === "CATALOG") {
      return `https://maps.google.com/maps?q=${encodeURIComponent(`${target.latitude},${target.longitude}`)}&z=15&output=embed`;
    }
    if (isCrawledPlaceId(target.placeId)) {
      if (target.coordinatesExact === true && isValidCoordinates(target.latitude, target.longitude)) {
        return `https://maps.google.com/maps?q=${encodeURIComponent(`${target.latitude},${target.longitude}`)}&z=15&output=embed`;
      }
      return `https://maps.google.com/maps?q=${encodeURIComponent(crawledMapsSearchQuery(target.name, target.address))}&z=15&output=embed`;
    }
    return null;
  }
  const url = new URL("https://www.google.com/maps/embed/v1/place");
  url.searchParams.set("key", key);
  url.searchParams.set("language", "vi");
  if (target.kind === "GOOGLE_PLACE") {
    if (isCrawledPlaceId(target.placeId)) {
      if (target.coordinatesExact === true && isValidCoordinates(target.latitude, target.longitude)) {
        url.searchParams.set("q", `${target.latitude},${target.longitude}`);
      } else {
        url.searchParams.set("q", crawledMapsSearchQuery(target.name, target.address));
      }
    } else {
      url.searchParams.set("q", `place_id:${target.placeId.trim()}`);
    }
  } else {
    url.searchParams.set("q", `${target.latitude},${target.longitude}`);
  }
  return url.toString();
}

/**
 * External "View full reviews on Google Maps" link. Always built from `placeId`, persisted/verified
 * Google Maps URL, or system coordinates — never from model prose.
 */
export function buildPlacePreviewExternalUrl(target: PlacePreviewTarget | null | undefined): string | null {
  if (!canPreviewPlace(target)) return null;
  if (target.kind === "GOOGLE_PLACE") {
    if (isCrawledPlaceId(target.placeId) && isVerifiedGoogleMapsUrl(target.verifiedGoogleMapsUrl)) {
      return target.verifiedGoogleMapsUrl.trim();
    }
    const url = new URL("https://www.google.com/maps/search/");
    url.searchParams.set("api", "1");
    if (isCrawledPlaceId(target.placeId)) {
      url.searchParams.set("query", crawledMapsSearchQuery(target.name, target.address));
    } else {
      url.searchParams.set("query", target.name.trim());
      url.searchParams.set("query_place_id", target.placeId.trim());
    }
    return url.toString();
  }
  if (isVerifiedGoogleMapsUrl(target.verifiedGoogleMapsUrl)) {
    return target.verifiedGoogleMapsUrl.trim();
  }
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", `${target.latitude},${target.longitude}`);
  return url.toString();
}
