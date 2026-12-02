import { haversine } from "../trip-planner/planner-geography";
import type { HotelLookup, HotelOffer, HotelOutcome } from "../tripsage-chat/tripsage-serpapi-hotels";
import { GUESTS_PER_ROOM } from "../tripsage-chat/tripsage-serpapi-hotels";
import { readActiveCatalog } from "./crawler-cache";
import { formatVietnamDateDdMmYyyy } from "./crawler-contract";
import { buildCrawledGoogleMapsUrl, isPreciseCoordinateSource } from "./crawler-geocoder";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import {
  crawledLodgingCatalogSchema,
  type CrawledLodgingItem,
} from "./lodging-contract";

const DEFAULT_RADIUS_KM = 10;
const REMOTE_FALLBACK_RADIUS_KM = 15;
const ULTRA_REMOTE_FALLBACK_RADIUS_KM = 25;
const MAX_PRICED_OFFERS = 5;
const MAX_UNPRICED_OFFERS = 3;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export type CrawledHotelOffer = HotelOffer & {
  phone?: string | null;
  address?: string | null;
  crawledId?: string;
  clusterName?: string;
  roomSummary?: string | null;
};

export type CrawledHotelOutcome =
  | {
      status: "RESULTS";
      offers: CrawledHotelOffer[];
      crawledAt?: string;
      isStale?: boolean;
      radiusExpandedToKm?: number | null;
      sourceMode: "CRAWLED" | "SERPAPI";
    }
  | Exclude<HotelOutcome, { status: "RESULTS" }>;

/**
 * Zero-API `HotelLookup` backed by the active `LODGING` DB `Catalog snapshot`
 * (falling back seamlessly to the bundled 10-cluster static snapshot).
 *
 * - Filters within `10 km` Haversine of the DB destination coordinates, automatically widening
 *   to `15 km` for remote mountain peaks when `10 km` returns zero matches (ADR-69).
 * - Respects persistent Admin `Crawler exclusion` rules.
 * - Never books, processes payment, or alters `Constraint Validator`.
 */
