import { readActiveCatalog } from "../crawler/crawler-cache";
import { formatVietnamDateDdMmYyyy } from "../crawler/crawler-contract";
import type { CrawlerStore } from "../crawler/crawler-store";
import { CRAWLED_LODGING_CATALOG } from "../crawler/crawled-lodging-catalog.generated";
import { crawledLodgingCatalogSchema, type CrawledLodgingItem } from "../crawler/lodging-contract";
import { haversine } from "../trip-planner/planner-geography";
import type { LodgingTier } from "../tripsage-chat/tripsage-cost";
import type { CostDeps } from "./trip-cost";

const RADIUS_KM = 10;
/** Used when fewer than MIN_PLACES are within 10 km, so one outlier (a 2-million bungalow) cannot set the price. */
const WIDE_RADIUS_KM = 15;
const MIN_PLACES = 3;

/**
 * Typical per-room night for a homestay segment near a point. Each priced homestay gives its cheapest room (budget),
 * the middle of its range (standard) and its dearest room (premium); the median over nearby homestays is the price.
 * shortcut: the catalog has one min–max range per place, not a price per room type; split it if crawls add room prices.
 */
export function homestayNightly(items: readonly CrawledLodgingItem[], excluded: ReadonlySet<string>, point: { latitude: number; longitude: number }, tier: LodgingTier): { perNightVnd: number; places: number } | null {
  const priced = items.filter(item => item.kind === "HOMESTAY" && item.minVndPerNight != null && !excluded.has(item.itemKey));
  const within = (km: number) => priced.filter(item => haversine(point, item) <= km);
  const near = within(RADIUS_KM).length >= MIN_PLACES ? within(RADIUS_KM) : within(WIDE_RADIUS_KM);
  if (!near.length) return null;
  const prices = near.map(item => {
    const min = item.minVndPerNight!, max = item.maxVndPerNight ?? min;
    return tier === "BUDGET" ? min : tier === "PREMIUM" ? max : (min + max) / 2;
  }).sort((a, b) => a - b);
  const middle = prices.length >> 1;
  const median = prices.length % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
  return { perNightVnd: Math.round(median / 10_000) * 10_000, places: near.length };
}

/** Reads the active `LODGING` snapshot (bundled catalog as fallback); no outbound request, no quota. */
export function crawledHomestayNightly(store: () => CrawlerStore | null): CostDeps["lodgingNightly"] {
  return async query => {
    const active = await readActiveCatalog({
      kind: "LODGING",
      store: store(),
      schema: crawledLodgingCatalogSchema,
      fallback: { data: CRAWLED_LODGING_CATALOG, crawledAt: CRAWLED_LODGING_CATALOG.generatedAt },
    });
    const price = homestayNightly(active.data.items, active.excludedKeys, query, query.tier);
    if (!price) return null;
    return { ...price, asOf: active.crawledAt.slice(0, 10), source: `Homestay KLTN thu thập (cập nhật ${formatVietnamDateDdMmYyyy(active.crawledAt)})` };
  };
}
