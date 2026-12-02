import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatCrawledTransitCatalogForPrompt } from "../transit-catalog/transit-catalog-service";
import { crawledTransitCatalogSchema, type CrawledTransitCatalog } from "../transit-catalog/transit-catalog-contract";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { readActiveCatalog } from "../crawler/crawler-cache";
import { formatVietnamDateDdMmYyyy, type CatalogStalenessInfo } from "../crawler/crawler-contract";
import type { CrawlerStore } from "../crawler/crawler-store";
import { crawledFlightsCatalogSchema, type CrawledFlightsCatalog } from "../crawler/flights-contract";
import { CRAWLED_FLIGHTS_CATALOG } from "../crawler/crawled-flights-catalog.generated";
import { crawledRentalsCatalogSchema, type CrawledRentalsCatalog } from "../crawler/rentals-contract";
import { CRAWLED_RENTALS_CATALOG } from "../crawler/crawled-rentals-catalog.generated";
import { coachOperatorExclusionKey } from "../crawler/travel-logistics-lookup";

function filterTransitCatalogExclusions(
  catalog: CrawledTransitCatalog,
  excludedKeys: ReadonlySet<string>,
): CrawledTransitCatalog {
  if (excludedKeys.size === 0) return catalog;
  return {
    ...catalog,
    coachCorridors: catalog.coachCorridors
      .filter(c => !excludedKeys.has(`coach:${c.provinceId}`) && !excludedKeys.has(c.provinceId))
      .map(c => ({
        ...c,
        operators: c.operators.filter(
          op => !excludedKeys.has(coachOperatorExclusionKey(c.provinceId, op.name)),
        ),
      })),
    railCorridors: catalog.railCorridors.filter(
      r => !excludedKeys.has(`rail:${r.provinceId}`) && !excludedKeys.has(r.provinceId),
    ),
  };
}

function formatCrawledRentalsForPrompt(
  catalog: CrawledRentalsCatalog = CRAWLED_RENTALS_CATALOG,
  excludedKeys: ReadonlySet<string> = new Set(),
  staleness?: CatalogStalenessInfo,
): string {
  const active = catalog.items.filter(i => !excludedKeys.has(i.itemKey));
  const featured = [
    ...active.filter(i => i.clusterId === "tp-ha-giang").slice(0, 5),
    ...active.filter(i => i.clusterId === "dong-van").slice(0, 2),
  ];
  if (featured.length === 0) return "";
  const dateLabel = formatVietnamDateDdMmYyyy(staleness?.crawledAt ?? catalog.generatedAt);
  const staleNote = staleness?.isStale ? " — dữ liệu có thể đã cũ (> 30 ngày)" : "";
  const lines = [
    `### Cơ sở thuê xe tham khảo tại Hà Giang (cập nhật ${dateLabel}${staleNote} — gọi lookupTravelLogistics kind=RENTALS để xem đầy đủ)`,
    "| Cơ sở | Khu vực | Giá tham khảo/ngày | Tiện ích sáng sớm | Liên hệ |",
    "|---|---|---|---|---|",
  ];
  for (const s of featured) {
    const price = s.minVndPerDay != null
      ? (s.maxVndPerDay && s.maxVndPerDay !== s.minVndPerDay
        ? `${s.minVndPerDay.toLocaleString("vi-VN")}–${s.maxVndPerDay.toLocaleString("vi-VN")}đ`
        : `${s.minVndPerDay.toLocaleString("vi-VN")}đ`)
      : "liên hệ";
    const perks = [
      s.earlyRestFree ? "nghỉ/tắm miễn phí sáng sớm" : null,
      s.busStationDelivery ? "gần/giao bến xe" : null,
    ].filter(Boolean).join(", ") || "thuê xe máy";
    lines.push(`| ${s.name} | ${s.clusterName} | ${price} | ${perks} | ${s.phone ?? "—"} |`);
  }
  return lines.join("\n");
}