export function createCrawledHotelLookup(options: {
  store?: (() => CrawlerStore | null) | CrawlerStore | null;
  fallbackSerpApi?: (() => HotelLookup | undefined) | null;
  now?: () => Date;
} = {}): HotelLookup {
  return async (query, signal) => {
    const nights = daysBetween(query.checkInDate, query.checkOutDate);
    if (!Number.isFinite(nights) || nights < 1) return { status: "UNAVAILABLE" };

    const resolvedStore =
      typeof options.store === "function" ? options.store() : (options.store ?? null);
    const active = await readActiveCatalog({
      kind: "LODGING",
      store: resolvedStore,
      schema: crawledLodgingCatalogSchema,
      fallback: {
        data: CRAWLED_LODGING_CATALOG,
        crawledAt: CRAWLED_LODGING_CATALOG.generatedAt,
      },
      now: options.now,
    });

    const kind = query.kind ?? "ANY";
    const baseRadiusKm = query.radiusKm ?? DEFAULT_RADIUS_KM;
    const perRoom = Math.min(Math.max(1, query.adults), GUESTS_PER_ROOM);
    const rooms = Math.ceil(Math.max(1, query.adults) / perRoom);
    const currency = query.currency || "VND";

    const eligible = active.data.items.filter(item => {
      if (active.excludedKeys.has(item.itemKey)) return false;
      if (kind !== "ANY" && item.kind !== kind) return false;
      return true;
    });

    const withDist = eligible.map(item => ({
      item,
      rawDistanceKm: haversine(query, { latitude: item.latitude, longitude: item.longitude }),
    }));

    let radiusExpandedToKm: number | null = null;
    let matched = withDist.filter(x => x.rawDistanceKm <= baseRadiusKm);
    if (matched.length === 0 && baseRadiusKm < REMOTE_FALLBACK_RADIUS_KM) {
      matched = withDist.filter(x => x.rawDistanceKm <= REMOTE_FALLBACK_RADIUS_KM);
      if (matched.length > 0) radiusExpandedToKm = REMOTE_FALLBACK_RADIUS_KM;
    }
    if (matched.length === 0 && baseRadiusKm < ULTRA_REMOTE_FALLBACK_RADIUS_KM) {
      matched = withDist.filter(x => x.rawDistanceKm <= ULTRA_REMOTE_FALLBACK_RADIUS_KM);
      if (matched.length > 0) radiusExpandedToKm = ULTRA_REMOTE_FALLBACK_RADIUS_KM;
    }
    // If specific lodging kind (e.g. HOTEL) had zero matches locally, relax kind filter within base/remote radius so remote peaks still have stays.
    if (matched.length === 0 && kind !== "ANY") {
      const relaxed = active.data.items
        .filter(item => !active.excludedKeys.has(item.itemKey))
        .map(item => ({
          item,
          rawDistanceKm: haversine(query, { latitude: item.latitude, longitude: item.longitude }),
        }))
        .filter(x => x.rawDistanceKm <= Math.max(baseRadiusKm, ULTRA_REMOTE_FALLBACK_RADIUS_KM));
      if (relaxed.length > 0) {
        const within15 = relaxed.filter(x => x.rawDistanceKm <= Math.max(baseRadiusKm, REMOTE_FALLBACK_RADIUS_KM));
        matched = within15.length > 0 ? within15 : relaxed;
        if (matched.every(x => x.rawDistanceKm > baseRadiusKm)) {
          radiusExpandedToKm =
            matched.some(x => x.rawDistanceKm <= REMOTE_FALLBACK_RADIUS_KM)
              ? REMOTE_FALLBACK_RADIUS_KM
              : ULTRA_REMOTE_FALLBACK_RADIUS_KM;
        }
      }
    }

    if (matched.length === 0) {
      const serpFallback = options.fallbackSerpApi?.();
      if (serpFallback) return serpFallback(query, signal);
      return { status: "NO_RESULTS" };
    }

    // Sort: priced items close by first (preferring exact GPS coordinates over artificial 0 km centroid ties).
    matched.sort((a, b) => {
      const aPriced = a.item.minVndPerNight != null ? 0 : 1;
      const bPriced = b.item.minVndPerNight != null ? 0 : 1;
      if (aPriced !== bPriced) return aPriced - bPriced;
      const aEff = !isPreciseCoordinateSource(a.item.coordinateSource) && a.rawDistanceKm < 0.5 ? a.rawDistanceKm + 1.2 : a.rawDistanceKm;
      const bEff = !isPreciseCoordinateSource(b.item.coordinateSource) && b.rawDistanceKm < 0.5 ? b.rawDistanceKm + 1.2 : b.rawDistanceKm;
      return aEff - bEff;
    });

    const toOffer = ({ item, rawDistanceKm }: { item: CrawledLodgingItem; rawDistanceKm: number }): CrawledHotelOffer => {
      let price: HotelOffer["price"] = null;
      if (item.minVndPerNight != null) {
        const perNight = formatAmount(item.minVndPerNight * rooms);
        const total = formatAmount(item.minVndPerNight * nights * rooms);
        price = { total, perNight, currency };
      }
      const roomParts: string[] = [];
      if (rooms > 1) roomParts.push(`${rooms} × ${perRoom} khách`);
      if (item.roomSummary) roomParts.push(item.roomSummary);
      const room = roomParts.length > 0 ? roomParts.join(" · ").slice(0, 60) : null;

      return {
        name: item.name.slice(0, 80),
        distanceKm: Math.round(rawDistanceKm * 10) / 10,
        room,
        rating: null,
        reviews: null,
        price,
        checkInDate: query.checkInDate,
        checkOutDate: query.checkOutDate,
        phone: item.phone,
        address: item.address,
        checkInOut: item.checkInOut ?? null,
        latitude: item.latitude,
        longitude: item.longitude,
        googleMapsUrl:
          item.googleMapsUrl ??
          buildCrawledGoogleMapsUrl({ name: item.name, address: item.address, clusterName: item.clusterName }),
        coordinatesExact: isPreciseCoordinateSource(item.coordinateSource),
        crawledId: item.itemKey,
        clusterName: item.clusterName,
        roomSummary: item.roomSummary,
      };
    };

    const priced = matched
      .filter(x => x.item.minVndPerNight != null)
      .slice(0, MAX_PRICED_OFFERS)
      .map(toOffer);
    const unpriced = matched
      .filter(x => x.item.minVndPerNight == null)
      .slice(0, MAX_UNPRICED_OFFERS)
      .map(toOffer);
    const offers = [...priced, ...unpriced];

    const outcome: CrawledHotelOutcome = {
      status: "RESULTS",
      offers,
      crawledAt: formatVietnamDateDdMmYyyy(active.crawledAt),
      isStale: active.staleness.isStale,
      radiusExpandedToKm,
      sourceMode: "CRAWLED",
    };
    return outcome;
  };
}
