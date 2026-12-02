import type {
  CrawlAuditEntry,
  CrawledCoachCorridor,
  CrawledCoachOperator,
  CrawledProvinceDistricts,
  CrawledRailCorridor,
  CrawledRailStation,
  CrawledTransitCatalog,
  TargetProvinceId,
} from "../transit-catalog/transit-catalog-contract";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { parseCoachRouteHtml, type CoachPageExtract } from "../transit-crawler/adapters/coach-route-html.adapter";
import { parseRailTimetableHtml } from "../transit-crawler/adapters/rail-timetable-html.adapter";
import {
  parseWikipediaDistrictsHtml,
  WIKIPEDIA_DISTRICTS_URL,
} from "../transit-crawler/adapters/wikipedia-districts.adapter";
import {
  parseWikipediaRailStationsHtml,
  WIKIPEDIA_RAIL_STATIONS_URL,
} from "../transit-crawler/adapters/wikipedia-rail.adapter";
import {
  DEFAULT_CRAWLER_USER_AGENT,
  PoliteFetcher,
  runParallelByDomain,
} from "../transit-crawler/polite-fetcher";
import { buildValidatedCatalog, reconcileCoachCorridor } from "../transit-crawler/reconcile";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import type {
  CrawlerSourceAuditRow,
  CrawlerSourceDefinition,
} from "./crawler-contract";

type CoachSourceTarget = {
  sourceKey: string;
  provinceId: TargetProvinceId;
  url: string;
  label: string;
  operatorNameHint?: string;
};

type RailSourceTarget = {
  sourceKey: string;
  provinceId: TargetProvinceId;
  stationName: string;
  wikiStationKey: string;
  fallbackRailDistanceKm: number;
  url: string;
  label: string;
};

const WIKI_DISTRICTS_KEY = "transit:wiki-districts";
const WIKI_RAIL_KEY = "transit:wiki-rail";

const COACH_SOURCE_TARGETS: readonly CoachSourceTarget[] = [
  { sourceKey: "transit:coach-hn-index", provinceId: "ha-noi", label: "Xe khách Hà Nội – Hà Giang (tổng hợp)", url: "https://xekhachhanoihagiang.vn/tuyen-xe/ha-noi-ha-giang" },
  { sourceKey: "transit:coach-hn-bang-phan", provinceId: "ha-noi", label: "Nhà xe Bằng Phấn (HN–HG)", url: "https://xebangphan.vn/ve-xe-ha-noi-ha-giang", operatorNameHint: "Nhà xe Bằng Phấn" },
  { sourceKey: "transit:coach-hn-quang-nghi", provinceId: "ha-noi", label: "Nhà xe Quang Nghị (HN–HG)", url: "https://xequangnghihagiang.vn/xe-ha-noi-ha-giang", operatorNameHint: "Nhà xe Quang Nghị" },
  { sourceKey: "transit:coach-hn-manh-quan", provinceId: "ha-noi", label: "Nhà xe Mạnh Quân (HN–HG)", url: "https://xemanhquan.vn/", operatorNameHint: "Nhà xe Mạnh Quân" },
  { sourceKey: "transit:coach-hn-ngoc-cuong", provinceId: "ha-noi", label: "Nhà xe Ngọc Cường (HN–HG)", url: "https://xedihagiang.vn/xe-limousine-ha-noi-ha-giang-ngoc-cuong/", operatorNameHint: "Nhà xe Ngọc Cường" },
  { sourceKey: "transit:coach-hn-quang-tuyen", provinceId: "ha-noi", label: "Nhà xe Quang Tuyến (HN–HG)", url: "https://vexehagiang.vn/xe-quang-tuyen.html", operatorNameHint: "Nhà xe Quang Tuyến" },
  { sourceKey: "transit:coach-hn-thang-linh", provinceId: "ha-noi", label: "Nhà xe Thắng Linh (HN–HG)", url: "https://xekhachhanoihagiang.vn/nha-xe/thang-linh", operatorNameHint: "Nhà xe Thắng Linh" },
  { sourceKey: "transit:coach-hn-minh-cuong", provinceId: "ha-noi", label: "Nhà xe Minh Cương (HN–HG)", url: "https://xekhachhanoihagiang.vn/nha-xe/minh-cuong", operatorNameHint: "Nhà xe Minh Cương" },
  { sourceKey: "transit:coach-hp-ket-doan", provinceId: "hai-phong", label: "Nhà xe Kết Đoàn (HP–HG)", url: "https://ketdoanbus.com/hai-phong-di-ha-giang", operatorNameHint: "Nhà xe Kết Đoàn" },
  { sourceKey: "transit:coach-hp-bang-phan", provinceId: "hai-phong", label: "Nhà xe Bằng Phấn (HP–HG)", url: "https://xebangphan.vn/xe-bang-phan-ha-giang-hai-phong", operatorNameHint: "Nhà xe Bằng Phấn" },
  { sourceKey: "transit:coach-hp-index", provinceId: "hai-phong", label: "Xe khách Hải Phòng – Hà Giang (tổng hợp)", url: "https://xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang" },
  { sourceKey: "transit:coach-tb-index", provinceId: "thai-binh", label: "Xe khách Thái Bình – Hà Giang", url: "https://xekhachhanoihagiang.vn/tuyen-xe/thai-binh-ha-giang" },
  { sourceKey: "transit:coach-na-index", provinceId: "nghe-an", label: "Xe khách Nghệ An – Hà Giang", url: "https://xekhachhanoihagiang.vn/tuyen-xe/nghe-an-ha-giang" },
];

