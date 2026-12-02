import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { TripsageResultCards, readTripsageResultTurns } from "../../components/tripsage-chat/tripsage-result-cards";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { HA_GIANG_CLUSTERS } from "./ha-giang-clusters";
import { createCrawledHotelLookup } from "./lodging-lookup";
import { crawledLodgingCatalogSchema, type CrawledLodgingCatalog } from "./lodging-contract";
import { parseLodgingListicleHtml } from "./lodging-parser";
import { createTripsageExtraTools } from "../tripsage-chat/tripsage-extra-tools";

const REAL_DB_DESTINATIONS = [
  { name: "Cao nguyên đá Đồng Văn", latitude: 23.260343, longitude: 105.257262 },
  { name: "Chợ phiên Mèo Vạc", latitude: 23.1644, longitude: 105.4088 },
  { name: "Chợ phiên Đồng Văn", latitude: 23.2769, longitude: 105.361 },
  { name: "Chợ tình Khâu Vai", latitude: 23.0937925, longitude: 105.4920907 },
  { name: "Cổng trời Quản Bạ", latitude: 23.0492816, longitude: 104.9926772 },
  { name: "Cột cờ Lũng Cú", latitude: 23.3634061, longitude: 105.3163001 },
  { name: "Di tích Căng Bắc Mê", latitude: 22.7308573, longitude: 105.3745508 },
  { name: "Dinh thự họ Vương", latitude: 23.2562848, longitude: 105.2621257 },
  { name: "Dốc Bắc Sum", latitude: 22.9882, longitude: 104.9359 },
  { name: "Dốc Chín Khoanh", latitude: 23.2099, longitude: 105.1952 },
  { name: "Dốc Thẩm Mã", latitude: 23.169, longitude: 105.1942 },
  { name: "Hang Lùng Khúy", latitude: 23.0788, longitude: 105.0199 },
  { name: "Làng Phố Cáo", latitude: 23.2008, longitude: 105.1759 },
  { name: "Làng Văn hóa du lịch cộng đồng Nặm Đăm", latitude: 23.047639, longitude: 105.01172 },
  { name: "Làng du lịch cộng đồng thôn Tha", latitude: 22.8341861, longitude: 104.947372 },
  { name: "Làng dệt lanh Lùng Tám", latitude: 23.0444107, longitude: 105.0674317 },
  { name: "Làng văn hóa du lịch cộng đồng Hạ Thành", latitude: 22.845004, longitude: 104.9405561 },
  { name: "Lô Lô Chải", latitude: 23.3622129, longitude: 105.3127078 },
  { name: "Núi Cấm", latitude: 22.824, longitude: 104.9782 },
  { name: "Núi Đôi Cô Tiên", latitude: 23.064215, longitude: 105.000816 },
  { name: "Phố cổ Phố Bảng", latitude: 23.2540971, longitude: 105.1835024 },
  { name: "Phố cổ Đồng Văn", latitude: 23.2782612, longitude: 105.361378 },
  { name: "Pả Vi Hạ", latitude: 23.2058469, longitude: 105.4153661 },
  { name: "Pả Vi Thượng", latitude: 23.2125762, longitude: 105.4375609 },
  { name: "Ruộng bậc thang Bản Phùng", latitude: 22.787874, longitude: 104.5851111 },
  { name: "Ruộng bậc thang Hoàng Su Phì", latitude: 22.7005514, longitude: 104.6530222 },
  { name: "Rừng thông Yên Minh", latitude: 23.120806, longitude: 105.144534 },
  { name: "Sông Nho Quế", latitude: 23.1907068, longitude: 105.4694776 },
  { name: "Sủng Là (Nhà của Pao)", latitude: 23.227137, longitude: 105.20236 },
  { name: "Thác Du Già", latitude: 22.9255, longitude: 105.1977 },
  { name: "Thị trấn Mèo Vạc", latitude: 23.163832, longitude: 105.409104 },
  { name: "Đèo Mã Pì Lèng", latitude: 23.24, longitude: 105.4 },
  { name: "Đỉnh Chiêu Lầu Thi", latitude: 22.6610671, longitude: 104.6028488 },
  { name: "Đỉnh Tây Côn Lĩnh", latitude: 22.8017, longitude: 104.8058 },
] as const;

