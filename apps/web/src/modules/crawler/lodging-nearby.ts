import { haversine } from "../trip-planner/planner-geography";
import { resolveBoundedRoutes } from "../trip-planner/planner-routes";
import { readActiveCatalog } from "./crawler-cache";
import { isPreciseCoordinateSource } from "./crawler-geocoder";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { crawledLodgingCatalogSchema, type CrawledLodgingItem } from "./lodging-contract";

/** A crawled lodging chosen for a night is saved as `crawled:<itemKey>`, the form the place preview already understands. */
export const CRAWLED_LODGING_PLACE_PREFIX = "crawled:lodging:";
export const isCrawledLodgingPlaceId = (placeId: string) => placeId.startsWith(CRAWLED_LODGING_PLACE_PREFIX);
const placeIdOf = (item: CrawledLodgingItem) => `crawled:${item.itemKey}`;

type Point = { latitude: number; longitude: number };

export type NearbyHomestay = {
  placeId: string;
  name: string;
  /** Driving distance and time from the night's last stop; null when no route is known (area-only stay, or routing down). */
  roadKm: number | null;
  driveMinutes: number | null;
  /** Straight line to the house when `precise`, otherwise to its area anchor (the house may be anywhere in that area). */
  distanceKm: number;
  precise: boolean;
  areaName: string;
  minVndPerNight: number | null;
  maxVndPerNight: number | null;
  roomSummary: string | null;
};

type Road = { distanceMeters: number; durationSeconds: number };
/** Driving route from the night's last stop to `to`; null when the provider has none. */
export type HomestayRoute = (to: Point, signal: AbortSignal) => Promise<Road | null>;

/**
 * Remembers found roads so reopening a plan does not call the map provider again. Misses and failures are not kept,
 * so a transient outage retries next time. Oldest entry goes first once full.
 * shortcut: memory of one server instance, lost on restart; move to the DB if routing calls still cost too much.
 */
export function createRoadCache({ ttlMs, maxEntries, now = Date.now }: { ttlMs: number; maxEntries: number; now?: () => number }) {
  const entries = new Map<string, { road: Road; at: number }>();
  return async (key: string, load: () => Promise<Road | null>): Promise<Road | null> => {
    const hit = entries.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.road;
    entries.delete(key);
    const road = await load();
    if (road) {
      entries.set(key, { road, at: now() });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    }
    return road;
  };
}
/** About 11 m: the same stop and house always share a key. */
export const roadCacheKey = (from: Point, to: Point, transport: string) =>
  `${transport}:${from.latitude.toFixed(4)},${from.longitude.toFixed(4)}>${to.latitude.toFixed(4)},${to.longitude.toFixed(4)}`;

/** Straight-line search area. Wide on purpose: a valley can turn 2 km as the crow flies into 16 km of road. */
const SEARCH_KM = 12;
/** Road decides: a stay further than this drive from the last stop is not "near" for the night. */
const MAX_DRIVE_MINUTES = 25;
/** Routing calls per night card; houses within ~100 m share one call. */
const ROUTED_SPOTS = 6;
const ROUTE_TIMEOUT_MS = 10_000;
/** Area-only stays (placed on their area anchor) are offered only when that anchor is this close, after every routed stay. */
const AREA_ONLY_KM = 5;
/** Without any route (provider down or not configured) the straight line is the only measure left. */
const STRAIGHT_FALLBACK_KM = 10;

const spotKey = (point: Point) => `${point.latitude.toFixed(3)},${point.longitude.toFixed(3)}`;
const pricedFirst = (a: CrawledLodgingItem, b: CrawledLodgingItem) =>
  Number(a.minVndPerNight == null) - Number(b.minVndPerNight == null) || a.name.localeCompare(b.name, "vi");

