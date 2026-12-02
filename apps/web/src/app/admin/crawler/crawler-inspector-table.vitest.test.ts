import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CrawlerInspectorTable } from "./crawler-inspector-table";
import { CRAWLED_TRANSIT_CATALOG } from "@/modules/transit-catalog/crawled-transit-catalog.generated";
import { CRAWLED_LODGING_CATALOG } from "@/modules/crawler/crawled-lodging-catalog.generated";
import { CRAWLED_FLIGHTS_CATALOG } from "@/modules/crawler/crawled-flights-catalog.generated";
import { CRAWLED_DINING_CATALOG } from "@/modules/crawler/crawled-dining-catalog.generated";
import { CRAWLED_ACTIVITIES_CATALOG } from "@/modules/crawler/crawled-activities-catalog.generated";
import { CRAWLED_RENTALS_CATALOG } from "@/modules/crawler/crawled-rentals-catalog.generated";
import { STATIC_PROVINCE_08_SNAPSHOT } from "@/modules/destination/tuyen-quang-communes.generated";

const SAMPLE_FUEL_PAYLOAD = {
  items: [
    {
      itemKey: "fuel:ron95-iii",
      fuelName: "Xăng RON 95-III",
      isPetrol: true,
      sourceLabel: "Petrolimex Vùng 2",
      asOf: "2026-12-02",
      zone2VndPerLiter: 21450,
      zone1VndPerLiter: 21030,
      sourceUrl: "https://www.petrolimex.com.vn/",
    },
  ],
};

const baseProps = {
  loading: false,
  excludedSet: new Set<string>(),
  mutatingKey: null,
  searchQuery: "",
  onSearchQueryChange: vi.fn(),
  groupFilter: "ALL",
  onGroupFilterChange: vi.fn(),
  onToggleExclusion: vi.fn(),
};

describe("CrawlerInspectorTable per-domain column separation", () => {
  it("splits TRANSIT into dedicated Coach and Rail tables with separate outbound/return clock and vehicle type columns", () => {
    const html = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "TRANSIT", payload: CRAWLED_TRANSIT_CATALOG }),
    );
    expect(html).toContain("Xe khách chạy thẳng lên TP Hà Giang");
    expect(html).toContain("Tàu hỏa Thống Nhất về Ga Hà Nội");
    expect(html).toContain("Loại xe");
    expect(html).toContain("Giờ chiều đi");
    expect(html).toContain("Giờ chiều về");
    expect(html).toContain("Mác tàu");
    expect(html).toContain("Giờ đi");
    expect(html).toContain("Giờ đến");
    expect(html).toContain("Nhà xe Bằng Phấn");
    expect(html).toContain("Giường nằm");
    expect(html).toContain("tel:0917898898");
    expect(html).toContain("Tàu SE");
  });

  it("renders LODGING with separate kind, cluster, roomTypes, price, check-in/out, and tel: phone columns", () => {
    const html = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "LODGING", payload: CRAWLED_LODGING_CATALOG }),
    );
    expect(html).toContain("Loại phòng");
    expect(html).toContain("Giá / đêm");
    expect(html).toContain("Nhận / Trả");
    expect(html).toContain("SĐT");
    expect(html).toContain("H&#x27;mong Village Resort");
    expect(html).toContain("tel:0815882323");
    expect(html).toContain("google.com/maps/search");
  });

  it("flattens FLIGHTS to 1 row per corridor × airline with dedicated duration, window, frequency, one-way and round-trip columns", () => {
    const html = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "FLIGHTS", payload: CRAWLED_FLIGHTS_CATALOG }),
    );
    expect(html).toContain("Chặng bay");
    expect(html).toContain("Hãng bay");
    expect(html).toContain("Thời gian bay");
    expect(html).toContain("Khung giờ bay");
    expect(html).toContain("Tần suất");
    expect(html).toContain("Giá 1 chiều");
    expect(html).toContain("Giá khứ hồi");
    expect(html).toContain("Vietjet Air");
    expect(html).toContain("Vietnam Airlines");
    expect(html).toContain("Ẩn tuyến");
    expect(html).toContain("Bảng giá theo hãng");
    expect(html).toContain("Lịch giá 60 ngày");
    expect(html).toContain("Cache On-Demand");
  });

  it("renders DINING with dedicated openingHours, specialties, price, phone columns and no false Bắc Mê Đồng Văn rows", () => {
    const html = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, {
        ...baseProps,
        kind: "DINING",
        payload: CRAWLED_DINING_CATALOG,
        onEditPin: () => {},
      }),
    );
    expect(html).toContain("Giờ mở cửa");
    expect(html).toContain("Món nổi bật");
    expect(html).toContain("Giá tham khảo");
    expect(html).toContain("Nhà hàng Âu Việt");
    expect(html).toContain("Google Maps ✓");
    expect(html).toContain("Sửa Maps");
    const falseBacMeFromDongVan = CRAWLED_DINING_CATALOG.items.filter(
      item => item.clusterId === "bac-me" && /đồng\s+văn/iu.test(`${item.name} ${item.address ?? ""}`),
    );
    expect(falseBacMeFromDongVan).toHaveLength(0);
  });

  it("renders ACTIVITIES, RENTALS, and FUEL with their domain-specific column sets", () => {
    const actHtml = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "ACTIVITIES", payload: CRAWLED_ACTIVITIES_CATALOG }),
    );
    expect(actHtml).toContain("Lịch họp / Giờ mở cửa");
    expect(actHtml).toContain("Giá vé");

    const rentalHtml = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "RENTALS", payload: CRAWLED_RENTALS_CATALOG }),
    );
    expect(rentalHtml).toContain("Loại xe");
    expect(rentalHtml).toContain("Giá / ngày");
    expect(rentalHtml).toContain("Tiện ích sáng sớm");
    expect(rentalHtml).toContain("Nghỉ/tắm miễn phí");
    expect(rentalHtml).toContain("Gần/giao bến xe");

    const fuelHtml = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, { ...baseProps, kind: "FUEL", payload: SAMPLE_FUEL_PAYLOAD }),
    );
    expect(fuelHtml).toContain("Giá vùng 2 (Hà Giang)");
    expect(fuelHtml).toContain("Giá vùng 1");
    expect(fuelHtml).toContain("Xăng RON 95-III");
  });

  it("renders ADMIN_UNITS (Province 08 communes) with code, name, unitType, province columns and read-only verification actions", () => {
    const html = renderToStaticMarkup(
      createElement(CrawlerInspectorTable, {
        ...baseProps,
        kind: "ADMIN_UNITS",
        payload: STATIC_PROVINCE_08_SNAPSHOT,
      }),
    );
    expect(html).toContain("Mã ĐVHC");
    expect(html).toContain("Tên xã / phường");
    expect(html).toContain("Phân loại");
    expect(html).toContain("00691");
    expect(html).toContain("Phường Hà Giang 2");
    expect(html).toContain("Xã Đồng Văn");
    expect(html).toContain("124/124 đơn vị hành chính");
    expect(html).not.toContain("Ẩn mục");
  });
});