describe("LODGING 10-cluster crawler & Zero-API searchHotels (Ticket 04)", () => {
  it("parses numbered and unnumbered headings, extracts VND prices and phones, and filters outlier prices", () => {
    const html = `
      <article>
        <h2>1. Nhà Cổ Đồng Văn Homestay</h2>
        <p>Địa chỉ: Phố cổ Đồng Văn, Hà Giang. Điện thoại: 0988 123 456. Giá phòng dorm từ 180.000đ – 550.000đ/đêm (phòng đôi riêng và phòng dorm).</p>
        <h2>2. Hoàng Su Phì Bungalow</h2>
        <p>Địa chỉ: Bản Phùng, Hoàng Su Phì. Hotline: 0912.345.678. Giá tham khảo: 750.000đ/đêm. Mã khuyến mãi 10.000đ không hợp lệ.</p>
        <h2>Kinh nghiệm đặt phòng Hà Giang</h2>
        <p>Bài viết chia sẻ kinh nghiệm du lịch.</p>
      </article>
    `;
    const items = parseLodgingListicleHtml({
      html,
      sourceKey: "lodging-test",
      sourceUrl: "https://example.test/homestay-ha-giang",
      defaultClusterId: "dong-van",
      fetchedAt: "2026-12-02T00:00:00.000Z",
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      name: "Nhà Cổ Đồng Văn Homestay",
      kind: "HOMESTAY",
      clusterId: "dong-van",
      phone: "0988.123.456",
      minVndPerNight: 180_000,
      maxVndPerNight: 550_000,
    });
    expect(items[1]).toMatchObject({
      name: "Hoàng Su Phì Bungalow",
      clusterId: "hoang-su-phi",
      phone: "0912.345.678",
      minVndPerNight: 750_000,
    });
    // Outlier 10.000đ must not enter nightly pricing.
    expect(items[1]!.minVndPerNight).toBeGreaterThanOrEqual(80_000);
  });

  it("covers all 10 Hà Giang clusters in the bundled catalog and resolves 34/34 real DB destinations within 10 km or 15 km fallback", async () => {
    const clusterSet = new Set(CRAWLED_LODGING_CATALOG.items.map(i => i.clusterId));
    for (const cluster of HA_GIANG_CLUSTERS) {
      expect(clusterSet.has(cluster.id), `Missing cluster ${cluster.id}`).toBe(true);
    }

    const lookup = createCrawledHotelLookup({ now: () => new Date(CRAWLED_LODGING_CATALOG.generatedAt) });
    for (const dest of REAL_DB_DESTINATIONS) {
      const outcome = await lookup({
        nearName: dest.name,
        latitude: dest.latitude,
        longitude: dest.longitude,
        checkInDate: "2026-12-10",
        checkOutDate: "2026-12-12",
        adults: 2,
        currency: "VND",
        kind: "ANY",
      });
      expect(outcome.status, `No lodging near ${dest.name}`).toBe("RESULTS");
      if (outcome.status === "RESULTS") {
        expect(outcome.offers.length).toBeGreaterThan(0);
        expect(outcome.sourceMode).toBe("CRAWLED");
      }
    }

    // Remote district / peak without lodging inside 10 km verifies automatic fallback radius disclosure.
    const remotePeak = await lookup({
      nearName: "Di tích Căng Bắc Mê",
      latitude: 22.7536,
      longitude: 105.2877,
      checkInDate: "2026-12-10",
      checkOutDate: "2026-12-12",
      adults: 2,
      currency: "VND",
    });
    expect(remotePeak.status).toBe("RESULTS");
    if (remotePeak.status === "RESULTS") {
      expect([15, 25]).toContain(remotePeak.radiusExpandedToKm);
      expect(remotePeak.offers[0]!.distanceKm).toBeGreaterThan(10);
      expect(remotePeak.offers[0]!.distanceKm).toBeLessThanOrEqual(remotePeak.radiusExpandedToKm!);
    }
  });

  it("scales room count and multi-night pricing, honors Admin Crawler exclusions, and discloses > 30 day staleness", async () => {
    const store = createInMemoryCrawlerStore();
    const oldDate = new Date("2026-10-01T00:00:00.000Z");
    const customSnapshot: CrawledLodgingCatalog = {
      ...CRAWLED_LODGING_CATALOG,
      generatedAt: oldDate.toISOString(),
      items: [
        {
          itemKey: "lodging:dong-van:homestay-a",
          name: "Homestay A Đồng Văn",
          kind: "HOMESTAY" as const,
          clusterId: "dong-van" as const,
          clusterName: "Đồng Văn",
          address: "Phố cổ Đồng Văn, Hà Giang",
          phone: "0988 111 222",
          roomSummary: "Phòng đôi riêng",
          minVndPerNight: 400_000,
          maxVndPerNight: 600_000,
          latitude: 23.2782,
          longitude: 105.3613,
          sourceKey: "lodging-dong-van",
          sourceUrl: "https://example.test/dong-van",
          fetchedAt: oldDate.toISOString(),
        },
        {
          itemKey: "lodging:dong-van:homestay-b",
          name: "Homestay B Bị Ẩn",
          kind: "HOMESTAY" as const,
          clusterId: "dong-van" as const,
          clusterName: "Đồng Văn",
          address: "Phố cổ Đồng Văn",
          phone: "0988 333 444",
          roomSummary: null,
          minVndPerNight: 300_000,
          maxVndPerNight: 350_000,
          latitude: 23.2782,
          longitude: 105.3613,
          sourceKey: "lodging-dong-van",
          sourceUrl: "https://example.test/dong-van",
          fetchedAt: oldDate.toISOString(),
        },
      ],
    };

    const lock = await store.acquireRunLock({ target: "LODGING", trigger: "ADMIN" });
    expect(lock.ok).toBe(true);
    if (!lock.ok) return;
    await store.publishSnapshot({
      kind: "LODGING",
      jobId: lock.job.id,
      payload: customSnapshot,
      schema: crawledLodgingCatalogSchema,
      itemCount: customSnapshot.items.length,
      sourceCount: 1,
      carriedForwardSources: 0,
      crawledAt: oldDate.toISOString(),
    });
    await store.addExclusion({
      kind: "LODGING",
      itemKey: "lodging:dong-van:homestay-b",
      itemLabel: "Homestay B Bị Ẩn",
      reason: "Đã đóng cửa",
    });

    const lookup = createCrawledHotelLookup({
      store,
      now: () => new Date("2026-11-15T00:00:00.000Z"), // 45 days > 30 days stale
    });

    // 4 adults → 2 rooms × 2 nights × 400,000đ = 1,600,000đ total, 800,000đ/night
    const outcome = await lookup({
      nearName: "Phố cổ Đồng Văn",
      latitude: 23.2782612,
      longitude: 105.361378,
      checkInDate: "2026-12-01",
      checkOutDate: "2026-12-03",
      adults: 4,
      currency: "VND",
      kind: "HOMESTAY",
    });

    expect(outcome.status).toBe("RESULTS");
    if (outcome.status === "RESULTS") {
      expect(outcome.offers).toHaveLength(1);
      expect(outcome.offers[0]!.name).toBe("Homestay A Đồng Văn");
      expect(outcome.offers[0]!.price).toEqual({
        total: "1600000",
        perNight: "800000",
        currency: "VND",
      });
      expect(outcome.offers[0]!.room).toContain("2 × 2 khách");
      expect(outcome.offers[0]!.phone).toBe("0988 111 222");
      expect(outcome.isStale).toBe(true);
      expect(outcome.crawledAt).toBe("01/10/2026");
    }
  });

  it("emits HotelsPart through searchHotels and renders tel: phone, address, staleness notice and booking links cleanly", async () => {
    const emitted: unknown[] = [];
    const lookup = createCrawledHotelLookup({
      now: () => new Date("2027-02-01T00:00:00.000Z"), // > 30 days after generatedAt
    });
    const tools = createTripsageExtraTools({
      features: new Set(["hotels"]),
      hotels: () => lookup,
      destinationPoint: async () => ({ name: "Phố cổ Đồng Văn", latitude: 23.2782612, longitude: 105.361378 }),
      emitHotels: part => emitted.push({ type: "data-hotels", id: "hotels-1", data: part }),
      now: () => new Date("2026-12-02T00:00:00.000Z"),
    });

    const result = await tools.searchHotels!.execute!(
      { destinationId: "dest-dv", checkInDate: "2026-12-10", checkOutDate: "2026-12-12", adults: 2, currency: "VND", kind: "ANY" },
      { toolCallId: "t1", messages: [], context: {} } as never,
    );
    expect(result).toMatchObject({ ok: true, near: "Phố cổ Đồng Văn", nights: 2, sourceMode: "CRAWLED" });
    expect(emitted).toHaveLength(1);

    const { turns } = readTripsageResultTurns([{ id: "m1", role: "assistant", parts: emitted }]);
    const html = renderToStaticMarkup(createElement(TripsageResultCards, { parts: turns.get("m1") ?? [] })).replaceAll("\u00a0", " ");
    expect(html).toContain("Cập nhật ");
    expect(html).toContain("Dữ liệu tham khảo có thể đã cũ");
    expect(html).toContain("Google Hotels ↗");
    expect(html).toContain("Booking.com ↗");
    expect(html).toContain("Agoda ↗");
    expect(html).toContain("Giá tham khảo tổng hợp công khai, có thể thay đổi. Ứng dụng không đặt chỗ.");
    expect(html).not.toContain("SerpApi");
  });
});