const RAIL_SOURCE_TARGETS: readonly RailSourceTarget[] = [
  { sourceKey: "transit:rail-vinh", provinceId: "nghe-an", label: "Bảng giờ tàu Ga Vinh – Ga Hà Nội", stationName: "Ga Vinh", wikiStationKey: "ga vinh", fallbackRailDistanceKm: 319, url: "https://vetau247.vn/tau-ha-noi-vinh" },
  { sourceKey: "transit:rail-danang", provinceId: "da-nang", label: "Bảng giờ tàu Ga Đà Nẵng – Ga Hà Nội", stationName: "Ga Đà Nẵng", wikiStationKey: "ga da nang", fallbackRailDistanceKm: 791, url: "https://vetau247.vn/tau-ha-noi-da-nang" },
  { sourceKey: "transit:rail-saigon", provinceId: "ho-chi-minh", label: "Bảng giờ tàu Ga Sài Gòn – Ga Hà Nội", stationName: "Ga Sài Gòn", wikiStationKey: "ga sai gon", fallbackRailDistanceKm: 1726, url: "https://vetau247.vn/tau-sai-gon-ha-noi" },
];

export const TRANSIT_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  { sourceKey: WIKI_DISTRICTS_KEY, kind: "TRANSIT", url: WIKIPEDIA_DISTRICTS_URL, label: "Wikipedia: Quận/huyện Việt Nam (6 tỉnh)", adapter: "wikipedia-districts" },
  { sourceKey: WIKI_RAIL_KEY, kind: "TRANSIT", url: WIKIPEDIA_RAIL_STATIONS_URL, label: "Wikipedia: Ga đường sắt Thống Nhất", adapter: "wikipedia-rail" },
  ...COACH_SOURCE_TARGETS.map(t => ({
    sourceKey: t.sourceKey,
    kind: "TRANSIT" as const,
    url: t.url,
    label: t.label,
    adapter: "coach-route-html",
  })),
  ...RAIL_SOURCE_TARGETS.map(t => ({
    sourceKey: t.sourceKey,
    kind: "TRANSIT" as const,
    url: t.url,
    label: t.label,
    adapter: "rail-timetable-html",
  })),
];

