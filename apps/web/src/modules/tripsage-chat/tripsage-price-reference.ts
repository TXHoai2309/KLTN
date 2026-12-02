import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatCrawledTransitCatalogForPrompt } from "../transit-catalog/transit-catalog-service";
import { CRAWLED_FLIGHTS_CATALOG } from "../crawler/crawled-flights-catalog.generated";
import { CRAWLED_RENTALS_CATALOG } from "../crawler/crawled-rentals-catalog.generated";

function formatCrawledRentalsForPrompt(): string {
  const tpShops = CRAWLED_RENTALS_CATALOG.items.filter(i => i.clusterId === "tp-ha-giang").slice(0, 6);
  if (tpShops.length === 0) return "";
  const lines = [
    "### Cơ sở thuê xe máy tham khảo tại TP Hà Giang (dành cho khách lên xe đêm sáng sớm)",
    "| Cơ sở | Giá tham khảo/ngày | Tiện ích sáng sớm | Liên hệ |",
    "|---|---|---|---|",
  ];
  for (const s of tpShops) {
    const price = s.minVndPerDay != null
      ? (s.maxVndPerDay && s.maxVndPerDay !== s.minVndPerDay
        ? `${s.minVndPerDay.toLocaleString("vi-VN")}–${s.maxVndPerDay.toLocaleString("vi-VN")}đ`
        : `${s.minVndPerDay.toLocaleString("vi-VN")}đ`)
      : "liên hệ";
    const perks = [
      s.earlyRestFree ? "nghỉ/tắm miễn phí sáng sớm" : null,
      s.busStationDelivery ? "gần/giao bến xe" : null,
    ].filter(Boolean).join(", ") || "thuê xe máy";
    lines.push(`| ${s.name} | ${price} | ${perks} | ${s.phone ?? "—"} |`);
  }
  return lines.join("\n");
}

function formatCrawledFlightsForPrompt(): string {
  const lines = [
    "### Vé máy bay nội địa → Hà Nội (HAN) tham khảo (thời gian bay & khung giờ — dùng searchFlights khi cần bảng giá chi tiết từng hãng)",
    "| Chặng bay | Thời gian bay | Tần suất / Khung giờ khởi hành | Giá 1 chiều tham khảo từ |",
    "|---|---|---|---|",
  ];
  for (const c of CRAWLED_FLIGHTS_CATALOG.corridors) {
    const win = c.earliestDepartWindow && c.latestDepartWindow
      ? `${c.earliestDepartWindow}–${c.latestDepartWindow}`
      : c.earliestDepartWindow
        ? `sớm nhất ${c.earliestDepartWindow}`
        : c.latestDepartWindow
          ? `muộn nhất ${c.latestDepartWindow}`
          : null;
    const freqWin = [c.dailyFrequency, win].filter(Boolean).join(" · ") || "nhiều chuyến/ngày";
    const fare = c.lowestAllInOneWayVnd != null ? `${c.lowestAllInOneWayVnd.toLocaleString("vi-VN")}đ` : "tra qua searchFlights";
    lines.push(`| ${c.originCity} (${c.originCode}) ⇄ Hà Nội (HAN) | ~${c.durationText} (${c.durationMinutes}p) | ${freqWin} | ${fare} |`);
  }
  return lines.join("\n");
}

/**
 * Embedded fallback synced verbatim with `docs/fixtures/price-reference-ha-giang.md` (`## Đi lại`)
 * so Vercel serverless production deployments (where `../../docs/fixtures` is outside the bundle)
 * read the exact same approved price reference as local dev and `APPROVED_ACCESS_ROUTE_PRICES`.
 */
const EMBEDDED_TRANSPORT_SECTION = [
  "## Đi lại",
  "",
  "| Khoản | Mức tham khảo | Ghi chú |",
  "|---|---|---|",
  "| Xăng RON 95 | ~23.000đ/lít | Hệ thống dùng làm mặc định cho tiền xăng |",
  "| Thuê xe máy số tại TP Hà Giang | 150.000–200.000đ/ngày | Thường kèm mũ bảo hiểm |",
  "| Thuê xe máy côn tay | 250.000–350.000đ/ngày | |",
  "| Thuê xe máy có người lái (easy rider) | 700.000–1.000.000đ/ngày | |",
  "| Xe khách giường nằm Hà Nội ⇄ TP Hà Giang | 250.000–400.000đ/lượt | 6–7 giờ, nhiều chuyến đêm |",
  "| Vé máy bay TP Hồ Chí Minh ⇄ Hà Nội (phổ thông) | 1.200.000–2.500.000đ/lượt | Thay đổi theo mùa |",
  "| Gửi xe máy qua đêm | 10.000–20.000đ/đêm | |",
].join("\n");

/**
 * Reads the owner-maintained `## Đi lại` table from `docs/fixtures/price-reference-ha-giang.md`
 * for train / sleeper-bus estimates (D10, ADR-52), falling back to the synced embedded copy in
 * production serverless bundles. Never invents routes or numbers outside the approved table.
 */
let cachedTransportSection: string | null | undefined;

export function readPriceReferenceTransportSection(): string | null {
  if (cachedTransportSection !== undefined) return cachedTransportSection;
  const candidates = [
    resolve(process.cwd(), "docs/fixtures/price-reference-ha-giang.md"),
    resolve(process.cwd(), "../../docs/fixtures/price-reference-ha-giang.md"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const raw = readFileSync(path, "utf8");
      const start = raw.indexOf("## Đi lại");
      if (start === -1) continue;
      const rest = raw.slice(start);
      const nextHeading = rest.indexOf("\n## ", 1);
      const baseSection = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
      const rentalsSection = formatCrawledRentalsForPrompt();
      cachedTransportSection = [baseSection, formatCrawledTransitCatalogForPrompt(), formatCrawledFlightsForPrompt(), rentalsSection].filter(Boolean).join("\n\n");
      return cachedTransportSection;
    } catch {
      // Ignore read errors and fall through to embedded copy.
    }
  }
  const rentalsSection = formatCrawledRentalsForPrompt();
  cachedTransportSection = [EMBEDDED_TRANSPORT_SECTION, formatCrawledTransitCatalogForPrompt(), formatCrawledFlightsForPrompt(), rentalsSection].filter(Boolean).join("\n\n");
  return cachedTransportSection;
}
