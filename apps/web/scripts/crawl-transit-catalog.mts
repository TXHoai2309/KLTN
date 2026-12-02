import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CrawlAuditEntry,
  CrawledRailCorridor,
  TargetProvinceId,
} from "../src/modules/transit-catalog/transit-catalog-contract";
import { parseCoachRouteHtml, type CoachPageExtract } from "../src/modules/transit-crawler/adapters/coach-route-html.adapter";
import { parseRailTimetableHtml } from "../src/modules/transit-crawler/adapters/rail-timetable-html.adapter";
import {
  parseWikipediaDistrictsHtml,
  WIKIPEDIA_DISTRICTS_URL,
} from "../src/modules/transit-crawler/adapters/wikipedia-districts.adapter";
import {
  parseWikipediaRailStationsHtml,
  WIKIPEDIA_RAIL_STATIONS_URL,
} from "../src/modules/transit-crawler/adapters/wikipedia-rail.adapter";
import {
  DEFAULT_CRAWLER_USER_AGENT,
  PoliteFetcher,
  sha256Hex,
} from "../src/modules/transit-crawler/polite-fetcher";
import {
  buildValidatedCatalog,
  formatTransitCatalogJson,
  formatTransitCatalogModuleTs,
  formatTransitReviewMarkdown,
  reconcileCoachCorridor,
} from "../src/modules/transit-crawler/reconcile";
import { foldVietnamese } from "../src/modules/transit-crawler/vi-transit-parser";

