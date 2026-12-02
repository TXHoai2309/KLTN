import { describe, expect, it, vi } from "vitest";
import { parseCoachRouteHtml } from "./adapters/coach-route-html.adapter";
import { parseRailTimetableHtml } from "./adapters/rail-timetable-html.adapter";
import { parseWikipediaDistrictsHtml } from "./adapters/wikipedia-districts.adapter";
import { parseWikipediaRailStationsHtml } from "./adapters/wikipedia-rail.adapter";
import { decodeHtmlEntities, extractHtmlTables, extractTelLinks } from "./html-parser";
import { detectAntiBotChallenge, PoliteFetcher, sha256Hex } from "./polite-fetcher";
import { reconcileCoachCorridor } from "./reconcile";
import { evaluateRobotsPolicy, parseRobotsTxt } from "./robots-policy";
import {
  extractDepartureClocks,
  extractDurationMinutes,
  extractKmDistance,
  extractTrainCodes,
  extractVietnameseHotlines,
  extractVndPrices,
} from "./vi-transit-parser";

describe("Zero-API Polite Transit Crawler core", () => {
  it("parses robots.txt groups, longest-prefix Allow/Disallow and Crawl-delay", () => {
    const parsed = parseRobotsTxt(`
      # Test robots
      User-agent: *
      Disallow: /admin/
      Allow: /admin/public-schedule
      Crawl-delay: 2

      User-agent: KLTN-HaGiang-TransitCrawler
      Disallow: /private/
      Allow: /
      Sitemap: https://example.test/sitemap.xml
    `);

    expect(parsed.sitemaps).toEqual(["https://example.test/sitemap.xml"]);

    const genericBlocked = evaluateRobotsPolicy(parsed, "/admin/secret", "OtherBot/1.0");
    expect(genericBlocked.allowed).toBe(false);
    expect(genericBlocked.crawlDelaySeconds).toBe(2);

    const genericAllowed = evaluateRobotsPolicy(parsed, "/admin/public-schedule", "OtherBot/1.0");
    expect(genericAllowed.allowed).toBe(true);

    const specificBlocked = evaluateRobotsPolicy(
      parsed,
      "/private/export",
      "KLTN-HaGiang-TransitCrawler/1.0 (+thesis)",
    );
    expect(specificBlocked.allowed).toBe(false);

    const specificAllowed = evaluateRobotsPolicy(
      parsed,
      "/tuyen-xe/ha-noi-ha-giang",
      "KLTN-HaGiang-TransitCrawler/1.0 (+thesis)",
    );
    expect(specificAllowed.allowed).toBe(true);
  });

  it("PoliteFetcher enforces robots.txt disallow, HTTP 403, anti-bot gates, 304 cache and rate limit without bypassing", async () => {
    const sleeps: number[] = [];
    let clockMs = 1_700_000_000_000;
    const calledUrls: string[] = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      if (url === "https://blocked-robots.test/robots.txt") {
        return new Response("User-agent: *\nDisallow: /secret\n", { status: 200 });
      }
      if (url === "https://waf.test/robots.txt") {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url === "https://waf.test/page") {
        return new Response("<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing</body></html>", { status: 200 });
      }
      if (url === "https://forbidden.test/robots.txt") {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url === "https://forbidden.test/page") {
        return new Response("Forbidden", { status: 403 });
      }
      if (url === "https://open.test/robots.txt") {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url === "https://open.test/ok") {
        const inm = (init?.headers as Record<string, string> | undefined)?.["if-none-match"];
        if (inm === "\"v1\"") {
          return new Response(null, { status: 304, headers: { etag: "\"v1\"" } });
        }
        return new Response(
          "<html><head><title>Ok</title><script>const RLCONF={hcaptcha:true};</script></head><body><p>Bảng giá 300.000đ</p></body></html>",
          { status: 200, headers: { etag: "\"v1\"" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const fetcher = new PoliteFetcher({
      minDelayMs: 1000,
      fetcher: mockFetch,
      sleep: async ms => {
        sleeps.push(ms);
        clockMs += ms;
      },
      now: () => new Date(clockMs),
    });

    // 1. robots.txt Disallow -> never fetches target page
    const disallowed = await fetcher.fetchHtml("https://blocked-robots.test/secret/tickets");
    expect(disallowed).toMatchObject({ status: "BLOCKED_BY_POLICY", reason: "ROBOTS_DISALLOW" });
    expect(calledUrls).not.toContain("https://blocked-robots.test/secret/tickets");

    // 2. Cloudflare/anti-bot HTML -> stopped politely
    const waf = await fetcher.fetchHtml("https://waf.test/page");
    expect(waf).toMatchObject({ status: "BLOCKED_BY_POLICY", reason: "ANTI_BOT_GATE" });

    // 3. HTTP 403 -> stopped politely
    const forbidden = await fetcher.fetchHtml("https://forbidden.test/page");
    expect(forbidden).toMatchObject({ status: "BLOCKED_BY_POLICY", reason: "HTTP_FORBIDDEN", httpStatus: 403 });

    // 4. Normal page mentioning hcaptcha inside <script> (like Wikipedia RLCONF) succeeds & enforces delay
    const ok = await fetcher.fetchHtml("https://open.test/ok");
    expect(ok.status).toBe("OK");
    if (ok.status === "OK") {
      expect(ok.contentHash).toMatch(/^[a-f0-9]{64}$/u);
      expect(ok.etag).toBe("\"v1\"");
    }
    expect(sleeps.length).toBeGreaterThan(0);

    // 5. Conditional GET 304 Not Modified
    const cached = await fetcher.fetchHtml("https://open.test/ok", { etag: "\"v1\"" });
    expect(cached).toMatchObject({ status: "NOT_MODIFIED", httpStatus: 304, notModified: true });
  });

  it("detectAntiBotChallenge distinguishes real challenge markup from script config mentions", () => {
    expect(detectAntiBotChallenge("<html><title>Just a moment...</title></html>")).toBe(true);
    expect(detectAntiBotChallenge("<div class=\"cf-turnstile\"></div>")).toBe(true);
    expect(
      detectAntiBotChallenge("<html><title>Hà Nội – Wikipedia</title><script>wgConfirmEdit='hcaptcha';</script><p>Nội dung bài viết</p></html>"),
    ).toBe(false);
  });

  it("decodes Vietnamese HTML entities and parses VND fares while rejecting phone numbers & double-cabin pair prices", () => {
    expect(decodeHtmlEntities("Ga H&agrave; Nội &mdash; 1.726 km &#x2192; Ga S&agrave;i G&ograve;n")).toBe(
      "Ga Hà Nội — 1.726 km → Ga Sài Gòn",
    );

    // Must strip phone numbers 0917.898.898 and 1900.938 and extract valid VN hotlines only (never 00120853)
    const withPhones = "ID 00120853. Hotline 0917.898.898 / 1900.9389. Giá giường nằm 250.000đ, cabin đơn 350.000đ. Cabin đôi: 550.000đ/khoang.";
    const singleOnly = extractVndPrices(withPhones, { excludeDoubleCabin: true });
    expect(singleOnly).toEqual({ minVnd: 250_000, maxVnd: 350_000, samplesVnd: [250_000, 350_000] });
    expect(extractVietnameseHotlines(withPhones)).toEqual(["0917.898.898", "1900.9389"]);
    expect(extractTelLinks("<a href=\"tel:0988911777\">Call</a><a href=\"tel:00120853\">Bad</a><a href=\"tel:19009389\">Desk</a>")).toEqual([
      "0988.911.777",
      "1900.9389",
    ]);

    // Symbol ₫ without ASCII boundary
    expect(extractVndPrices("300000 ₫")).toEqual({ minVnd: 300_000, maxVnd: 300_000, samplesVnd: [300_000] });

    // Clocks, durations, km, train codes
    expect(extractDepartureClocks("06h00 sáng, 17h00 chiều, 19:30, thời gian 8h15'")).toEqual(["06:00", "17:00", "19:30"]);
    expect(extractDurationMinutes("Khoảng 12 - 14 tiếng")).toEqual({ minMinutes: 720, maxMinutes: 840 });
    expect(extractDurationMinutes("15h 05p")).toEqual({ minMinutes: 905, maxMinutes: 905 });
    expect(extractKmDistance("~1.726 km")).toBe(1726);
    expect(extractTrainCodes("SE1, SE3, NA1 và SE19")).toEqual(["SE1", "SE3", "NA1", "SE19"]);
  });

  it("parses coach HTML tables without colliding 'Hà Giang' header with 'Giá vé' and reconciles multi-source prices", () => {
    const html = `
      <html><head><title>Xe Thái Bình - Hà Giang</title></head><body>
      <p>Khoảng 8 tiếng</p>
      <table>
        <tr><th>Phân loại khung giờ</th><th>Đơn vị khai thác</th><th>Giờ xuất bến tại Thái Bình</th><th>Giờ xuất bến tại Hà Giang</th><th>Các dòng xe phục vụ</th><th>Giá vé niêm yết</th></tr>
        <tr><td>Chuyến ngày</td><td>Nhà xe Quang Nghị</td><td>06h00 sáng</td><td>07h00 sáng</td><td>Giường nằm, Cabin đơn</td><td>Đơn: 350.000đ. Đôi: 550.000đ</td></tr>
        <tr><td>Chuyến đêm</td><td>Nhà xe Quang Nghị</td><td>17h00 chiều</td><td>19h00 tối</td><td>Giường nằm, Cabin đơn</td><td>Đơn: 350.000đ. Đôi: 550.000đ</td></tr>
      </table></body></html>
    `;
    const extracted = parseCoachRouteHtml({
      provinceId: "thai-binh",
      html,
      url: "https://example.test/thai-binh-ha-giang",
      fetchedAt: "2026-12-02T04:00:00.000Z",
      contentHash: sha256Hex(html),
    });

    expect(extracted.minVnd).toBe(350_000);
    expect(extracted.maxVnd).toBe(350_000);
    expect(extracted.typicalDurationMinutes).toBe(480);
    expect(extracted.outboundClocks).toEqual(["06:00", "17:00"]);
    expect(extracted.returnClocks).toEqual(["07:00", "19:00"]);
    expect(extracted.operators).toHaveLength(1);

    const reconciled = reconcileCoachCorridor("thai-binh", [extracted], "2026-12-02T04:00:00.000Z");
    expect(reconciled.provinceName).toBe("Thái Bình");
    expect(reconciled.minVnd).toBe(350_000);
    expect(reconciled.sources).toHaveLength(1);
  });

  it("parses rail timetable HTML tables and Wikipedia station/district tables deterministically", () => {
    const railHtml = `
      <html><head><title>Tàu Hà Nội Đà Nẵng</title></head><body>
      <table><tr><th>Thông tin</th><th>Chi tiết</th></tr><tr><td>Khoảng cách</td><td>~791 km</td></tr><tr><td>Các mác tàu</td><td>SE1, SE3</td></tr></table>
      <table><tr><th>Hạng vé</th><th>Giá vé tham khảo (VNĐ)</th></tr><tr><td>Ghế ngồi mềm</td><td>700.000 – 950.000</td></tr><tr><td>Nằm khoang 4</td><td>1.450.000 – 1.850.000</td></tr></table>
      <table><tr><th>Mác tàu</th><th>Giờ xuất phát</th><th>Giờ đến</th><th>Tổng thời gian</th></tr><tr><td>SE1</td><td>22:20</td><td>13:25 (+1)</td><td>15h 05p</td></tr><tr><td>SE3</td><td>19:25</td><td>11:03 (+1)</td><td>15h 38p</td></tr></table>
      </body></html>
    `;
    const rail = parseRailTimetableHtml({
      provinceId: "da-nang",
      stationName: "Ga Đà Nẵng",
      fallbackRailDistanceKm: 791,
      html: railHtml,
      url: "https://vetau247.vn/tau-ha-noi-da-nang",
      fetchedAt: "2026-12-02T04:00:00.000Z",
      contentHash: sha256Hex(railHtml),
    });
    expect(rail.railDistanceKm).toBe(791);
    expect(rail.seatMinVnd).toBe(700_000);
    expect(rail.sleeperMaxVnd).toBe(1_850_000);
    expect(rail.trainCodes).toEqual(["SE1", "SE3"]);
    expect(rail.trains).toHaveLength(2);

    const wikiRailHtml = `<table><tr><th>Ga</th><th>Km</th><th>Địa chỉ</th><th>Ghi chú</th></tr><tr><td>Hà Nội</td><td>0</td><td>120 Lê Duẩn, Hà Nội</td><td></td></tr><tr><td>Vinh</td><td>319,05</td><td>TP Vinh, Nghệ An</td><td></td></tr><tr><td>Sài Gòn</td><td>1.726,2</td><td>Quận 3, TP.HCM</td><td></td></tr></table>`;
    const stations = parseWikipediaRailStationsHtml({ html: wikiRailHtml, url: "https://vi.wikipedia.org/wiki/test" });
    expect(stations.map(s => [s.name, s.kmFromHaNoi])).toEqual([
      ["Ga Hà Nội", 0],
      ["Ga Vinh", 319.05],
      ["Ga Sài Gòn", 1726.2],
    ]);

    const wikiDistrictsHtml = `<table><tr><th>STT</th><th>Tên đơn vị hành chính</th><th>Tỉnh/Thành phố</th></tr>${Array.from({ length: 100 }, (_, i) => `<tr><td>${i + 1}</td><td>Huyện Test ${i}</td><td>Tỉnh Khác</td></tr>`).join("")}<tr><td>101</td><td>Cầu Giấy</td><td>Hà Nội</td></tr><tr><td>102</td><td>Thủy Nguyên</td><td>Hải Phòng</td></tr><tr><td>103</td><td>Kiến Xương</td><td>Thái Bình</td></tr><tr><td>104</td><td>Diễn Châu</td><td>Nghệ An</td></tr><tr><td>105</td><td>Sơn Trà</td><td>Đà Nẵng</td></tr><tr><td>106</td><td>Thủ Đức</td><td>Thành phố Hồ Chí Minh</td></tr></table>`;
    expect(extractHtmlTables(wikiDistrictsHtml)).toHaveLength(1);
    const districts = parseWikipediaDistrictsHtml({
      html: wikiDistrictsHtml,
      url: "https://vi.wikipedia.org/wiki/test-districts",
      fetchedAt: "2026-12-02T04:00:00.000Z",
      contentHash: sha256Hex(wikiDistrictsHtml),
    });
    expect(districts.map(d => [d.provinceId, d.districts[0]?.name])).toEqual([
      ["ha-noi", "Cầu Giấy"],
      ["hai-phong", "Thủy Nguyên"],
      ["thai-binh", "Kiến Xương"],
      ["nghe-an", "Diễn Châu"],
      ["da-nang", "Sơn Trà"],
      ["ho-chi-minh", "Thủ Đức"],
    ]);
  });
});
