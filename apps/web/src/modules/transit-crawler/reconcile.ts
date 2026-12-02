import {
  crawledTransitCatalogSchema,
  type CrawlAuditEntry,
  type CrawledCoachCorridor,
  type CrawledCoachOperator,
  type CrawledProvinceDistricts,
  type CrawledRailCorridor,
  type CrawledRailStation,
  type CrawledTransitCatalog,
  type TargetProvinceId,
} from "../transit-catalog/transit-catalog-contract";
import type { CoachPageExtract } from "./adapters/coach-route-html.adapter";
import { foldVietnamese, haversineKm } from "./vi-transit-parser";

const HA_GIANG_HUB = { latitude: 22.8233, longitude: 104.9836 };

const PROVINCE_ANCHORS: Record<TargetProvinceId, { latitude: number; longitude: number }> = {
  "ha-noi": { latitude: 21.0285, longitude: 105.8542 },
  "hai-phong": { latitude: 20.8449, longitude: 106.6881 },
  "thai-binh": { latitude: 20.4463, longitude: 106.3366 },
  "nghe-an": { latitude: 18.6796, longitude: 105.6813 },
  "da-nang": { latitude: 16.0544, longitude: 108.2022 },
  "ho-chi-minh": { latitude: 10.7769, longitude: 106.7009 },
};

const PROVINCE_LABELS: Record<TargetProvinceId, string> = {
  "ha-noi": "Hà Nội",
  "hai-phong": "Hải Phòng",
  "thai-binh": "Thái Bình",
  "nghe-an": "Nghệ An",
  "da-nang": "Đà Nẵng",
  "ho-chi-minh": "TP. Hồ Chí Minh",
};

/**
 * Reconciles multi-source crawled coach extracts for one province into a single verified corridor:
 * - Deduplicates operators across sources (merging clocks, vehicle types, and fare bounds).
 * - Filters out obvious price outliers (> 2.5x median or out-of-range charter fares).
 * - Retains full provenance (`sources[]` with `url`, `fetchedAt`, `contentHash`, `evidenceQuote`).
 */
export function reconcileCoachCorridor(
  provinceId: TargetProvinceId,
  extracts: readonly CoachPageExtract[],
  generatedAt: string,
): CrawledCoachCorridor {
  if (extracts.length === 0) {
    throw new Error(`NO_COACH_EXTRACTS_FOR_${provinceId}`);
  }

  const allPrices: number[] = [];
  const allDurations: number[] = [];
  const allDistances: number[] = [];
  const outClocks = new Set<string>();
  const retClocks = new Set<string>();
  const vehicleTypes = new Set<string>();
  const operatorsByKey = new Map<string, CrawledCoachOperator>();
  const sources = extracts.map(e => e.source);

  for (const ext of extracts) {
    if (ext.distanceKm != null) allDistances.push(ext.distanceKm);
    if (ext.minVnd != null) allPrices.push(ext.minVnd);
    if (ext.maxVnd != null) allPrices.push(ext.maxVnd);
    if (ext.typicalDurationMinutes != null) allDurations.push(ext.typicalDurationMinutes);
    ext.outboundClocks.forEach(c => outClocks.add(c));
    ext.returnClocks.forEach(c => retClocks.add(c));
    ext.vehicleTypes.forEach(t => vehicleTypes.add(t));

    for (const op of ext.operators) {
      const key = foldVietnamese(op.name).replace(/^nha xe\s+/u, "");
      const prev = operatorsByKey.get(key);
      if (!prev) {
        operatorsByKey.set(key, { ...op });
      } else {
        const mins = [prev.minVnd, op.minVnd].filter((v): v is number => v != null);
        const maxs = [prev.maxVnd, op.maxVnd].filter((v): v is number => v != null);
        // Prefer direct operator website hotline over multi-operator aggregator hotline
        const prevIsAggregator = prev.sourceUrl.includes("xekhachhanoihagiang.vn");
        const nextIsAggregator = op.sourceUrl.includes("xekhachhanoihagiang.vn");
        const preferredHotline =
          op.hotline && (!prev.hotline || (prevIsAggregator && !nextIsAggregator))
            ? op.hotline
            : prev.hotline;
        operatorsByKey.set(key, {
          ...prev,
          outboundClocks: [...new Set([...prev.outboundClocks, ...op.outboundClocks])].sort(),
          returnClocks: [...new Set([...prev.returnClocks, ...op.returnClocks])].sort(),
          vehicleTypes: [...new Set([...prev.vehicleTypes, ...op.vehicleTypes])],
          minVnd: mins.length ? Math.min(...mins) : null,
          maxVnd: maxs.length ? Math.max(...maxs) : null,
          pickupSummary: prev.pickupSummary ?? op.pickupSummary,
          hotline: preferredHotline,
        });
      }
    }
  }

  // Outlier guard: discard prices > 2.5x median when >= 3 samples exist.
  const sortedPrices = [...allPrices].sort((a, b) => a - b);
  let filteredPrices = sortedPrices;
  if (sortedPrices.length >= 3) {
    const median = sortedPrices[Math.floor(sortedPrices.length / 2)]!;
    const bounded = sortedPrices.filter(p => p >= median * 0.4 && p <= median * 2.5);
    if (bounded.length > 0) filteredPrices = bounded;
  }

  const typicalDurationMinutes =
    allDurations.length > 0
      ? Math.round(allDurations.reduce((sum, v) => sum + v, 0) / allDurations.length)
      : null;

  // Physical Haversine guard: road distance to TP Hà Giang must exceed straight-line distance * 1.15
  // (prevents footer mentions of Hà Nội's ~300 km from polluting farther provinces like Hải Phòng).
  const minPhysicalKm = Math.round(haversineKm(PROVINCE_ANCHORS[provinceId], HA_GIANG_HUB) * 1.15);
  const saneDistances = allDistances.filter(km => km >= minPhysicalKm).sort((a, b) => a - b);
  const distanceKm =
    saneDistances.length > 0
      ? saneDistances[Math.floor(saneDistances.length / 2)]!
      : allDistances.length > 0
        ? allDistances[0]!
        : null;

  return {
    provinceId,
    provinceName: PROVINCE_LABELS[provinceId],
    toHub: "TP Hà Giang",
    directService: true,
    distanceKm,
    minVnd: filteredPrices.length ? filteredPrices[0]! : null,
    maxVnd: filteredPrices.length ? filteredPrices[filteredPrices.length - 1]! : null,
    typicalDurationMinutes,
    departureClocksOutbound: [...outClocks].sort(),
    departureClocksReturn: [...retClocks].sort(),
    vehicleTypes: [...vehicleTypes],
    operators: [...operatorsByKey.values()].slice(0, 14),
    sources,
    crawledAt: generatedAt,
  };
}

