import { describe, expect, it } from "vitest";

import { CRAWLED_LODGING_CATALOG } from "../crawler/crawled-lodging-catalog.generated";
import type { CrawledLodgingItem } from "../crawler/lodging-contract";
import { chosenHomestayNightly, homestayNightly } from "./trip-cost-lodging";

const DONG_VAN = { latitude: 23.2785, longitude: 105.3616 };
const place = (itemKey: string, min: number | null, max: number | null, overrides: Partial<CrawledLodgingItem> = {}): CrawledLodgingItem => ({
  ...CRAWLED_LODGING_CATALOG.items[0]!, itemKey, kind: "HOMESTAY", ...DONG_VAN, minVndPerNight: min, maxVndPerNight: max, ...overrides,
});

describe("homestayNightly", () => {
  const near = [place("a", 200_000, 600_000), place("b", 300_000, 500_000), place("c", 150_000, null)];
  it("prices budget from cheapest rooms, standard from the middle, premium from dearest rooms", () => {
    expect(homestayNightly(near, new Set(), DONG_VAN, "BUDGET")).toEqual({ perNightVnd: 200_000, places: 3 });
    // mids 400k, 400k, 150k → median 400k
    expect(homestayNightly(near, new Set(), DONG_VAN, "STANDARD")).toEqual({ perNightVnd: 400_000, places: 3 });
    // dearest 600k, 500k, 150k → median 500k
    expect(homestayNightly(near, new Set(), DONG_VAN, "PREMIUM")).toEqual({ perNightVnd: 500_000, places: 3 });
  });
  it("never uses hotels, guesthouses, unpriced or excluded places", () => {
    const items = [
      place("home-1", 250_000, 250_000), place("home-2", 250_000, 250_000), place("home-3", 250_000, 250_000),
      place("hotel", 900_000, 900_000, { kind: "HOTEL" }), place("guest", 1_300_000, 2_300_000, { kind: "GUESTHOUSE" }),
      place("unpriced", null, null), place("hidden", 800_000, 800_000),
    ];
    expect(homestayNightly(items, new Set(["hidden"]), DONG_VAN, "PREMIUM")).toEqual({ perNightVnd: 250_000, places: 3 });
  });
  it("widens to 15 km for a remote stop, and gives nothing with fewer than three priced homestays", () => {
    // ~12 km north of Đồng Văn
    const remote = ["r1", "r2", "r3"].map(key => place(key, 300_000, 300_000, { latitude: 23.39, longitude: 105.36 }));
    expect(homestayNightly(remote, new Set(), DONG_VAN, "STANDARD")).toEqual({ perNightVnd: 300_000, places: 3 });
    // One house is not a typical price (the "trung vị 1 homestay" case).
    expect(homestayNightly(remote.slice(0, 1), new Set(), DONG_VAN, "STANDARD")).toBeNull();
    expect(homestayNightly(near.slice(0, 2), new Set(), DONG_VAN, "STANDARD")).toBeNull();
    const far = ["f1", "f2", "f3"].map(key => place(key, 300_000, 300_000, { latitude: 22.82, longitude: 104.98 }));
    expect(homestayNightly(far, new Set(), DONG_VAN, "STANDARD")).toBeNull();
  });
  it("prices the chosen homestay for the segment, and nothing for an unpriced or hidden one", () => {
    const items = [place("lodging:dong-van:pao", 200_000, 600_000, { name: "Nhà của Pao" }), place("lodging:dong-van:unpriced", null, null)];
    expect(chosenHomestayNightly(items, new Set(), "crawled:lodging:dong-van:pao", "STANDARD")).toEqual({ perNightVnd: 400_000, name: "Nhà của Pao" });
    expect(chosenHomestayNightly(items, new Set(), "crawled:lodging:dong-van:pao", "BUDGET")!.perNightVnd).toBe(200_000);
    expect(chosenHomestayNightly(items, new Set(), "crawled:lodging:dong-van:unpriced", "STANDARD")).toBeNull();
    expect(chosenHomestayNightly(items, new Set(["lodging:dong-van:pao"]), "crawled:lodging:dong-van:pao", "STANDARD")).toBeNull();
  });
  it("keeps the three segments in order on the bundled catalog", () => {
    const [budget, standard, premium] = (["BUDGET", "STANDARD", "PREMIUM"] as const).map(tier => homestayNightly(CRAWLED_LODGING_CATALOG.items, new Set(), DONG_VAN, tier)!.perNightVnd);
    expect(budget).toBeLessThanOrEqual(standard!);
    expect(standard).toBeLessThanOrEqual(premium!);
  });
});
