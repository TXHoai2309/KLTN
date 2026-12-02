import { describe, expect, it } from "vitest";

import { CRAWLED_RENTALS_CATALOG } from "../crawler/crawled-rentals-catalog.generated";
import type { CrawledRentalItem } from "../crawler/rentals-contract";
import { medianMotorbikeRental } from "./trip-cost-rentals";

const shop = (itemKey: string, min: number | null, max: number | null, overrides: Partial<CrawledRentalItem> = {}): CrawledRentalItem => ({
  ...CRAWLED_RENTALS_CATALOG.items[0]!, itemKey, kind: "MOTORBIKE", clusterId: "tp-ha-giang", minVndPerDay: min, maxVndPerDay: max, ...overrides,
});

describe("medianMotorbikeRental", () => {
  it("takes the median of each TP Hà Giang shop's mid price, rounded to 1.000đ", () => {
    const items = [shop("a", 150_000, 250_000), shop("b", 180_000, null), shop("c", 300_000, 300_000)];
    expect(medianMotorbikeRental(items, new Set())).toEqual({ vndPerDay: 200_000, shops: 3 });
  });
  it("ignores unpriced, excluded, other-cluster and non-motorbike shops", () => {
    const items = [
      shop("a", 160_000, 160_000), shop("unpriced", null, null), shop("hidden", 900_000, 900_000),
      shop("dong-van", 500_000, 500_000, { clusterId: "dong-van" }), shop("car", 800_000, 800_000, { kind: "CAR" }),
    ];
    expect(medianMotorbikeRental(items, new Set(["hidden"]))).toEqual({ vndPerDay: 160_000, shops: 1 });
    expect(medianMotorbikeRental([shop("unpriced", null, null)], new Set())).toBeNull();
  });
  it("gives a plausible price for the bundled catalog", () => {
    const median = medianMotorbikeRental(CRAWLED_RENTALS_CATALOG.items, new Set())!;
    expect(median.vndPerDay).toBeGreaterThanOrEqual(100_000);
    expect(median.vndPerDay).toBeLessThanOrEqual(400_000);
  });
});
