import { readActiveCatalog } from "../crawler/crawler-cache";
import { formatVietnamDateDdMmYyyy } from "../crawler/crawler-contract";
import type { CrawlerStore } from "../crawler/crawler-store";
import { CRAWLED_RENTALS_CATALOG } from "../crawler/crawled-rentals-catalog.generated";
import { crawledRentalsCatalogSchema, type CrawledRentalItem } from "../crawler/rentals-contract";
import type { CostDeps } from "./trip-cost";

/**
 * Typical daily motorbike rental at TP Hà Giang: the median of each shop's mid price ((min + max) / 2).
 * Shops without a price or hidden by an admin exclusion do not count; none left → null.
 */
export function medianMotorbikeRental(items: readonly CrawledRentalItem[], excluded: ReadonlySet<string>): { vndPerDay: number; shops: number } | null {
  const prices = items
    .filter(item => item.kind === "MOTORBIKE" && item.clusterId === "tp-ha-giang" && item.minVndPerDay != null && !excluded.has(item.itemKey))
    .map(item => (item.minVndPerDay! + (item.maxVndPerDay ?? item.minVndPerDay!)) / 2)
    .sort((a, b) => a - b);
  if (!prices.length) return null;
  const middle = prices.length >> 1;
  const median = prices.length % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
  return { vndPerDay: Math.round(median / 1_000) * 1_000, shops: prices.length };
}

/** Reads the active `RENTALS` snapshot (bundled catalog as fallback); no outbound request. */
export function crawledMotorbikeRental(store: () => CrawlerStore | null): NonNullable<CostDeps["motorbikeRentalHaGiang"]> {
  return async () => {
    const active = await readActiveCatalog({
      kind: "RENTALS",
      store: store(),
      schema: crawledRentalsCatalogSchema,
      fallback: { data: CRAWLED_RENTALS_CATALOG, crawledAt: CRAWLED_RENTALS_CATALOG.generatedAt },
    });
    const median = medianMotorbikeRental(active.data.items, active.excludedKeys);
    if (!median) return null;
    // The snapshot's day in Vietnam: the one date the cost panel shows.
    const asOf = formatVietnamDateDdMmYyyy(active.crawledAt).split("/").reverse().join("-");
    return { ...median, asOf, source: "Giá thuê xe đã thu thập" };
  };
}
