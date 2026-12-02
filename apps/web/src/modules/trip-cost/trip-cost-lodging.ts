import { readActiveCatalog } from "../crawler/crawler-cache";
import { formatVietnamDateDdMmYyyy } from "../crawler/crawler-contract";
import type { CrawlerStore } from "../crawler/crawler-store";
import { CRAWLED_LODGING_CATALOG } from "../crawler/crawled-lodging-catalog.generated";
import { crawledLodgingCatalogSchema, type CrawledLodgingItem } from "../crawler/lodging-contract";
import { haversine } from "../trip-planner/planner-geography";
import type { LodgingTier } from "../tripsage-chat/tripsage-cost";
import type { CostDeps } from "./trip-cost";

const RADIUS_KM = 10;
/** Used when fewer than MIN_PLACES are within 10 km. */
const WIDE_RADIUS_KM = 15;
/** Below this the "typical" price is one or two houses, not a segment price: the reference table is used instead. */
const MIN_PLACES = 3;
const SOURCE = "Giá homestay đã thu thập";

/** A homestay's price for a segment: its cheapest room (budget), the middle of its range (standard), its dearest (premium). */
const tierPrice = (item: CrawledLodgingItem, tier: LodgingTier) => {
  const min = item.minVndPerNight!, max = item.maxVndPerNight ?? min;
  return tier === "BUDGET" ? min : tier === "PREMIUM" ? max : (min + max) / 2;
};
const roundPrice = (vnd: number) => Math.round(vnd / 10_000) * 10_000;
/** The snapshot's day in Vietnam, as YYYY-MM-DD: the one date the cost panel shows. */
const vietnamDay = (iso: string) => formatVietnamDateDdMmYyyy(iso).split("/").reverse().join("-");

/**
 * Typical per-room night for a homestay segment near a point: the median of `tierPrice` over at least three priced
 * homestays within 10 km (15 km when 10 km has too few); null when even 15 km has fewer than three.
 * shortcut: the catalog has one min–max range per place, not a price per room type; split it if crawls add room prices.
 */
export function homestayNightly(items: readonly CrawledLodgingItem[], excluded: ReadonlySet<string>, point: { latitude: number; longitude: number }, tier: LodgingTier): { perNightVnd: number; places: number } | null {
  const priced = items.filter(item => item.kind === "HOMESTAY" && item.minVndPerNight != null && !excluded.has(item.itemKey));
  const within = (km: number) => priced.filter(item => haversine(point, item) <= km);
  const near = within(RADIUS_KM).length >= MIN_PLACES ? within(RADIUS_KM) : within(WIDE_RADIUS_KM);
  if (near.length < MIN_PLACES) return null;
  const prices = near.map(item => tierPrice(item, tier)).sort((a, b) => a - b);
  const middle = prices.length >> 1;
  const median = prices.length % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
  return { perNightVnd: roundPrice(median), places: near.length };
}

async function activeLodging(store: CrawlerStore | null) {
  return readActiveCatalog({
    kind: "LODGING",
    store,
    schema: crawledLodgingCatalogSchema,
    fallback: { data: CRAWLED_LODGING_CATALOG, crawledAt: CRAWLED_LODGING_CATALOG.generatedAt },
  });
}

/** Reads the active `LODGING` snapshot (bundled catalog as fallback); no outbound request, no quota. */
export function crawledHomestayNightly(store: () => CrawlerStore | null): CostDeps["lodgingNightly"] {
  return async query => {
    const active = await activeLodging(store());
    const price = homestayNightly(active.data.items, active.excludedKeys, query, query.tier);
    return price ? { ...price, asOf: vietnamDay(active.crawledAt), source: SOURCE } : null;
  };
}

/** The homestay the traveler chose for a night (`crawled:<itemKey>`), priced for the segment; null when unknown or unpriced. */
export function chosenHomestayNightly(items: readonly CrawledLodgingItem[], excluded: ReadonlySet<string>, placeId: string, tier: LodgingTier) {
  const item = items.find(candidate => `crawled:${candidate.itemKey}` === placeId && !excluded.has(candidate.itemKey));
  return item && item.minVndPerNight != null ? { perNightVnd: roundPrice(tierPrice(item, tier)), name: item.name } : null;
}

export function crawledChosenHomestayNightly(store: () => CrawlerStore | null): NonNullable<CostDeps["chosenLodgingNightly"]> {
  return async query => {
    const active = await activeLodging(store());
    const price = chosenHomestayNightly(active.data.items, active.excludedKeys, query.placeId, query.tier);
    return price ? { ...price, asOf: vietnamDay(active.crawledAt), source: SOURCE } : null;
  };
}