function formatCrawledFlightsForPrompt(
  catalog: CrawledFlightsCatalog = CRAWLED_FLIGHTS_CATALOG,
  excludedKeys: ReadonlySet<string> = new Set(),
  staleness?: CatalogStalenessInfo,
): string {
  const activeCorridors = catalog.corridors.filter(
    c =>
      !excludedKeys.has(c.itemKey)
      && !excludedKeys.has(`flights:${c.originCode}-${c.destinationCode}`)
      && !excludedKeys.has(`flight:${c.originCode}-${c.destinationCode}`)
      && !excludedKeys.has(c.originCode),
  );
  if (activeCorridors.length === 0) return "";
  const dateLabel = formatVietnamDateDdMmYyyy(staleness?.crawledAt ?? catalog.generatedAt);
  const staleNote = staleness?.isStale ? " — dữ liệu có thể đã cũ (> 3 ngày)" : "";
  const lines = [
    `### Vé máy bay nội địa → Hà Nội (HAN) tham khảo (cập nhật ${dateLabel}${staleNote} — dùng searchFlights khi cần bảng giá chi tiết từng hãng)`,
    "| Chặng bay | Thời gian bay | Tần suất / Khung giờ khởi hành | Giá 1 chiều tham khảo từ |",
    "|---|---|---|---|",
  ];
  for (const c of activeCorridors) {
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

let cachedBaseFixtureSection: string | undefined;

function readBaseFixtureTransportSection(): string {
  if (cachedBaseFixtureSection !== undefined) return cachedBaseFixtureSection;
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
      cachedBaseFixtureSection = (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
      return cachedBaseFixtureSection;
    } catch {
      // Ignore read errors and fall through to embedded copy.
    }
  }
  cachedBaseFixtureSection = EMBEDDED_TRANSPORT_SECTION;
  return cachedBaseFixtureSection;
}

/**
 * Synchronous transport reference section backed by bundled `.generated.ts` catalogs (kept for sync unit tests/fallbacks).
 */
export function readPriceReferenceTransportSection(): string | null {
  const baseSection = readBaseFixtureTransportSection();
  return [
    baseSection,
    formatCrawledTransitCatalogForPrompt(),
    formatCrawledFlightsForPrompt(),
    formatCrawledRentalsForPrompt(),
  ].filter(Boolean).join("\n\n");
}

/**
 * Live transport reference section backed by active Neon `CrawledCatalogSnapshot`s (`TRANSIT`, `FLIGHTS`, `RENTALS`)
 * via `readActiveCatalog` (honors Admin `/admin/crawler` refreshes & exclusions, with automatic `.generated.ts` fallback).
 */
export async function readLivePriceReferenceTransportSection(options?: {
  store?: CrawlerStore | null;
  now?: () => Date;
}): Promise<string | null> {
  const baseSection = readBaseFixtureTransportSection();
  const [transit, flights, rentals] = await Promise.all([
    readActiveCatalog({
      kind: "TRANSIT",
      store: options?.store ?? null,
      schema: crawledTransitCatalogSchema,
      fallback: { data: CRAWLED_TRANSIT_CATALOG, crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt },
      now: options?.now,
    }),
    readActiveCatalog({
      kind: "FLIGHTS",
      store: options?.store ?? null,
      schema: crawledFlightsCatalogSchema,
      fallback: { data: CRAWLED_FLIGHTS_CATALOG, crawledAt: CRAWLED_FLIGHTS_CATALOG.generatedAt },
      now: options?.now,
    }),
    readActiveCatalog({
      kind: "RENTALS",
      store: options?.store ?? null,
      schema: crawledRentalsCatalogSchema,
      fallback: { data: CRAWLED_RENTALS_CATALOG, crawledAt: CRAWLED_RENTALS_CATALOG.generatedAt },
      now: options?.now,
    }),
  ]);

  const filteredTransit = filterTransitCatalogExclusions(transit.data, transit.excludedKeys);
  return [
    baseSection,
    formatCrawledTransitCatalogForPrompt(filteredTransit, transit.staleness),
    formatCrawledFlightsForPrompt(flights.data, flights.excludedKeys, flights.staleness),
    formatCrawledRentalsForPrompt(rentals.data, rentals.excludedKeys, rentals.staleness),
  ].filter(Boolean).join("\n\n");
}
