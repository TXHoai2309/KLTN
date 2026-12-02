import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildAccessLegBookingLinks, train12GoUrl, trainBaolauUrl, vexereBusUrl } from "@/components/tripsage-chat/booking-links";
import { TripsageAccessLegCard } from "@/components/tripsage-chat/tripsage-access-leg-card";
import { buildCoachReturnAndAccessLeg } from "@/modules/trip-origin/system-scheduled-journey";
import type { OriginSelection } from "@/modules/trip-origin/trip-origin-contract";
import { CRAWLED_TRANSIT_CATALOG } from "./crawled-transit-catalog.generated";
import { crawledTransitCatalogSchema } from "./transit-catalog-contract";
import {
  buildTransitReferenceDisplay,
  findNearestPickupHub,
  findNearestRailStation,
  formatCrawledTransitCatalogForPrompt,
  listCrawledDistrictsForProvince,
  lookupCrawledCoachCorridor,
  resolveTransitProvince,
} from "./transit-catalog-service";

describe("Crawled 6-locality transit catalog & app integration", () => {
  it("validates generated static catalog against strict Zod schema with complete coverage", () => {
    const parsed = crawledTransitCatalogSchema.parse(CRAWLED_TRANSIT_CATALOG);
    expect(parsed.provinces).toHaveLength(6);
    expect(listCrawledDistrictsForProvince("ha-noi").length).toBeGreaterThanOrEqual(25);
    expect(listCrawledDistrictsForProvince("hai-phong").length).toBeGreaterThanOrEqual(12);
    expect(listCrawledDistrictsForProvince("thai-binh").length).toBeGreaterThanOrEqual(8);
    expect(listCrawledDistrictsForProvince("nghe-an").length).toBeGreaterThanOrEqual(18);
    expect(listCrawledDistrictsForProvince("da-nang").length).toBeGreaterThanOrEqual(7);
    expect(listCrawledDistrictsForProvince("ho-chi-minh").length).toBeGreaterThanOrEqual(20);

    expect(parsed.railStations.length).toBeGreaterThanOrEqual(150);
    expect(parsed.coachCorridors.map(c => c.provinceId).sort()).toEqual([
      "ha-noi",
      "hai-phong",
      "nghe-an",
      "thai-binh",
    ]);
    expect(parsed.railCorridors.map(r => r.provinceId).sort()).toEqual([
      "da-nang",
      "ho-chi-minh",
      "nghe-an",
    ]);
    expect(parsed.crawlAudit.okCount).toBe(parsed.crawlAudit.totalSources);
  });

  it("resolves districts, landmarks, and ambiguous district names via coordinates across all 6 localities", () => {
    expect(resolveTransitProvince({ label: "Huyện Đông Anh" })).toMatchObject({
      provinceId: "ha-noi",
      matchedDistrict: "Đông Anh",
    });
    expect(resolveTransitProvince({ label: "Huyện Thủy Nguyên" })).toMatchObject({
      provinceId: "hai-phong",
      matchedDistrict: "Thủy Nguyên",
    });
    expect(resolveTransitProvince({ label: "Huyện Kiến Xương" })).toMatchObject({
      provinceId: "thai-binh",
      matchedDistrict: "Kiến Xương",
    });
    expect(resolveTransitProvince({ label: "Huyện Diễn Châu" })).toMatchObject({
      provinceId: "nghe-an",
      matchedDistrict: "Diễn Châu",
    });
    expect(resolveTransitProvince({ label: "Quận Sơn Trà" })).toMatchObject({
      provinceId: "da-nang",
      matchedDistrict: "Sơn Trà",
    });
    expect(resolveTransitProvince({ label: "Thành phố Thủ Đức" })).toMatchObject({
      provinceId: "ho-chi-minh",
      matchedDistrict: "Thủ Đức",
    });

    // Disambiguate "Hoàng Mai" (exists in both Hà Nội & Nghệ An) using coordinates
    expect(
      resolveTransitProvince({ label: "Hoàng Mai", latitude: 20.975, longitude: 105.845 })?.provinceId,
    ).toBe("ha-noi");
    expect(
      resolveTransitProvince({ label: "Hoàng Mai", latitude: 19.245, longitude: 105.712 })?.provinceId,
    ).toBe("nghe-an");
  });

  it("finds nearest pickup hubs per district and nearest crawled rail stations with exact Wikipedia mileage", () => {
    expect(findNearestPickupHub({ label: "Huyện Sóc Sơn, Hà Nội" })?.hub.id).toBe("hn-noi-bai");
    expect(findNearestPickupHub({ label: "Quận Cầu Giấy, Hà Nội" })?.hub.id).toBe("hn-my-dinh");
    expect(findNearestPickupHub({ label: "Huyện Thủy Nguyên, Hải Phòng" })?.hub.id).toBe("hp-thuong-ly");
    expect(findNearestPickupHub({ label: "Huyện Đông Hưng, Thái Bình" })?.hub.id).toBe("tb-dong-hung");
    expect(findNearestPickupHub({ label: "Huyện Diễn Châu, Nghệ An" })?.hub.id).toBe("na-dien-chau");

    const vinh = findNearestRailStation({ label: "Huyện Diễn Châu, Nghệ An" });
    expect(vinh?.station.stationName).toBe("Ga Vinh");
    expect(vinh?.corridorToHaNoi?.railDistanceKm).toBe(319);

    const daNang = findNearestRailStation({ label: "Quận Hải Châu, Đà Nẵng" });
    expect(daNang?.station.stationName).toBe("Ga Đà Nẵng");
    expect(daNang?.corridorToHaNoi?.railDistanceKm).toBe(791);

    const hcm = findNearestRailStation({ label: "Thành phố Thủ Đức, TP.HCM" });
    expect(hcm?.station.stationName).toBe("Ga Sài Gòn");
    expect(hcm?.corridorToHaNoi?.railDistanceKm).toBe(1726);

    // Direct coach corridor exists for 4 northern/north-central localities, null for Đà Nẵng / TP.HCM
    expect(lookupCrawledCoachCorridor({ label: "Huyện Thủy Nguyên" })?.minVnd).toBe(300_000);
    expect(lookupCrawledCoachCorridor({ label: "Quận Hải Châu, Đà Nẵng" })).toBeNull();
  });

  it("prefills district-aware Vexere bus URLs and 12Go/Baolau train URLs", () => {
    expect(vexereBusUrl("Huyện Kiến Xương", "TP Hà Giang", "2026-12-04")).toBe(
      "https://vexere.com/vi-VN/ve-xe-khach-tu-thai-binh-di-ha-giang-154t1221.html?date=04-12-2026&lt=1",
    );
    expect(vexereBusUrl("Huyện Diễn Châu, Nghệ An", "TP Hà Giang", "2026-12-04")).toBe(
      "https://vexere.com/vi-VN/ve-xe-khach-tu-nghe-an-di-ha-giang-141t1221.html?date=04-12-2026&lt=1",
    );
    expect(train12GoUrl("Ga Đà Nẵng", "Ga Hà Nội", "2026-12-04")).toBe(
      "https://12go.asia/vi/travel/da-nang/hanoi?date=2026-12-04",
    );
    expect(trainBaolauUrl("TP. Hồ Chí Minh (Ga Sài Gòn)", "Ga Hà Nội")).toBe(
      "https://www.baolau.com/vi/s/ho-chi-minh/hanoi",
    );
  });

  it("uses crawled Wikipedia mileage & station names in TRAIN_COACH and renders crawled reference block in TripsageAccessLegCard", () => {
    const daNangOrigin: OriginSelection = {
      label: "Quận Sơn Trà, Đà Nẵng",
      latitude: 16.0912,
      longitude: 108.2381,
      source: "NOMINATIM",
      confirmed: true,
    };

    const { accessLeg } = buildCoachReturnAndAccessLeg({
      homeOrigin: daNangOrigin,
      startDate: "2026-12-05",
      sightseeingDays: 4,
      arrivalAtHubMinute: 18 * 60,
      travelers: 2,
      wayToHaGiang: "TRAIN_COACH",
      haNoiToHgRoad: { distanceKm: 295, durationMinutes: 450 },
    });

    expect(accessLeg.outbound[0]?.mode).toBe("TRAIN");
    expect(accessLeg.outbound[0]?.distanceKm).toBe(791);
    expect(accessLeg.outbound[0]?.from).toContain("Ga Đà Nẵng");

    const links = buildAccessLegBookingLinks({
      segments: accessLeg.outbound,
      homeCity: daNangOrigin.label,
      departDate: "2026-12-04",
      returnDate: "2026-12-08",
      direction: "outbound",
    });
    expect(links.map(l => l.label)).toEqual(["Đường sắt VN", "12Go", "Baolau", "Vexere"]);

    const refData = buildTransitReferenceDisplay({
      homeCity: daNangOrigin.label,
      segments: accessLeg.outbound,
      direction: "outbound",
    });
    expect(refData?.railLine?.railDistanceKm).toBe(791);
    expect(refData?.railLine?.trains).toContain("SE1");
    expect(refData?.coachLine?.corridorLabel).toBe("Hà Nội ⇄ TP Hà Giang");

    const html = renderToStaticMarkup(
      createElement(TripsageAccessLegCard, {
        leg: accessLeg,
        only: "outbound",
        departDate: "2026-12-05",
        returnDate: "2026-12-08",
      }),
    );
    expect(html).toContain("data-testid=\"transit-catalog-reference\"");
    expect(html).toContain("Ga Đà Nẵng ⇄ Ga Hà Nội");
    expect(html).toContain("SE1");
    expect(html).toContain("Xem giờ chạy từng chuyến tàu");
    expect(html).toContain("Xem nhà xe, SĐT &amp; giờ xuất bến");
    expect(html).toContain("href=\"tel:");
    expect(html).toContain("12Go");
    expect(html).toContain("Baolau");
    expect(html).toContain("Vexere");

    // Verify clean operator hotlines, expanded operator count, and physically sane road distance (km)
    const haNoiCoach = lookupCrawledCoachCorridor({ provinceId: "ha-noi" });
    const haiPhongCoach = lookupCrawledCoachCorridor({ provinceId: "hai-phong" });
    const thaiBinhCoach = lookupCrawledCoachCorridor({ provinceId: "thai-binh" });
    const ngheAnCoach = lookupCrawledCoachCorridor({ provinceId: "nghe-an" });
    expect(haNoiCoach?.distanceKm).toBe(320);
    expect(haiPhongCoach?.distanceKm).toBe(420);
    expect(thaiBinhCoach?.distanceKm).toBe(400);
    expect(ngheAnCoach?.distanceKm).toBe(650);
    expect(haNoiCoach?.operators.length).toBeGreaterThanOrEqual(10);
    expect(haiPhongCoach?.operators.length).toBeGreaterThanOrEqual(4);
    expect(haNoiCoach?.operators.find(o => o.name.includes("Bằng Phấn"))?.hotline).toBe("0917.898.898");
    expect(haNoiCoach?.operators.find(o => o.name.includes("Quang Nghị"))?.hotline).toBe("0949.744.733");
    expect(haNoiCoach?.operators.find(o => o.name.includes("Mạnh Quân"))?.hotline).toBe("0965.282.588");
    expect(haNoiCoach?.operators.find(o => o.name.includes("Quang Tuyến"))?.hotline).toBe("0588.235.235");
    expect(haiPhongCoach?.operators.find(o => o.name.includes("Kết Đoàn"))?.hotline).toBe("0988.911.777");
    expect(thaiBinhCoach?.operators.find(o => o.name.includes("Quang Nghị"))?.hotline).toBe("0949.744.733");

    const promptTable = formatCrawledTransitCatalogForPrompt();
    expect(promptTable).toContain("Hải Phòng ⇄ TP Hà Giang");
    expect(promptTable).toContain("Nghệ An ⇄ TP Hà Giang");
    expect(promptTable).toContain("Ga Vinh ⇄ Ga Hà Nội");
    expect(promptTable).toContain("Ga Sài Gòn ⇄ Ga Hà Nội");
  });
});