export function buildValidatedCatalog(input: {
  generatedAt: string;
  crawlerUserAgent: string;
  provinces: CrawledProvinceDistricts[];
  coachCorridors: CrawledCoachCorridor[];
  railStations: CrawledRailStation[];
  railCorridors: CrawledRailCorridor[];
  auditEntries: CrawlAuditEntry[];
}): CrawledTransitCatalog {
  const okCount = input.auditEntries.filter(e => e.status === "OK" || e.status === "NOT_MODIFIED").length;
  const blockedCount = input.auditEntries.filter(e => e.status === "BLOCKED_BY_POLICY").length;
  const errorCount = input.auditEntries.filter(e => e.status === "ERROR").length;

  return crawledTransitCatalogSchema.parse({
    schemaVersion: "1.0",
    generatedAt: input.generatedAt,
    crawlerUserAgent: input.crawlerUserAgent,
    provinces: input.provinces,
    coachCorridors: input.coachCorridors,
    railStations: input.railStations,
    railCorridors: input.railCorridors,
    crawlAudit: {
      totalSources: input.auditEntries.length,
      okCount,
      blockedCount,
      errorCount,
      entries: input.auditEntries,
    },
  });
}

export function formatTransitCatalogJson(catalog: CrawledTransitCatalog): string {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function formatTransitCatalogModuleTs(catalog: CrawledTransitCatalog): string {
  return [
    "/* eslint-disable */",
    "/**",
    " * AUTO-GENERATED by `apps/web/scripts/crawl-transit-catalog.mts` (zero third-party APIs).",
    ` * Generated at: ${catalog.generatedAt}`,
    ` * Crawler UA: ${catalog.crawlerUserAgent}`,
    " * Verified by Zod schema (`crawledTransitCatalogSchema`). Do not edit manually; rerun the crawler script.",
    " */",
    "import rawCatalog from \"./crawled-transit-catalog.generated.json\";",
    "import type { CrawledTransitCatalog } from \"./transit-catalog-contract\";",
    "",
    "export const CRAWLED_TRANSIT_CATALOG = rawCatalog as unknown as CrawledTransitCatalog;",
    "",
  ].join("\n");
}

export function formatTransitReviewMarkdown(catalog: CrawledTransitCatalog): string {
  const lines: string[] = [
    "# Báo cáo thu thập & kiểm định dữ liệu giao thông (Zero-API Polite Crawler)",
    "",
    `- **Thời điểm chạy:** \`${catalog.generatedAt}\``,
    `- **Crawler User-Agent:** \`${catalog.crawlerUserAgent}\``,
    `- **Tổng nguồn kiểm tra:** ${catalog.crawlAudit.totalSources} (OK: ${catalog.crawlAudit.okCount}, Bị chặn bởi robots/WAF & bỏ qua đúng luật: ${catalog.crawlAudit.blockedCount}, Lỗi: ${catalog.crawlAudit.errorCount})`,
    `- **Không dùng API bên thứ 3:** 0 SerpApi, 0 Google Places/Routes, 0 OpenAI LLM — 100% parse HTML công khai tuân thủ \`robots.txt\` + bộ bóc tách tiếng Việt tất định.`,
    "",
    "## 1. Phạm vi quận/huyện đã thu thập cho 6 địa phương demo (Wikipedia CC BY-SA 4.0)",
    "",
    "| Địa phương | Số quận/huyện/thị xã | Một số đơn vị tiêu biểu | Content SHA-256 (8 ký tự đầu) |",
    "| --- | ---: | --- | --- |",
  ];

  for (const p of catalog.provinces) {
    const sample = p.districts.slice(0, 8).map(d => d.name).join(", ");
    lines.push(
      `| ${p.provinceName} | ${p.districts.length} | ${sample}${p.districts.length > 8 ? "…" : ""} | \`${p.source.contentHash.slice(0, 8)}\` |`,
    );
  }

  lines.push(
    "",
    "## 2. Tuyến xe khách chạy thẳng lên TP Hà Giang",
    "",
    "| Địa phương | Quãng đường | Giá vé đơn tham khảo (VNĐ) | Thời gian ước tính | Khung giờ xuất bến tiêu biểu | Nhà xe & SĐT trích xuất | Nguồn |",
    "| --- | ---: | --- | --- | --- | --- | --- |",
  );

  for (const c of catalog.coachCorridors) {
    const km = c.distanceKm != null ? `~${c.distanceKm.toLocaleString("vi-VN")} km` : "—";
    const price =
      c.minVnd != null && c.maxVnd != null
        ? `${c.minVnd.toLocaleString("vi-VN")} – ${c.maxVnd.toLocaleString("vi-VN")}đ`
        : "Chưa có giá";
    const dur = c.typicalDurationMinutes != null ? `~${(c.typicalDurationMinutes / 60).toFixed(1)} giờ` : "—";
    const clocks = c.departureClocksOutbound.slice(0, 6).join(", ") || "—";
    const ops =
      c.operators
        .map(o => (o.hotline ? `${o.name} (${o.hotline})` : o.name))
        .join(", ") || "—";
    const srcs = c.sources.map(s => `[link](${s.url})`).join(", ");
    lines.push(`| ${c.provinceName} → ${c.toHub} | ${km} | ${price} | ${dur} | ${clocks} | ${ops} | ${srcs} |`);
  }

  lines.push(
    "",
    "## 3. Tuyến tàu hỏa về Ga Hà Nội (đối chiếu lý trình Wikipedia + bảng giờ công khai)",
    "",
    `- **Tổng số nhà ga tuyến Thống Nhất đã bóc từ Wikipedia:** ${catalog.railStations.length} ga.`,
    "",
    "| Ga đi → Ga đến | Lý trình đường sắt | Thời gian chạy | Ghế mềm tham khảo | Giường nằm tham khảo | Mác tàu | Nguồn |",
    "| --- | ---: | --- | --- | --- | --- | --- |",
  );

  for (const r of catalog.railCorridors) {
    const dur = `${Math.floor(r.minDurationMinutes / 60)}h${String(r.minDurationMinutes % 60).padStart(2, "0")} – ${Math.floor(r.maxDurationMinutes / 60)}h${String(r.maxDurationMinutes % 60).padStart(2, "0")}`;
    const seat =
      r.seatMinVnd != null && r.seatMaxVnd != null
        ? `${r.seatMinVnd.toLocaleString("vi-VN")} – ${r.seatMaxVnd.toLocaleString("vi-VN")}đ`
        : "—";
    const sleeper =
      r.sleeperMinVnd != null && r.sleeperMaxVnd != null
        ? `${r.sleeperMinVnd.toLocaleString("vi-VN")} – ${r.sleeperMaxVnd.toLocaleString("vi-VN")}đ`
        : "—";
    const srcs = r.sources.map(s => `[link](${s.url})`).join(", ");
    lines.push(
      `| ${r.stationName} ⇄ ${r.toStation} | ~${r.railDistanceKm.toLocaleString("vi-VN")} km | ${dur} | ${seat} | ${sleeper} | ${r.trainCodes.join(", ")} | ${srcs} |`,
    );
  }

  lines.push(
    "",
    "## 4. Nhật ký kiểm soát tuân thủ (`robots.txt` & chính sách anti-bot)",
    "",
    "| Nguồn | Adapter | Trạng thái | HTTP | SHA-256 | Ghi chú |",
    "| --- | --- | --- | ---: | --- | --- |",
  );

  for (const entry of catalog.crawlAudit.entries) {
    lines.push(
      `| ${entry.url} | \`${entry.adapter}\` | \`${entry.status}\` | ${entry.httpStatus ?? "—"} | \`${entry.contentHash ? entry.contentHash.slice(0, 10) : "—"}\` | ${entry.detail} |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}
