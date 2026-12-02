import { describe, expect, it, vi } from "vitest";

import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import type { CrawledLodgingItem } from "./lodging-contract";
import { createRoadCache, isCrawledLodgingPlaceId, nearbyHomestays, resolveCrawledLodgings, roadCacheKey, type HomestayRoute } from "./lodging-nearby";

const DONG_VAN = { latitude: 23.2785, longitude: 105.3616 };
const place = (itemKey: string, overrides: Partial<CrawledLodgingItem> = {}): CrawledLodgingItem => ({
  ...CRAWLED_LODGING_CATALOG.items[0]!, itemKey, name: itemKey, kind: "HOMESTAY", ...DONG_VAN, minVndPerNight: 300_000, maxVndPerNight: 500_000, coordinateSource: "OSM_OVERPASS", ...overrides,
});
/** Road lengths by latitude, standing in for the map provider. */
const roads = (byLatitude: Record<number, { km: number; minutes: number } | null>): HomestayRoute =>
  vi.fn(async to => {
    const road = byLatitude[to.latitude];
    return road ? { distanceMeters: road.km * 1000, durationSeconds: road.minutes * 60 } : null;
  });

describe("nearbyHomestays", () => {
  it("ranks by driving time, not the straight line: a house across the valley is dropped", async () => {
    const items = [
      place("lodging:dong-van:across-valley", { latitude: 23.2965 }), // 2 km straight, 16 km of road
      place("lodging:dong-van:down-the-road", { latitude: 23.3145 }), // 4 km straight, 5 km of road
      place("lodging:dong-van:next-door"),
      place("lodging:dong-van:next-door-unpriced", { minVndPerNight: null, maxVndPerNight: null }),
      place("lodging:dong-van:hotel", { kind: "HOTEL" }),
      place("lodging:dong-van:hidden"),
    ];
    const route = roads({ 23.2785: { km: 0.2, minutes: 1 }, 23.2965: { km: 16, minutes: 33 }, 23.3145: { km: 5, minutes: 11 } });
    const listed = await nearbyHomestays(items, new Set(["lodging:dong-van:hidden"]), DONG_VAN, route);
    expect(listed.map(item => item.placeId)).toEqual([
      "crawled:lodging:dong-van:next-door", "crawled:lodging:dong-van:next-door-unpriced", "crawled:lodging:dong-van:down-the-road",
    ]);
    expect(listed[2]).toMatchObject({ roadKm: 5, driveMinutes: 11, distanceKm: 4, precise: true });
    expect(listed.every(item => isCrawledLodgingPlaceId(item.placeId))).toBe(true);
    // Houses at the same spot share one routing call.
    expect(route).toHaveBeenCalledTimes(3);
  });
  it("offers area-only stays after routed ones, without a road distance", async () => {
    const items = [
      place("lodging:dong-van:area-only", { coordinateSource: "CLUSTER_FALLBACK" }),
      place("lodging:dong-van:legacy-area-only", { coordinateSource: undefined }),
      place("lodging:dong-van:area-only-6km", { latitude: 23.3325, coordinateSource: "CLUSTER_FALLBACK" }),
      place("lodging:dong-van:real", { latitude: 23.3055 }),
    ];
    const listed = await nearbyHomestays(items, new Set(), DONG_VAN, roads({ 23.3055: { km: 4, minutes: 9 } }));
    expect(listed.map(item => [item.placeId, item.roadKm])).toEqual([
      ["crawled:lodging:dong-van:real", 4],
      ["crawled:lodging:dong-van:area-only", null],
      ["crawled:lodging:dong-van:legacy-area-only", null],
    ]);
  });
  it("falls back to the straight line when no route comes back", async () => {
    const items = [place("lodging:dong-van:near"), place("lodging:dong-van:12km", { latitude: 23.386 }), place("lodging:dong-van:5km", { latitude: 23.3235 })];
    const listed = await nearbyHomestays(items, new Set(), DONG_VAN, roads({}));
    expect(listed.map(item => [item.placeId, item.roadKm])).toEqual([["crawled:lodging:dong-van:near", null], ["crawled:lodging:dong-van:5km", null]]);
  });
  it("finds real homestays near Đồng Văn in the bundled catalog", async () => {
    expect((await nearbyHomestays(CRAWLED_LODGING_CATALOG.items, new Set(), DONG_VAN, null)).length).toBeGreaterThan(0);
  });
});

describe("createRoadCache", () => {
  it("reuses a found road until it expires, never keeps a miss, and drops the oldest when full", async () => {
    let clock = 0;
    const cache = createRoadCache({ ttlMs: 1000, maxEntries: 2, now: () => clock });
    const road = { distanceMeters: 5000, durationSeconds: 600 };
    const load = vi.fn(async () => road), miss = vi.fn(async () => null);

    expect(await cache("a", load)).toEqual(road);
    expect(await cache("a", load)).toEqual(road);
    expect(load).toHaveBeenCalledTimes(1);

    await cache("down", miss);
    await cache("down", miss);
    expect(miss).toHaveBeenCalledTimes(2);

    clock = 1000;
    await cache("a", load);
    expect(load).toHaveBeenCalledTimes(2);

    await cache("b", load);
    await cache("c", load); // full: "a" is the oldest and goes
    await cache("a", load);
    expect(load).toHaveBeenCalledTimes(5);
  });
  it("keys by vehicle and both ends", () => {
    const stop = { latitude: 23.27851, longitude: 105.36162 }, house = { latitude: 23.3, longitude: 105.4 };
    expect(roadCacheKey(stop, house, "CAR")).toBe(roadCacheKey({ latitude: 23.27852, longitude: 105.36161 }, house, "CAR"));
    expect(roadCacheKey(stop, house, "CAR")).not.toBe(roadCacheKey(stop, house, "MOTORCYCLE"));
  });
});

describe("resolveCrawledLodgings (Save)", () => {
  it("takes name and coordinates from the snapshot and drops unknown ids", async () => {
    const known = (await nearbyHomestays(CRAWLED_LODGING_CATALOG.items, new Set(), DONG_VAN, null))[0]!;
    const resolved = await resolveCrawledLodgings(null, [known.placeId, "crawled:lodging:dong-van:not-real"]);
    expect([...resolved.keys()]).toEqual([known.placeId]);
    expect(resolved.get(known.placeId)).toMatchObject({ name: known.name });
  });
});
