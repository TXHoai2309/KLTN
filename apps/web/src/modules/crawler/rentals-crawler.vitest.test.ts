import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { isSchedulablePlaceId } from "../trip-planner/planner-candidates";
import { CRAWLED_RENTALS_CATALOG } from "./crawled-rentals-catalog.generated";
import { createPoliteWebLookup } from "./polite-web-lookup";
import { crawledRentalsCatalogSchema } from "./rentals-contract";
import { parseRentalsListicleHtml } from "./rentals-parser";

describe("RENTALS Hà Giang motorbike & car rental crawler", () => {
  it("parses rental shops with prices, phone, opening hours, early free rest, and bus delivery while rejecting editorial tips", () => {
    const html = `
      <article>
        <h3>1. Thuê xe máy Loopmoto Hà Giang</h3>
        <p>Địa chỉ: Thôn Cầu Mè, Phương Thiện, gần bến xe Hà Giang. Điện thoại: 0988 111 222. Giờ mở cửa: 05:00 – 22:00. Xe số Sirius, Wave giá 180k/ngày, xe côn tay XR150 550k/ngày. Có chỗ nghỉ ngơi và tắm rửa miễn phí cho khách xuống xe đêm sáng sớm, giao xe tại bến xe Hà Giang.</p>
        <h3>2. Không thuê xe máy giá rẻ</h3>
        <p>Kinh nghiệm chọn xe tốt đi đường đèo.</p>
        <h3>3. Thuê xe máy tại Đồng Văn – Nhà bác Siu</h3>
        <p>Địa chỉ: Sau chợ Đồng Văn, thị trấn Đồng Văn. Giá 250.000đ/ngày. Điện thoại: 0912 345 678.</p>
      </article>
    `;

    const items = parseRentalsListicleHtml({
      html,
      sourceKey: "rentals-test",
      sourceUrl: "https://example.test/thue-xe-may-ha-giang",
      defaultClusterId: "tp-ha-giang",
      fetchedAt: "2026-12-02T00:00:00.000Z",
    });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      clusterId: "tp-ha-giang",
      openingHours: "05:00 – 22:00",
      minVndPerDay: 180_000,
      maxVndPerDay: 550_000,
      earlyRestFree: true,
      busStationDelivery: true,
    });
    expect(items[1]).toMatchObject({
      clusterId: "dong-van",
      minVndPerDay: 250_000,
      earlyRestFree: false,
    });
    expect(items.every(i => i.itemKey.startsWith("crawled:rental:") && !isSchedulablePlaceId(i.itemKey))).toBe(true);
  });

  it("validates bundled RENTALS snapshot and surfaces rental shops via Zero-API webSearch", async () => {
    const parsed = crawledRentalsCatalogSchema.safeParse(CRAWLED_RENTALS_CATALOG);
    expect(parsed.success).toBe(true);
    expect(CRAWLED_RENTALS_CATALOG.items.length).toBeGreaterThanOrEqual(8);
    expect(CRAWLED_RENTALS_CATALOG.items.some(i => i.earlyRestFree)).toBe(true);

    const web = createPoliteWebLookup({});
    const search = await web.search("thuê xe máy Hà Giang có chỗ nghỉ miễn phí sáng sớm");
    expect(search.status).toBe("RESULTS");
    if (search.status === "RESULTS") {
      expect(search.results.some(r => /thuê xe/iu.test(r.title) || /nghỉ/iu.test(r.snippet))).toBe(true);
    }
  });
});
