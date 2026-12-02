import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { isSchedulablePlaceId } from "../trip-planner/planner-candidates";
import { nearbyActivitySuggestions } from "../tripsage-chat/tripsage-activities";
import type { PlacesSearch } from "../tripsage-chat/tripsage-places";
import { crawledActivitiesCatalogSchema } from "./activities-contract";
import {
  isCanonicalExploreDestination,
  parseActivitiesListicleHtml,
} from "./activities-parser";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";
import { createCrawledPlacesSearch } from "./crawled-places-lookup";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { HA_GIANG_CLUSTERS } from "./ha-giang-clusters";

describe("ACTIVITIES 10-cluster nearby check-in & sightseeing crawler", () => {
  it("parses scenic viewpoints, markets, waterfalls, and villages while filtering prose, hotels, and restaurants", () => {
    const html = `
      <article>
        <h2>1. Vách đá trắng Mã Pì Lèng</h2>
        <p>Địa chỉ: Mèo Vạc, Hà Giang. Giờ mở cửa: 06:00 – 18:00. Giá vé: Miễn phí. Điểm check-in ngắm toàn cảnh hẻm vực.</p>
        <h2>2. Chợ phiên Quyết Tiến</h2>
        <p>Địa chỉ: Xã Quyết Tiến, Quản Bạ, Hà Giang. Họp sáng thứ 7 hằng tuần.</p>
        <h2>3. Thác Số 6 TP Hà Giang</h2>
        <p>Địa chỉ: TP Hà Giang. Thác nước mát lành gần trung tâm.</p>
        <h2>4. Đèo Mã Pì Lèng</h2>
        <p>Địa chỉ: Mèo Vạc, Hà Giang. Đã có trong Khám phá nên phải loại bỏ khỏi điểm phụ.</p>
        <h2>5. Cột cờ Lũng Cú</h2>
        <p>Địa chỉ: Lũng Cú, Đồng Văn. Đã có trong Khám phá.</p>
        <h2>6. Dinh thự Vua Mèo</h2>
        <p>Địa chỉ: Sà Phìn, Đồng Văn. Đã có trong Khám phá.</p>
        <h2>Đến Hà Giang mùa nào đẹp?</h2>
        <p>Bài chia sẻ kinh nghiệm du lịch.</p>
        <h2>7. Quán Cơm Bà Tú Lan</h2>
        <p>Địa chỉ: Phố cổ Đồng Văn.</p>
        <h2>8. Homestay Lô Lô Chải</h2>
        <p>Địa chỉ: Lũng Cú.</p>
      </article>
    `;

    const items = parseActivitiesListicleHtml({
      html,
      sourceKey: "activities-test",
      sourceUrl: "https://example.test/ha-giang-spots",
      defaultClusterId: "tp-ha-giang",
      fetchedAt: "2026-12-02T00:00:00.000Z",
    });

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      name: "Vách đá trắng Mã Pì Lèng",
      kind: "VIEWPOINT",
      clusterId: "meo-vac",
      openingHours: "06:00 – 18:00",
      ticketPrice: "Miễn phí",
    });
    expect(items[1]).toMatchObject({
      name: "Chợ phiên Quyết Tiến",
      kind: "MARKET",
      clusterId: "quan-ba",
      marketSchedule: "Họp Thứ Bảy hàng tuần (buổi sáng)",
      openingHours: "05:00 – 12:00 (ngày họp chợ)",
    });
    expect(items[2]).toMatchObject({ name: "Thác Số 6 TP Hà Giang", kind: "NATURE", clusterId: "tp-ha-giang" });
    expect(items.every(i => i.itemKey.startsWith("crawled:activity:") && !isSchedulablePlaceId(i.itemKey))).toBe(true);
    expect(isCanonicalExploreDestination("Đèo Mã Pì Lèng")).toBe(true);
    expect(isCanonicalExploreDestination("Chợ phiên Đồng Văn")).toBe(true);
    expect(isCanonicalExploreDestination("Chợ phiên Phố Cáo")).toBe(false);
  });

  it("excludes Explore canonical destinations in the bundled ACTIVITIES snapshot", () => {
    const dups = CRAWLED_ACTIVITIES_CATALOG.items.filter(i => isCanonicalExploreDestination(i.name));
    expect(dups).toEqual([]);
    expect(CRAWLED_ACTIVITIES_CATALOG.items.length).toBeGreaterThanOrEqual(20);
  });

  it("serves ACTIVITY slots from crawled activities (not restaurants), mixes FREE with cafes, serves EVENING from dining, and honors exclusions", async () => {
    const googleSpy = vi.fn<PlacesSearch>(async () => ({ status: "NO_RESULTS" }));
    const store = createInMemoryCrawlerStore();
    const lock = await store.acquireRunLock({ target: "ACTIVITIES", trigger: "ADMIN" });
    expect(lock.ok).toBe(true);
    if (!lock.ok) return;

    await store.publishSnapshot({
      kind: "ACTIVITIES",
      jobId: lock.job.id,
      payload: CRAWLED_ACTIVITIES_CATALOG,
      schema: crawledActivitiesCatalogSchema,
      sourceCount: 12,
      itemCount: CRAWLED_ACTIVITIES_CATALOG.items.length,
      carriedForwardSources: 0,
      crawledAt: CRAWLED_ACTIVITIES_CATALOG.generatedAt,
    });

    const excludedSpot = CRAWLED_ACTIVITIES_CATALOG.items.find(i => i.clusterId === "meo-vac")!;
    await store.addExclusion({
      kind: "ACTIVITIES",
      itemKey: excludedSpot.itemKey,
      itemLabel: excludedSpot.name,
      reason: "Tạm đóng đường",
    });

    const places = createCrawledPlacesSearch({
      store,
      fallbackGooglePlaces: () => googleSpy,
      now: () => new Date(CRAWLED_ACTIVITIES_CATALOG.generatedAt),
    });

    const suggestions = await nearbyActivitySuggestions({
      places,
      anchors: [
        { slotId: "d1-visit-1", kind: "ACTIVITY", latitude: 23.1644, longitude: 105.4088, areaLabel: "Mèo Vạc" },
        { slotId: "d1-free", kind: "FREE", latitude: 22.8233, longitude: 104.9836, areaLabel: "TP Hà Giang" },
        { slotId: "d1-overnight", kind: "EVENING", latitude: 23.2783, longitude: 105.3614, areaLabel: "Đồng Văn" },
      ],
      stopNames: ["Thị trấn Mèo Vạc"],
    });

    expect(googleSpy).toHaveBeenCalledTimes(0);

    const visitActivities = suggestions.filter(s => s.slotId === "d1-visit-1");
    expect(visitActivities.length).toBeGreaterThan(0);
    expect(visitActivities.every(s => s.place?.placeId?.startsWith("crawled:activity:"))).toBe(true);
    expect(visitActivities.every(s => s.place?.placeId !== excludedSpot.itemKey)).toBe(true);

    const evening = suggestions.filter(s => s.slotId === "d1-overnight");
    expect(evening.length).toBeGreaterThan(0);
    expect(evening.every(s => s.place?.placeId?.startsWith("crawled:dining:"))).toBe(true);
  });
});
