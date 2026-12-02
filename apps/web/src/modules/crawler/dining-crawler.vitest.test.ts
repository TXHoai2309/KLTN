import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { isSchedulablePlaceId } from "../trip-planner/planner-candidates";
import { mealPin } from "../trip-save/trip-pin-builders";
import { chosenLodgingItemSchema, toggleChosenLodging, type TimelineSuggestion } from "../tripsage-chat/tripsage-timeline";
import { pinnedItemSchema } from "../trip-save/trip-pin-contract";
import { nearbyActivitySuggestions } from "../tripsage-chat/tripsage-activities";
import type { PlacesSearch } from "../tripsage-chat/tripsage-places";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { CRAWLED_DINING_CATALOG } from "./crawled-dining-catalog.generated";
import { createCrawledPlacesSearch } from "./crawled-places-lookup";
import { crawledDiningCatalogSchema } from "./dining-contract";
import { parseDiningListicleHtml } from "./dining-parser";
import { HA_GIANG_CLUSTERS } from "./ha-giang-clusters";

describe("DINING 10-cluster crawler, Zero-API PlacesSearch & Crawled reference item pinning (Ticket 06)", () => {
  it("parses restaurants, cafes, and night markets while filtering prose headings and non-Hà Giang venues", () => {
    const html = `
      <article>
        <h2>1. Quán Cơm Bà Tú Lan</h2>
        <p>Địa chỉ: 125 Tổ 3, thị trấn Đồng Văn, Hà Giang. Hotline: 0988 777 666. Thời gian mở cửa: 7h30 – 22h. Quán chuyên phục vụ lẩu gà đen, mèn mén. Giá từ 80.000đ – 250.000đ.</p>
        <h2>2. Cafe Cực Bắc</h2>
        <p>Địa chỉ: Thôn Lô Lô Chải, xã Lũng Cú, huyện Đồng Văn, Hà Giang. Mở cửa: 8H-22H. Giá đồ uống: 35.000đ – 60.000đ.</p>
        <h2>3. Chợ đêm Phố cổ Đồng Văn</h2>
        <p>Địa chỉ: Phố cổ Đồng Văn. Thưởng thức thắng cố, cháo ấu tẩu, xiên nướng.</p>
        <h2>Cách làm món bánh cuốn Đồng Văn chuẩn vị</h2>
        <p>Hướng dẫn nấu ăn tại nhà.</p>
        <h2>4. Quán Phở Hà Nội</h2>
        <p>Địa chỉ: Quận Hoàn Kiếm, Hà Nội.</p>
      </article>
    `;
    const items = parseDiningListicleHtml({
      html,
      sourceKey: "dining-test",
      sourceUrl: "https://example.test/dining-ha-giang",
      defaultClusterId: "dong-van",
      fetchedAt: "2026-12-02T00:00:00.000Z",
    });

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      name: "Quán Cơm Bà Tú Lan",
      kind: "RESTAURANT",
      clusterId: "dong-van",
      openingHours: "07:30 – 22:00",
      minVndPerMeal: 80_000,
      maxVndPerMeal: 250_000,
    });
    expect(items[1]).toMatchObject({
      name: "Cafe Cực Bắc",
      kind: "CAFE",
      clusterId: "lung-cu",
      openingHours: "08:00 – 22:00",
    });
    expect(items[2]).toMatchObject({
      name: "Chợ đêm Phố cổ Đồng Văn",
      kind: "NIGHT_MARKET",
      clusterId: "dong-van",
    });
  });

  it("covers all 9 primary Hà Giang dining clusters in the bundled DINING catalog without mislabeling Đồng Văn as Bắc Mê", () => {
    const clusters = new Set(CRAWLED_DINING_CATALOG.items.map(i => i.clusterId));
    for (const cluster of HA_GIANG_CLUSTERS) {
      if (cluster.id === "bac-me") continue; // Bắc Mê has no standalone public restaurant listicle; never mislabel Đồng Văn venues here.
      expect(clusters.has(cluster.id), `Missing dining cluster ${cluster.id}`).toBe(true);
    }
    const mislabeled = CRAWLED_DINING_CATALOG.items.filter(
      i => i.clusterId === "bac-me" && /đồng\s*văn/iu.test(i.address ?? ""),
    );
    expect(mislabeled).toEqual([]);
  });

  it("serves itinerary nearby EVENING & ACTIVITY suggestions with 0 Google Places calls and respects Crawler exclusions", async () => {
    const googleSpy = vi.fn<PlacesSearch>(async () => ({
      status: "RESULTS",
      places: [{ placeId: "ChIJfallback", name: "Fallback Google", latitude: 23.278, longitude: 105.361 }],
    }));

    const store = createInMemoryCrawlerStore();
    const lock = await store.acquireRunLock({ target: "DINING", trigger: "ADMIN" });
    expect(lock.ok).toBe(true);
    if (!lock.ok) return;
    await store.publishSnapshot({
      kind: "DINING",
      jobId: lock.job.id,
      payload: CRAWLED_DINING_CATALOG,
      schema: crawledDiningCatalogSchema,
      sourceCount: 13,
      itemCount: CRAWLED_DINING_CATALOG.items.length,
      carriedForwardSources: 0,
      crawledAt: CRAWLED_DINING_CATALOG.generatedAt,
    });

    // Exclude one Đồng Văn item and verify it never appears in results.
    const sampleDongVan = CRAWLED_DINING_CATALOG.items.find(i => i.clusterId === "dong-van")!;
    await store.addExclusion({
      kind: "DINING",
      itemKey: sampleDongVan.itemKey,
      itemLabel: sampleDongVan.name,
      reason: "Đóng cửa tạm thời",
    });

    const crawledPlaces = createCrawledPlacesSearch({
      store,
      fallbackGooglePlaces: () => googleSpy,
      now: () => new Date(CRAWLED_DINING_CATALOG.generatedAt),
    });

    const suggestions = await nearbyActivitySuggestions({
      places: crawledPlaces,
      anchors: [
        { slotId: "d1-overnight", kind: "EVENING", latitude: 23.2783, longitude: 105.3614, areaLabel: "Đồng Văn" },
        { slotId: "d1-free", kind: "FREE", latitude: 22.8233, longitude: 104.9836, areaLabel: "TP Hà Giang" },
      ],
      stopNames: ["Phố cổ Đồng Văn"],
    });

    expect(googleSpy).toHaveBeenCalledTimes(0);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.some(s => s.kind === "EVENING" && s.place?.placeId?.startsWith("crawled:dining:"))).toBe(true);
    expect(suggestions.every(s => s.place?.placeId !== sampleDongVan.itemKey)).toBe(true);
  });

  it("routes medical 115 emergency queries and unknown landmarks straight to Google Places fallback", async () => {
    const googleSpy = vi.fn<PlacesSearch>(async query => ({
      status: "RESULTS",
      places: [{ placeId: "ChIJmed115", name: `Google: ${query}`, latitude: 23.278, longitude: 105.361 }],
    }));

    const places = createCrawledPlacesSearch({
      fallbackGooglePlaces: () => googleSpy,
    });

    const med = await places("bệnh viện đa khoa Đồng Văn", undefined, {
      latitude: 23.2783,
      longitude: 105.3614,
      radiusKm: 10,
    });
    expect(med.status).toBe("RESULTS");
    expect(googleSpy).toHaveBeenCalledTimes(1);
    if (med.status === "RESULTS") {
      expect(med.places[0]!.placeId).toBe("ChIJmed115");
    }

    const unknown = await places("Thác Bí Ẩn Không Tồn Tại XYZ999");
    expect(unknown.status).toBe("RESULTS");
    expect(googleSpy).toHaveBeenCalledTimes(2);
  });

  it("allows Crawled reference items in Pinned items and chosenLodgings while structurally blocking proposeItinerary scheduling", () => {
    const crawledDiningId = "crawled:dining:dong-van:quan-com-ba-tu-lan";
    const crawledLodgingId = "crawled:lodging:dong-van:nha-co-dong-van";

    // Structurally impossible to schedule in proposeItinerary / Constraint Validator.
    expect(isSchedulablePlaceId(crawledDiningId)).toBe(false);
    expect(isSchedulablePlaceId(crawledLodgingId)).toBe(false);

    // Pinned MEAL item works cleanly without a Google placeId.
    const mealSuggestion: TimelineSuggestion = {
      slotId: "d1-lunch",
      kind: "MEAL",
      title: "Quán Cơm Bà Tú Lan",
      place: { placeId: crawledDiningId, name: "Quán Cơm Bà Tú Lan", distanceKm: 0.4 },
    };
    const pin = mealPin(mealSuggestion);
    expect(pin).not.toBeNull();
    expect(pinnedItemSchema.safeParse(pin).success).toBe(true);

    // Chosen LODGING works cleanly with crawled lodging placeId.
    const lodgingSuggestion: TimelineSuggestion = {
      slotId: "d1-overnight",
      kind: "LODGING",
      title: "Nhà Cổ Đồng Văn Homestay",
      place: { placeId: crawledLodgingId, name: "Nhà Cổ Đồng Văn Homestay", distanceKm: 0.3 },
    };
    const chosen = toggleChosenLodging({}, [lodgingSuggestion], 1, crawledLodgingId);
    expect(chosen[1]).toEqual({ placeId: crawledLodgingId, name: "Nhà Cổ Đồng Văn Homestay" });
    expect(chosenLodgingItemSchema.safeParse({ nightIndex: 1, ...chosen[1]! }).success).toBe(true);
  });
});