export function transitOperatorExclusionKey(provinceId: TargetProvinceId, operatorName: string): string {
  return `coach:${provinceId}:${foldVietnamese(operatorName).replace(/\s+/gu, "-")}`;
}

export function transitRailExclusionKey(provinceId: TargetProvinceId): string {
  return `rail:${provinceId}`;
}

export function countTransitItems(catalog: CrawledTransitCatalog): number {
  const operators = catalog.coachCorridors.reduce((acc, c) => acc + c.operators.length, 0);
  return operators + catalog.railCorridors.length;
}

/** Applies persistent Admin `Crawler exclusion` rules at read time without mutating stored snapshot payloads. */
export function applyTransitExclusions(
  catalog: CrawledTransitCatalog,
  excludedKeys: ReadonlySet<string>,
): CrawledTransitCatalog {
  if (excludedKeys.size === 0) return catalog;
  return {
    ...catalog,
    coachCorridors: catalog.coachCorridors.map(corridor => ({
      ...corridor,
      operators: corridor.operators.filter(
        op => !excludedKeys.has(transitOperatorExclusionKey(corridor.provinceId, op.name)),
      ),
    })),
    railCorridors: catalog.railCorridors.filter(
      corridor => !excludedKeys.has(transitRailExclusionKey(corridor.provinceId)),
    ),
  };
}

export type TransitCrawlRunResult = {
  catalog: CrawledTransitCatalog;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  carriedForwardSources: number;
};

