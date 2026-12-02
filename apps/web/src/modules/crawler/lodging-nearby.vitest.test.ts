import { describe, expect, it } from "vitest";

import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import type { CrawledLodgingItem } from "./lodging-contract";
import { isCrawledLodgingPlaceId, nearbyHomestays, resolveCrawledLodgings } from "./lodging-nearby";

const DONG_VAN = { latitude: 23.2785, longitude: 105.3616 };
const place = (itemKey: string, overrides: Partial<CrawledLodgingItem> = {}): CrawledLodgingItem => ({
  ...CRAWLED_LODGING_CATALOG.items[0]!, itemKey, name: itemKey, kind: "HOMESTAY", ...DONG_VAN, minVndPerNight: 300_000, maxVndPerNight: 500_000, ...overrides,
});

describe("nearbyHomestays", () => {
  it("lists the nearest first, priced before unpriced at the same distance, at most three", () => {
    const items = [
      place("lodging:dong-van:unpriced", { minVndPerNight: null, maxVndPerNight: null }),
      place("lodging:dong-van:far", { latitude: 23.33 }),
      place("lodging:dong-van:farther", { latitude: 23.36 }),
      place("lodging:dong-van:near"),
      place("lodging:dong-van:hotel", { kind: "HOTEL" }),
      place("lodging:dong-van:hidden"),
      place("lodging:meo-vac:out-of-range", { latitude: 22.82, longitude: 104.98 }),
    ];
    const listed = nearbyHomestays(items, new Set(["lodging:dong-van:hidden"]), DONG_VAN);
    // The unpriced stay next door outranks a priced one 6 km away.
    expect(listed.map(item => item.placeId)).toEqual(["crawled:lodging:dong-van:near", "crawled:lodging:dong-van:unpriced", "crawled:lodging:dong-van:far"]);
    expect(listed.every(item => isCrawledLodgingPlaceId(item.placeId))).toBe(true);
    expect(listed[0]).toMatchObject({ distanceKm: 0, minVndPerNight: 300_000, maxVndPerNight: 500_000 });
  });
  it("finds real homestays near Đồng Văn in the bundled catalog", () => {
    expect(nearbyHomestays(CRAWLED_LODGING_CATALOG.items, new Set(), DONG_VAN).length).toBeGreaterThan(0);
  });
});

describe("resolveCrawledLodgings (Save)", () => {
  it("takes name and coordinates from the snapshot and drops unknown ids", async () => {
    const known = nearbyHomestays(CRAWLED_LODGING_CATALOG.items, new Set(), DONG_VAN)[0]!;
    const resolved = await resolveCrawledLodgings(null, [known.placeId, "crawled:lodging:dong-van:not-real"]);
    expect([...resolved.keys()]).toEqual([known.placeId]);
    expect(resolved.get(known.placeId)).toMatchObject({ name: known.name });
  });
});
