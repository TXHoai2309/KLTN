import { haversine } from "../trip-planner/planner-geography";
import { readActiveCatalog } from "./crawler-cache";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { crawledLodgingCatalogSchema, type CrawledLodgingItem } from "./lodging-contract";

/** A crawled lodging chosen for a night is saved as `crawled:<itemKey>`, the form the place preview already understands. */
export const CRAWLED_LODGING_PLACE_PREFIX = "crawled:lodging:";
export const isCrawledLodgingPlaceId = (placeId: string) => placeId.startsWith(CRAWLED_LODGING_PLACE_PREFIX);
const placeIdOf = (item: CrawledLodgingItem) => `crawled:${item.itemKey}`;

export type NearbyHomestay = {
  placeId: string;
  name: string;
  /** To the homestay's area anchor, not the house: the crawler places every stay on its cluster or sub-area point. */
  distanceKm: number;
  areaName: string;
  minVndPerNight: number | null;
  maxVndPerNight: number | null;
  roomSummary: string | null;
};

const RADIUS_KM = 15;

/** Up to `limit` homestays within 15 km of a night's last stop: nearest area first, priced ones first within an area. */
export function nearbyHomestays(items: readonly CrawledLodgingItem[], excluded: ReadonlySet<string>, point: { latitude: number; longitude: number }, limit = 3): NearbyHomestay[] {
  return items
    .filter(item => item.kind === "HOMESTAY" && !excluded.has(item.itemKey))
    .map(item => ({ item, km: haversine(point, item) }))
    .filter(({ km }) => km <= RADIUS_KM)
    .sort((a, b) => a.km - b.km || Number(a.item.minVndPerNight == null) - Number(b.item.minVndPerNight == null) || a.item.name.localeCompare(b.item.name, "vi"))
    .slice(0, limit)
    .map(({ item, km }) => ({
      placeId: placeIdOf(item), name: item.name, distanceKm: Math.round(km * 10) / 10, areaName: item.clusterName,
      minVndPerNight: item.minVndPerNight, maxVndPerNight: item.maxVndPerNight ?? item.minVndPerNight, roomSummary: item.roomSummary,
    }));
}

async function activeLodging(store: CrawlerStore | null) {
  return readActiveCatalog({ kind: "LODGING", store, schema: crawledLodgingCatalogSchema, fallback: { data: CRAWLED_LODGING_CATALOG, crawledAt: CRAWLED_LODGING_CATALOG.generatedAt } });
}

export async function listNearbyHomestays(store: CrawlerStore | null, point: { latitude: number; longitude: number }) {
  const active = await activeLodging(store);
  return nearbyHomestays(active.data.items, active.excludedKeys, point);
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