/**
 * Standalone Zero-API Polite Transit Crawler CLI.
 *
 * Usage:
 *   npx tsx scripts/crawl-transit-catalog.mts            # Polite live crawl with disk cache + Conditional GET
 *   npx tsx scripts/crawl-transit-catalog.mts --offline  # Re-parse cached HTML only (0 network calls)
 *   npx tsx scripts/crawl-transit-catalog.mts --dry-run  # Validate without writing catalog/report files
 *
 * Zero paid/third-party APIs: no OpenAI, no SerpApi, no Google APIs.
 * Respects `robots.txt`, rate-limits per domain, and stops politely on 403/WAF/CAPTCHA.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");
const CACHE_DIR = path.join(REPO_ROOT, ".cache", "transit-crawl-cache");
const OUTPUT_TS_PATH = path.join(
  WEB_ROOT,
  "src",
  "modules",
  "transit-catalog",
  "crawled-transit-catalog.generated.ts",
);
const OUTPUT_JSON_PATH = path.join(
  WEB_ROOT,
  "src",
  "modules",
  "transit-catalog",
  "crawled-transit-catalog.generated.json",
);
const OUTPUT_REPORT_PATH = path.join(REPO_ROOT, "docs", "analysis", "transit-crawl-review.md");

const OFFLINE_MODE = process.argv.includes("--offline");
const DRY_RUN = process.argv.includes("--dry-run");

type CachedPage = {
  url: string;
  fetchedAt: string;
  contentHash: string;
  etag: string | null;
  lastModified: string | null;
  httpStatus: number;
  html: string;
};

type CoachSourceTarget = {
  provinceId: TargetProvinceId;
  url: string;
  operatorNameHint?: string;
};

type RailSourceTarget = {
  provinceId: TargetProvinceId;
  stationName: string;
  wikiStationKey: string;
  fallbackRailDistanceKm: number;
  url: string;
};

const COACH_SOURCE_TARGETS: readonly CoachSourceTarget[] = [
  {
    provinceId: "ha-noi",
    url: "https://xekhachhanoihagiang.vn/tuyen-xe/ha-noi-ha-giang",
  },
  {
    provinceId: "ha-noi",
    url: "https://xebangphan.vn/ve-xe-ha-noi-ha-giang",
    operatorNameHint: "Nhà xe Bằng Phấn",
  },
  {
    provinceId: "ha-noi",
    url: "https://xequangnghihagiang.vn/xe-ha-noi-ha-giang",
    operatorNameHint: "Nhà xe Quang Nghị",
  },
  {
    provinceId: "ha-noi",
    url: "https://xemanhquan.vn/",
    operatorNameHint: "Nhà xe Mạnh Quân",
  },
  {
    provinceId: "ha-noi",
    url: "https://xedihagiang.vn/xe-limousine-ha-noi-ha-giang-ngoc-cuong/",
    operatorNameHint: "Nhà xe Ngọc Cường",
  },
  {
    provinceId: "ha-noi",
    url: "https://vexehagiang.vn/xe-quang-tuyen.html",
    operatorNameHint: "Nhà xe Quang Tuyến",
  },
  {
    provinceId: "ha-noi",
    url: "https://xekhachhanoihagiang.vn/nha-xe/thang-linh",
    operatorNameHint: "Nhà xe Thắng Linh",
  },
  {
    provinceId: "ha-noi",
    url: "https://xekhachhanoihagiang.vn/nha-xe/minh-cuong",
    operatorNameHint: "Nhà xe Minh Cương",
  },
  {
    provinceId: "hai-phong",
    url: "https://ketdoanbus.com/hai-phong-di-ha-giang",
    operatorNameHint: "Nhà xe Kết Đoàn",
  },
  {
    provinceId: "hai-phong",
    url: "https://xebangphan.vn/xe-bang-phan-ha-giang-hai-phong",
    operatorNameHint: "Nhà xe Bằng Phấn",
  },
  {
    provinceId: "hai-phong",
    url: "https://xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang",
  },
  {
    provinceId: "thai-binh",
    url: "https://xekhachhanoihagiang.vn/tuyen-xe/thai-binh-ha-giang",
  },
  {
    provinceId: "nghe-an",
    url: "https://xekhachhanoihagiang.vn/tuyen-xe/nghe-an-ha-giang",
  },
];

const RAIL_SOURCE_TARGETS: readonly RailSourceTarget[] = [
  {
    provinceId: "nghe-an",
    stationName: "Ga Vinh",
    wikiStationKey: "ga vinh",
    fallbackRailDistanceKm: 319,
    url: "https://vetau247.vn/tau-ha-noi-vinh",
  },
  {
    provinceId: "da-nang",
    stationName: "Ga Đà Nẵng",
    wikiStationKey: "ga da nang",
    fallbackRailDistanceKm: 791,
    url: "https://vetau247.vn/tau-ha-noi-da-nang",
  },
  {
    provinceId: "ho-chi-minh",
    stationName: "Ga Sài Gòn",
    wikiStationKey: "ga sai gon",
    fallbackRailDistanceKm: 1726,
    url: "https://vetau247.vn/tau-sai-gon-ha-noi",
  },
];

function cachePathForUrl(url: string): string {
  return path.join(CACHE_DIR, `${sha256Hex(url).slice(0, 24)}.json`);
}

async function readDiskCache(url: string): Promise<CachedPage | null> {
  try {
    const raw = await readFile(cachePathForUrl(url), "utf8");
    const parsed = JSON.parse(raw) as CachedPage;
    if (parsed && typeof parsed.html === "string" && typeof parsed.contentHash === "string") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeDiskCache(page: CachedPage): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cachePathForUrl(page.url), JSON.stringify(page), "utf8");
}

async function fetchWithDiskCache(
  fetcher: PoliteFetcher,
  url: string,
  adapter: string,
  auditEntries: CrawlAuditEntry[],
): Promise<CachedPage | null> {
  const cached = await readDiskCache(url);

  if (OFFLINE_MODE) {
    if (!cached) {
      auditEntries.push({
        url,
        adapter,
        status: "ERROR",
        httpStatus: null,
        fetchedAt: new Date().toISOString(),
        contentHash: null,
        detail: "OFFLINE_CACHE_MISS",
      });
      return null;
    }
    auditEntries.push({
      url,
      adapter,
      status: "NOT_MODIFIED",
      httpStatus: 304,
      fetchedAt: cached.fetchedAt,
      contentHash: cached.contentHash,
      detail: "Loaded from local crawl cache (--offline)",
    });
    return cached;
  }

  const outcome = await fetcher.fetchHtml(url, {
    etag: cached?.etag,
    lastModified: cached?.lastModified,
  });

  if (outcome.status === "OK") {
    const fresh: CachedPage = {
      url,
      fetchedAt: outcome.fetchedAt,
      contentHash: outcome.contentHash,
      etag: outcome.etag,
      lastModified: outcome.lastModified,
      httpStatus: outcome.httpStatus,
      html: outcome.html,
    };
    await writeDiskCache(fresh);
    const changed = cached ? cached.contentHash !== fresh.contentHash : true;
    auditEntries.push({
      url,
      adapter,
      status: "OK",
      httpStatus: outcome.httpStatus,
      fetchedAt: outcome.fetchedAt,
      contentHash: outcome.contentHash,
      detail: changed ? `Fetched ${outcome.html.length}B (new/updated)` : `Fetched ${outcome.html.length}B (unchanged hash)`,
    });
    return fresh;
  }

  if (outcome.status === "NOT_MODIFIED" && cached) {
    auditEntries.push({
      url,
      adapter,
      status: "NOT_MODIFIED",
      httpStatus: 304,
      fetchedAt: outcome.fetchedAt,
      contentHash: cached.contentHash,
      detail: "HTTP 304 Not Modified — reused cached HTML",
    });
    return cached;
  }

  if (outcome.status === "BLOCKED_BY_POLICY") {
    auditEntries.push({
      url,
      adapter,
      status: "BLOCKED_BY_POLICY",
      httpStatus: outcome.httpStatus,
      fetchedAt: outcome.fetchedAt,
      contentHash: null,
      detail: outcome.detail,
    });
    return null;
  }

  auditEntries.push({
    url,
    adapter,
    status: "ERROR",
    httpStatus: outcome.httpStatus,
    fetchedAt: outcome.fetchedAt,
    contentHash: null,
    detail: outcome.detail,
  });
  return cached;
}

async function main(): Promise<void> {
  const generatedAt = new Date().toISOString();
  const fetcher = new PoliteFetcher({
    userAgent: DEFAULT_CRAWLER_USER_AGENT,
    minDelayMs: 1200,
    timeoutMs: 15_000,
  });
  const auditEntries: CrawlAuditEntry[] = [];

  console.log(`[transit-crawler] Starting zero-API polite crawl (${OFFLINE_MODE ? "offline" : "live"})...`);

  // 1. Wikipedia Districts (6 target provinces)
  const districtsPage = await fetchWithDiskCache(
    fetcher,
    WIKIPEDIA_DISTRICTS_URL,
    "wikipedia-districts",
    auditEntries,
  );
  if (!districtsPage) {
    throw new Error("Failed to fetch Wikipedia administrative districts table.");
  }
  const provinces = parseWikipediaDistrictsHtml({
    html: districtsPage.html,
    url: WIKIPEDIA_DISTRICTS_URL,
    fetchedAt: districtsPage.fetchedAt,
    contentHash: districtsPage.contentHash,
  });
  console.log(
    `[transit-crawler] Districts parsed: ${provinces.map(p => `${p.provinceName}(${p.districts.length})`).join(", ")}`,
  );

  // 2. Wikipedia Rail Stations & exact km mileage
  const railWikiPage = await fetchWithDiskCache(
    fetcher,
    WIKIPEDIA_RAIL_STATIONS_URL,
    "wikipedia-rail",
    auditEntries,
  );
  if (!railWikiPage) {
    throw new Error("Failed to fetch Wikipedia Thống Nhất rail stations table.");
  }
  const railStations = parseWikipediaRailStationsHtml({
    html: railWikiPage.html,
    url: WIKIPEDIA_RAIL_STATIONS_URL,
  });
  console.log(`[transit-crawler] Wikipedia Thống Nhất stations parsed: ${railStations.length}`);

  const wikiKmByStation = new Map<string, number>();
  for (const st of railStations) {
    wikiKmByStation.set(foldVietnamese(st.name), Math.round(st.kmFromHaNoi));
  }

  // 3. Coach routes to TP Hà Giang
  const coachExtractsByProvince = new Map<TargetProvinceId, CoachPageExtract[]>();
  for (const target of COACH_SOURCE_TARGETS) {
    const page = await fetchWithDiskCache(fetcher, target.url, "coach-route-html", auditEntries);
    if (!page) continue;
    try {
      const extracted = parseCoachRouteHtml({
        provinceId: target.provinceId,
        html: page.html,
        url: target.url,
        fetchedAt: page.fetchedAt,
        contentHash: page.contentHash,
        operatorNameHint: target.operatorNameHint,
      });
      const list = coachExtractsByProvince.get(target.provinceId) ?? [];
      list.push(extracted);
      coachExtractsByProvince.set(target.provinceId, list);
      console.log(
        `[transit-crawler] Coach ${target.provinceId} (${new URL(target.url).hostname}): `
          + `ops=${extracted.operators.length}, price=${extracted.minVnd ?? "?"}-${extracted.maxVnd ?? "?"}, `
          + `clocks=${extracted.outboundClocks.length}`,
      );
    } catch (error) {
      console.warn(`[transit-crawler] Parse warning for ${target.url}:`, error);
    }
  }

  const coachCorridors = [...coachExtractsByProvince.entries()].map(([provinceId, extracts]) =>
    reconcileCoachCorridor(provinceId, extracts, generatedAt),
  );

  // Propagate verified direct-operator hotlines (e.g. Quang Nghị from xequangnghihagiang.vn, Bằng Phấn from xebangphan.vn)
  // across provinces where the same operator appears on a multi-operator aggregator page.
  const directOperatorHotlines = new Map<string, string>();
  for (const extracts of coachExtractsByProvince.values()) {
    for (const ext of extracts) {
      if (ext.source.url.includes("xekhachhanoihagiang.vn")) continue;
      for (const op of ext.operators) {
        if (!op.hotline) continue;
        const key = foldVietnamese(op.name).replace(/^nha xe\s+/u, "");
        if (!directOperatorHotlines.has(key)) directOperatorHotlines.set(key, op.hotline);
      }
    }
  }
  for (const corridor of coachCorridors) {
    for (const op of corridor.operators) {
      const key = foldVietnamese(op.name).replace(/^nha xe\s+/u, "");
      const directHotline = directOperatorHotlines.get(key);
      if (directHotline) op.hotline = directHotline;
    }
  }

  // 4. Rail corridors to Ga Hà Nội (cross-checked with Wikipedia exact mileage)
  const railCorridors: CrawledRailCorridor[] = [];
  for (const target of RAIL_SOURCE_TARGETS) {
    const page = await fetchWithDiskCache(fetcher, target.url, "rail-timetable-html", auditEntries);
    if (!page) continue;
    const wikiKm = wikiKmByStation.get(target.wikiStationKey) ?? target.fallbackRailDistanceKm;
    const corridor = parseRailTimetableHtml({
      provinceId: target.provinceId,
      stationName: target.stationName,
      fallbackRailDistanceKm: wikiKm,
      html: page.html,
      url: target.url,
      fetchedAt: page.fetchedAt,
      contentHash: page.contentHash,
    });
    // Prefer Wikipedia official mileage when available
    corridor.railDistanceKm = wikiKm;
    railCorridors.push(corridor);
    console.log(
      `[transit-crawler] Rail ${corridor.stationName} <-> Ga Hà Nội: ${corridor.railDistanceKm} km, `
        + `trains=${corridor.trainCodes.join(",")}, fare=${corridor.minVnd}-${corridor.maxVnd}`,
    );
  }

  // 5. Validate full catalog via Zod
  const catalog = buildValidatedCatalog({
    generatedAt,
    crawlerUserAgent: DEFAULT_CRAWLER_USER_AGENT,
    provinces,
    coachCorridors,
    railStations,
    railCorridors,
    auditEntries,
  });

  if (DRY_RUN) {
    console.log("[transit-crawler] --dry-run enabled: Zod validation PASSED; no files written.");
    return;
  }

  await mkdir(path.dirname(OUTPUT_TS_PATH), { recursive: true });
  await mkdir(path.dirname(OUTPUT_REPORT_PATH), { recursive: true });
  await writeFile(OUTPUT_JSON_PATH, formatTransitCatalogJson(catalog), "utf8");
  await writeFile(OUTPUT_TS_PATH, formatTransitCatalogModuleTs(catalog), "utf8");
  await writeFile(OUTPUT_REPORT_PATH, formatTransitReviewMarkdown(catalog), "utf8");

  console.log(`[transit-crawler] Wrote catalog: ${OUTPUT_TS_PATH}`);
  console.log(`[transit-crawler] Wrote review report: ${OUTPUT_REPORT_PATH}`);
  console.log(
    `[transit-crawler] Done! Audit: ${catalog.crawlAudit.okCount}/${catalog.crawlAudit.totalSources} OK, `
      + `${catalog.crawlAudit.blockedCount} blocked, ${catalog.crawlAudit.errorCount} errors.`,
  );
}

main().catch(error => {
  console.error("[transit-crawler] Fatal error:", error);
  process.exitCode = 1;
});
