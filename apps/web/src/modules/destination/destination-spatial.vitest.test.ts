import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SPATIAL_LIMIT,
  DEFAULT_SPATIAL_RADIUS_METERS,
  findNearbyDestinationsPostGIS,
  type SpatialCandidatePoint,
} from "./destination-spatial";

const POINTS: SpatialCandidatePoint[] = [
  { id: "dong-van", latitude: 23.2783, longitude: 105.3614 },
  { id: "ma-pi-leng", latitude: 23.24, longitude: 105.4 }, // ~5.8 km from Đồng Văn
  { id: "lung-cu", latitude: 23.3634, longitude: 105.3163 }, // ~10.5 km from Đồng Văn
  { id: "vuong", latitude: 23.2563, longitude: 105.2621 }, // ~10.4 km from Đồng Văn
  { id: "du-gia", latitude: 22.9303, longitude: 105.2232 }, // ~41 km from Đồng Văn (outside 25km)
  { id: "hoang-su-phi", latitude: 22.742, longitude: 104.677 }, // ~91 km from Đồng Văn
];

describe("Ticket 02: findNearbyDestinationsPostGIS", () => {
  it("falls back cleanly to Haversine within 25 km when no database is provided, excluding specified IDs", async () => {
    const result = await findNearbyDestinationsPostGIS(null, {
      latitude: 23.2783,
      longitude: 105.3614,
      excludeIds: ["dong-van"],
      fallbackPool: POINTS,
    });

    expect(result.source).toBe("HAVERSINE_FALLBACK");
    expect(result.expandedToFullCatalog).toBe(false);
    expect(result.items.map(i => i.id)).toEqual(["ma-pi-leng", "vuong", "lung-cu"]);
    expect(result.items.every(i => i.distanceMeters <= DEFAULT_SPATIAL_RADIUS_METERS)).toBe(true);
    expect(result.items[0]!.distanceMeters).toBeLessThan(result.items[1]!.distanceMeters);
  });

  it("expands to full visible catalog when sparse area has zero destinations inside radius", async () => {
    const result = await findNearbyDestinationsPostGIS(null, {
      latitude: 22.742,
      longitude: 104.677,
      radiusMeters: 15_000,
      excludeIds: ["hoang-su-phi"],
      fallbackPool: POINTS,
    });

    expect(result.source).toBe("HAVERSINE_FALLBACK");
    expect(result.expandedToFullCatalog).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items[0]!.id).toBe("du-gia");
    expect(result.items.length).toBeLessThanOrEqual(DEFAULT_SPATIAL_LIMIT);
  });

  it("uses PostGIS ST_DWithin + KNN (<->) when database supports $queryRaw, and expands on sparse empty result", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { id: "ma-pi-leng", distanceMeters: 5810.4 },
        { id: "vuong", distanceMeters: 10420.1 },
      ]);
    const db = { $queryRaw: queryRaw } as never;

    const hit = await findNearbyDestinationsPostGIS(db, {
      latitude: 23.2783,
      longitude: 105.3614,
      excludeIds: ["dong-van"],
      limit: 12,
    });

    expect(hit.source).toBe("POSTGIS");
    expect(hit.expandedToFullCatalog).toBe(false);
    expect(hit.items).toEqual([
      { id: "ma-pi-leng", distanceMeters: 5810.4 },
      { id: "vuong", distanceMeters: 10420.1 },
    ]);
    expect(queryRaw).toHaveBeenCalledTimes(1);

    // Sparse area: first ST_DWithin query returns [], second KNN query returns nearest from full catalog
    const sparseQueryRaw = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "du-gia", distanceMeters: 59_500 }]);
    const sparse = await findNearbyDestinationsPostGIS({ $queryRaw: sparseQueryRaw } as never, {
      latitude: 22.742,
      longitude: 104.677,
      excludeIds: ["hoang-su-phi"],
    });

    expect(sparse.source).toBe("POSTGIS");
    expect(sparse.expandedToFullCatalog).toBe(true);
    expect(sparse.items).toEqual([{ id: "du-gia", distanceMeters: 59_500 }]);
    expect(sparseQueryRaw).toHaveBeenCalledTimes(2);
  });
});