export async function runTransitCrawl(options: {
  fetcher: PoliteFetcher;
  previousCatalog?: CrawledTransitCatalog | null;
  disabledSourceKeys?: ReadonlySet<string>;
  now?: () => Date;
  onProgress?: (completed: number, total: number, detail: string) => void;
}): Promise<TransitCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const prev = options.previousCatalog ?? CRAWLED_TRANSIT_CATALOG;
  const disabled = options.disabledSourceKeys ?? new Set<string>();

  const totalSources = TRANSIT_SOURCE_DEFINITIONS.length;
  let completedSources = 0;
  let carriedForwardSources = 0;

  const sourceAudit: CrawlerSourceAuditRow[] = [];
  const legacyAuditEntries: CrawlAuditEntry[] = [];

  const tick = (detail: string) => {
    completedSources += 1;
    options.onProgress?.(completedSources, totalSources, detail);
  };

  // Run all 18 sources in parallel across distinct domains while keeping same-domain requests sequential.
  type SourceTaskResult =
    | { kind: "wiki-districts"; provinces: CrawledProvinceDistricts[] | null }
    | { kind: "wiki-rail"; stations: CrawledRailStation[] | null }
    | { kind: "coach"; target: CoachSourceTarget; extract: CoachPageExtract | null; carriedOperators: CrawledCoachOperator[]; carriedCorridor: CrawledCoachCorridor | null }
    | { kind: "rail"; target: RailSourceTarget; corridor: CrawledRailCorridor | null };

  const taskResults = await runParallelByDomain<CrawlerSourceDefinition, SourceTaskResult>(
    TRANSIT_SOURCE_DEFINITIONS,
    def => def.url,
    async def => {
      if (disabled.has(def.sourceKey)) {
        const fetchedAt = now().toISOString();
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "TRANSIT",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: "DISABLED",
          httpStatus: null,
          fetchedAt,
          contentHash: null,
          extractedCount: 0,
          carriedForward: false,
          detail: "Nguồn đang tắt theo cấu hình Quản trị viên.",
        });
        tick(`Bỏ qua nguồn đang tắt: ${def.label}`);
        if (def.sourceKey === WIKI_DISTRICTS_KEY) return { kind: "wiki-districts", provinces: null };
        if (def.sourceKey === WIKI_RAIL_KEY) return { kind: "wiki-rail", stations: null };
        const coachTarget = COACH_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey);
        if (coachTarget) return { kind: "coach", target: coachTarget, extract: null, carriedOperators: [], carriedCorridor: null };
        const railTarget = RAIL_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey)!;
        return { kind: "rail", target: railTarget, corridor: null };
      }

      const outcome = await options.fetcher.fetchHtml(def.url);
      if (outcome.status === "OK") {
        legacyAuditEntries.push({
          url: def.url,
          adapter: def.adapter,
          status: "OK",
          httpStatus: outcome.httpStatus,
          fetchedAt: outcome.fetchedAt,
          contentHash: outcome.contentHash,
          detail: `HTTP ${outcome.httpStatus} (${outcome.html.length}B)`,
        });

        if (def.sourceKey === WIKI_DISTRICTS_KEY) {
          const provinces = parseWikipediaDistrictsHtml({
            html: outcome.html,
            url: def.url,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
          });
          const count = provinces.reduce((a, p) => a + p.districts.length, 0);
          sourceAudit.push({
            sourceKey: def.sourceKey,
            kind: "TRANSIT",
            url: def.url,
            label: def.label,
            adapter: def.adapter,
            status: "OK",
            httpStatus: outcome.httpStatus,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
            extractedCount: count,
            carriedForward: false,
            detail: `Trích xuất ${count} quận/huyện cho ${provinces.length} tỉnh.`,
          });
          tick(`${def.label}: ${count} quận/huyện`);
          return { kind: "wiki-districts", provinces };
        }

        if (def.sourceKey === WIKI_RAIL_KEY) {
          const stations = parseWikipediaRailStationsHtml({ html: outcome.html, url: def.url });
          sourceAudit.push({
            sourceKey: def.sourceKey,
            kind: "TRANSIT",
            url: def.url,
            label: def.label,
            adapter: def.adapter,
            status: "OK",
            httpStatus: outcome.httpStatus,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
            extractedCount: stations.length,
            carriedForward: false,
            detail: `Trích xuất ${stations.length} nhà ga tuyến Thống Nhất.`,
          });
          tick(`${def.label}: ${stations.length} ga`);
          return { kind: "wiki-rail", stations };
        }

        const coachTarget = COACH_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey);
        if (coachTarget) {
          const extract = parseCoachRouteHtml({
            html: outcome.html,
            url: def.url,
            provinceId: coachTarget.provinceId,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
            operatorNameHint: coachTarget.operatorNameHint,
          });
          sourceAudit.push({
            sourceKey: def.sourceKey,
            kind: "TRANSIT",
            url: def.url,
            label: def.label,
            adapter: def.adapter,
            status: "OK",
            httpStatus: outcome.httpStatus,
            fetchedAt: outcome.fetchedAt,
            contentHash: outcome.contentHash,
            extractedCount: extract.operators.length,
            carriedForward: false,
            detail: `Trích xuất ${extract.operators.length} nhà xe${extract.minVnd ? ` (từ ${extract.minVnd.toLocaleString("vi-VN")}đ)` : ""}.`,
          });
          tick(`${def.label}: ${extract.operators.length} nhà xe`);
          return { kind: "coach", target: coachTarget, extract, carriedOperators: [], carriedCorridor: null };
        }

        const railTarget = RAIL_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey)!;
        const corridor = parseRailTimetableHtml({
          html: outcome.html,
          url: def.url,
          provinceId: railTarget.provinceId,
          stationName: railTarget.stationName,
          fallbackRailDistanceKm: railTarget.fallbackRailDistanceKm,
          fetchedAt: outcome.fetchedAt,
          contentHash: outcome.contentHash,
        });
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "TRANSIT",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: "OK",
          httpStatus: outcome.httpStatus,
          fetchedAt: outcome.fetchedAt,
          contentHash: outcome.contentHash,
          extractedCount: corridor ? corridor.trains.length || corridor.trainCodes.length : 0,
          carriedForward: false,
          detail: corridor
            ? `Trích xuất ${corridor.trainCodes.length} mác tàu (${corridor.minVnd.toLocaleString("vi-VN")}–${corridor.maxVnd.toLocaleString("vi-VN")}đ).`
            : "Không tìm thấy bảng giá tàu hợp lệ.",
        });
        tick(`${def.label}: ${corridor ? `${corridor.trainCodes.length} mác tàu` : "không có dữ liệu"}`);
        return { kind: "rail", target: railTarget, corridor };
      }

      // Source failed or BLOCKED_BY_POLICY -> apply Source carry-forward from previous active snapshot!
      const statusLabel = outcome.status === "BLOCKED_BY_POLICY" ? "BLOCKED_BY_POLICY" : "ERROR";
      const detailText = "detail" in outcome ? outcome.detail : "NOT_MODIFIED";
      legacyAuditEntries.push({
        url: def.url,
        adapter: def.adapter,
        status: statusLabel,
        httpStatus: outcome.httpStatus,
        fetchedAt: outcome.fetchedAt,
        contentHash: null,
        detail: detailText,
      });

      if (def.sourceKey === WIKI_DISTRICTS_KEY && prev.provinces.length > 0) {
        carriedForwardSources += 1;
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "TRANSIT",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: "CARRIED_FORWARD",
          httpStatus: outcome.httpStatus,
          fetchedAt: outcome.fetchedAt,
          contentHash: null,
          extractedCount: prev.provinces.reduce((a, p) => a + p.districts.length, 0),
          carriedForward: true,
          detail: `Giữ lại từ bản trước do ${detailText}`,
        });
        tick(`${def.label}: giữ lại từ bản trước (${statusLabel})`);
        return { kind: "wiki-districts", provinces: prev.provinces };
      }

      if (def.sourceKey === WIKI_RAIL_KEY && prev.railStations.length > 0) {
        carriedForwardSources += 1;
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "TRANSIT",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: "CARRIED_FORWARD",
          httpStatus: outcome.httpStatus,
          fetchedAt: outcome.fetchedAt,
          contentHash: null,
          extractedCount: prev.railStations.length,
          carriedForward: true,
          detail: `Giữ lại từ bản trước do ${detailText}`,
        });
        tick(`${def.label}: giữ lại từ bản trước (${statusLabel})`);
        return { kind: "wiki-rail", stations: prev.railStations };
      }

      const coachTarget = COACH_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey);
      if (coachTarget) {
        const prevCorridor = prev.coachCorridors.find(c => c.provinceId === coachTarget.provinceId) ?? null;
        const carriedOps = prevCorridor?.operators.filter(op => op.sourceUrl === coachTarget.url) ?? [];
        const hasCarry = carriedOps.length > 0 || (prevCorridor != null && prevCorridor.sources.some(s => s.url === coachTarget.url));
        if (hasCarry) carriedForwardSources += 1;
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "TRANSIT",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: hasCarry ? "CARRIED_FORWARD" : statusLabel,
          httpStatus: outcome.httpStatus,
          fetchedAt: outcome.fetchedAt,
          contentHash: null,
          extractedCount: carriedOps.length,
          carriedForward: hasCarry,
          detail: hasCarry ? `Giữ lại ${carriedOps.length} nhà xe từ bản trước (${detailText})` : detailText,
        });
        tick(`${def.label}: ${hasCarry ? `giữ lại ${carriedOps.length} nhà xe` : statusLabel}`);
        return {
          kind: "coach",
          target: coachTarget,
          extract: null,
          carriedOperators: carriedOps,
          carriedCorridor: hasCarry ? prevCorridor : null,
        };
      }

      const railTarget = RAIL_SOURCE_TARGETS.find(t => t.sourceKey === def.sourceKey)!;
      const prevRail = prev.railCorridors.find(c => c.provinceId === railTarget.provinceId) ?? null;
      if (prevRail) carriedForwardSources += 1;
      sourceAudit.push({
        sourceKey: def.sourceKey,
        kind: "TRANSIT",
        url: def.url,
        label: def.label,
        adapter: def.adapter,
        status: prevRail ? "CARRIED_FORWARD" : statusLabel,
        httpStatus: outcome.httpStatus,
        fetchedAt: outcome.fetchedAt,
        contentHash: null,
        extractedCount: prevRail ? prevRail.trainCodes.length : 0,
        carriedForward: Boolean(prevRail),
        detail: prevRail ? `Giữ lại chặng ${prevRail.stationName} từ bản trước (${detailText})` : detailText,
      });
      tick(`${def.label}: ${prevRail ? "giữ lại từ bản trước" : statusLabel}`);
      return { kind: "rail", target: railTarget, corridor: prevRail };
    },
  );

  // Assemble reconciled catalog
  const provinces =
    taskResults.find((r): r is Extract<SourceTaskResult, { kind: "wiki-districts" }> => r.kind === "wiki-districts")?.provinces
    ?? prev.provinces;
  const railStations =
    taskResults.find((r): r is Extract<SourceTaskResult, { kind: "wiki-rail" }> => r.kind === "wiki-rail")?.stations
    ?? prev.railStations;

  const stationByFoldedName = new Map(railStations.map(st => [foldVietnamese(st.name), st]));

  // Group coach extracts and carried-forward operators by province
  const coachResults = taskResults.filter(
    (r): r is Extract<SourceTaskResult, { kind: "coach" }> => r.kind === "coach",
  );
  const coachCorridors: CrawledCoachCorridor[] = [];
  for (const provinceId of ["ha-noi", "hai-phong", "thai-binh", "nghe-an"] as const) {
    const forProv = coachResults.filter(r => r.target.provinceId === provinceId);
    const freshExtracts = forProv
      .map(r => r.extract)
      .filter((e): e is CoachPageExtract => e !== null);
    const carriedOps = forProv.flatMap(r => r.carriedOperators);
    const carriedCorridor = forProv.find(r => r.carriedCorridor)?.carriedCorridor ?? null;

    if (freshExtracts.length > 0) {
      const reconciled = reconcileCoachCorridor(provinceId, freshExtracts, generatedAt);
      if (reconciled) {
        // Merge any carried-forward operators from temporarily failed enabled sources without duplicating names.
        const existingNames = new Set(reconciled.operators.map(op => foldVietnamese(op.name)));
        const mergedOps = [...reconciled.operators];
        for (const op of carriedOps) {
          const key = foldVietnamese(op.name);
          if (!existingNames.has(key) && mergedOps.length < 16) {
            existingNames.add(key);
            mergedOps.push(op);
          }
        }
        coachCorridors.push({ ...reconciled, operators: mergedOps });
        continue;
      }
    }
    if (carriedCorridor) {
      coachCorridors.push(carriedCorridor);
    }
  }

  // Enrich rail corridors with fresh Wikipedia mileage where available
  const railCorridors: CrawledRailCorridor[] = [];
  for (const r of taskResults) {
    if (r.kind !== "rail" || !r.corridor) continue;
    const wikiStation = stationByFoldedName.get(r.target.wikiStationKey);
    const railDistanceKm = wikiStation ? Math.round(wikiStation.kmFromHaNoi) : r.corridor.railDistanceKm;
    railCorridors.push({
      ...r.corridor,
      railDistanceKm,
    });
  }

  const catalog = buildValidatedCatalog({
    generatedAt,
    crawlerUserAgent: DEFAULT_CRAWLER_USER_AGENT,
    provinces,
    coachCorridors,
    railStations,
    railCorridors,
    auditEntries: legacyAuditEntries.length > 0 ? legacyAuditEntries : prev.crawlAudit.entries,
  });

  return {
    catalog,
    itemCount: countTransitItems(catalog),
    sourceAudit,
    carriedForwardSources,
  };
}