/** Up to `limit` homestays for a night: shortest drive first, then area-only stays nearby; priced first on ties. */
export async function nearbyHomestays(items: readonly CrawledLodgingItem[], excluded: ReadonlySet<string>, point: Point, route: HomestayRoute | null, limit = 3): Promise<NearbyHomestay[]> {
  const stays = items
    .filter(item => item.kind === "HOMESTAY" && !excluded.has(item.itemKey))
    .map(item => ({ item, km: haversine(point, item), precise: isPreciseCoordinateSource(item.coordinateSource) }));

  const spots = new Map<string, typeof stays>();
  for (const stay of stays.filter(stay => stay.precise && stay.km <= SEARCH_KM).sort((a, b) => a.km - b.km)) {
    spots.set(spotKey(stay.item), [...(spots.get(spotKey(stay.item)) ?? []), stay]);
  }
  const nearest = [...spots.values()].slice(0, ROUTED_SPOTS);
  const roads = route ? await resolveBoundedRoutes(nearest, (spot, signal) => route(spot[0]!.item, signal), () => null, ROUTE_TIMEOUT_MS) : nearest.map(() => null);

  const routed = nearest
    .flatMap((spot, index) => {
      const road = roads[index];
      return road && road.durationSeconds <= MAX_DRIVE_MINUTES * 60 ? spot.map(stay => ({ ...stay, road })) : [];
    })
    .sort((a, b) => a.road.durationSeconds - b.road.durationSeconds || pricedFirst(a.item, b.item));
  const straight = roads.some(Boolean) ? [] : nearest.flat()
    .filter(stay => stay.km <= STRAIGHT_FALLBACK_KM)
    .sort((a, b) => a.km - b.km || pricedFirst(a.item, b.item));
  const areaOnly = stays
    .filter(stay => !stay.precise && stay.km <= AREA_ONLY_KM)
    .sort((a, b) => a.km - b.km || pricedFirst(a.item, b.item));

  const ranked: Array<(typeof stays)[number] & { road?: { distanceMeters: number; durationSeconds: number } }> = [...routed, ...straight, ...areaOnly];
  return ranked.slice(0, limit).map(stay => {
    const road = stay.road ?? null;
    return {
      placeId: placeIdOf(stay.item), name: stay.item.name,
      roadKm: road ? Math.round(road.distanceMeters / 100) / 10 : null,
      driveMinutes: road ? Math.max(1, Math.round(road.durationSeconds / 60)) : null,
      distanceKm: Math.round(stay.km * 10) / 10, precise: stay.precise, areaName: stay.item.clusterName,
      minVndPerNight: stay.item.minVndPerNight, maxVndPerNight: stay.item.maxVndPerNight ?? stay.item.minVndPerNight, roomSummary: stay.item.roomSummary,
    };
  });
}

async function activeLodging(store: CrawlerStore | null) {
  return readActiveCatalog({ kind: "LODGING", store, schema: crawledLodgingCatalogSchema, fallback: { data: CRAWLED_LODGING_CATALOG, crawledAt: CRAWLED_LODGING_CATALOG.generatedAt } });
}

export async function listNearbyHomestays(store: CrawlerStore | null, point: Point, route: HomestayRoute | null) {
  const active = await activeLodging(store);
  return nearbyHomestays(active.data.items, active.excludedKeys, point, route);
}

/** Server-side lookup for Save: name and coordinates come from the active snapshot, never from the request. */
export async function resolveCrawledLodgings(store: CrawlerStore | null, placeIds: readonly string[]): Promise<Map<string, { name: string; latitude: number; longitude: number }>> {
  const active = await activeLodging(store);
  const byPlaceId = new Map(active.data.items.filter(item => !active.excludedKeys.has(item.itemKey)).map(item => [placeIdOf(item), item]));
  return new Map(placeIds.flatMap(placeId => {
    const item = byPlaceId.get(placeId);
    return item ? [[placeId, { name: item.name, latitude: item.latitude, longitude: item.longitude }] as const] : [];
  }));
}
