import { z } from "zod";
import { extractHtmlTables } from "../transit-crawler/html-parser";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { PETROLIMEX_PRICE_URL } from "../tripsage-chat/tripsage-fuel-price";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";
import {
  STATIC_FUEL_CATALOG,
  crawledFuelCatalogSchema,
  fuelItemExclusionKey,
  type CrawledFuelCatalog,
  type CrawledFuelItem,
} from "./fuel-contract";

export const WEBGIA_FUEL_URL = "https://webgia.com/gia-xang-dau/petrolimex/";

export const FUEL_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  {
    sourceKey: "fuel:petrolimex-portal",
    kind: "FUEL",
    url: PETROLIMEX_PRICE_URL,
    label: "Petrolimex — Bảng giá bán lẻ vùng 2 (JSON)",
    adapter: "petrolimex-json",
  },
  {
    sourceKey: "fuel:webgia-backup",
    kind: "FUEL",
    url: WEBGIA_FUEL_URL,
    label: "Webgia — Bảng giá xăng dầu Petrolimex (HTML dự phòng)",
    adapter: "webgia-html",
  },
];

const petrolimexSchema = z.object({
  Objects: z.array(
    z.object({
      Title: z.string().max(120).optional(),
      Zone1Price: z.number().optional(),
      Zone2Price: z.number().optional(),
      LastModified: z.string().max(40).optional(),
    }).passthrough(),
  ).max(60),
});

function isPetrolName(name: string): boolean {
  return /\b(?:E5\s*RON\s*92|RON\s*95)\b/iu.test(name);
}

function parseVndCell(raw: string): number | null {
  const digits = raw.replace(/[^\d]/gu, "");
  if (digits.length < 5 || digits.length > 6) return null;
  const val = Number(digits);
  if (!Number.isInteger(val) || val < 10_000 || val > 60_000) return null;
  return val;
}

export function parsePetrolimexFuelJson(data: unknown, fetchedAt: string): CrawledFuelItem[] {
  const parsed = petrolimexSchema.safeParse(data);
  if (!parsed.success) return [];
  const fallbackDate = fetchedAt.slice(0, 10);
  const items: CrawledFuelItem[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.data.Objects) {
    const fuelName = entry.Title?.trim();
    const zone2 = entry.Zone2Price;
    if (!fuelName || typeof zone2 !== "number" || !Number.isInteger(zone2) || zone2 < 10_000 || zone2 > 60_000) {
      continue;
    }
    const itemKey = fuelItemExclusionKey(fuelName);
    if (seen.has(itemKey)) continue;
    seen.add(itemKey);

    const asOfCandidate = entry.LastModified?.slice(0, 10) ?? "";
    const asOf = /^\d{4}-\d{2}-\d{2}$/u.test(asOfCandidate) ? asOfCandidate : fallbackDate;
    const zone1 =
      typeof entry.Zone1Price === "number"
      && Number.isInteger(entry.Zone1Price)
      && entry.Zone1Price >= 10_000
      && entry.Zone1Price <= 60_000
        ? entry.Zone1Price
        : null;

    items.push({
      itemKey,
      fuelName,
      zone1VndPerLiter: zone1,
      zone2VndPerLiter: zone2,
      asOf,
      sourceLabel: "Petrolimex vùng 2",
      sourceUrl: "https://www.petrolimex.com.vn/",
      isPetrol: isPetrolName(fuelName),
    });
  }
  return items;
}

export function parseWebgiaFuelHtml(html: string, fetchedAt: string): CrawledFuelItem[] {
  const tables = extractHtmlTables(html);
  const asOf = fetchedAt.slice(0, 10);
  const items: CrawledFuelItem[] = [];
  const seen = new Set<string>();

  for (const table of tables) {
    const headerRow = table.headers.length > 0 ? table.headers : (table.rows[0] ?? []);
    const headerJoined = headerRow.join(" ").toLowerCase();
    if (!headerJoined.includes("vùng 2") && !headerJoined.includes("vung 2")) continue;

    const zone1Idx = headerRow.findIndex(h => /v[uù]ng\s*1/iu.test(h));
    const zone2Idx = headerRow.findIndex(h => /v[uù]ng\s*2/iu.test(h));
    if (zone2Idx < 0) continue;

    for (const row of table.rows) {
      const fuelName = row[0]?.trim() ?? "";
      if (!fuelName || /đơn vị|sản phẩm/iu.test(fuelName)) continue;
      const zone2 = parseVndCell(row[zone2Idx] ?? "");
      if (zone2 == null) continue;
      const itemKey = fuelItemExclusionKey(fuelName);
      if (seen.has(itemKey)) continue;
      seen.add(itemKey);

      const zone1 = zone1Idx >= 0 ? parseVndCell(row[zone1Idx] ?? "") : null;
      items.push({
        itemKey,
        fuelName,
        zone1VndPerLiter: zone1,
        zone2VndPerLiter: zone2,
        asOf,
        sourceLabel: "Petrolimex vùng 2 (Webgia)",
        sourceUrl: WEBGIA_FUEL_URL,
        isPetrol: isPetrolName(fuelName),
      });
    }
    if (items.length > 0) break;
  }
  return items;
}

export type FuelCrawlRunResult = {
  catalog: CrawledFuelCatalog;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  carriedForwardSources: number;
};

export async function runFuelCrawl(options: {
  fetcher: PoliteFetcher;
  previousCatalog?: CrawledFuelCatalog | null;
  disabledSourceKeys?: ReadonlySet<string>;
  now?: () => Date;
  onProgress?: (completed: number, total: number, detail: string) => void;
}): Promise<FuelCrawlRunResult> {
  const now = options.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const prev = options.previousCatalog ?? STATIC_FUEL_CATALOG;
  const disabled = options.disabledSourceKeys ?? new Set<string>();
  const sourceAudit: CrawlerSourceAuditRow[] = [];

  let items: CrawledFuelItem[] = [];
  let primarySourceLabel = "Petrolimex vùng 2";
  let carriedForwardSources = 0;

  // 1. Primary: Petrolimex portal JSON
  const primaryDef = FUEL_SOURCE_DEFINITIONS[0]!;
  if (disabled.has(primaryDef.sourceKey)) {
    sourceAudit.push({
      sourceKey: primaryDef.sourceKey,
      kind: "FUEL",
      url: primaryDef.url,
      label: primaryDef.label,
      adapter: primaryDef.adapter,
      status: "DISABLED",
      httpStatus: null,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: 0,
      carriedForward: false,
      detail: "Nguồn đang tắt theo cấu hình Quản trị viên.",
    });
  } else {
    const res = await options.fetcher.fetchJson<unknown>(primaryDef.url, {
      referer: "https://www.petrolimex.com.vn/",
    });
    if (res.status === "OK") {
      const parsed = parsePetrolimexFuelJson(res.data, res.fetchedAt);
      if (parsed.some(i => i.isPetrol)) {
        items = parsed;
        primarySourceLabel = "Petrolimex vùng 2";
      }
      sourceAudit.push({
        sourceKey: primaryDef.sourceKey,
        kind: "FUEL",
        url: primaryDef.url,
        label: primaryDef.label,
        adapter: primaryDef.adapter,
        status: items.length > 0 ? "OK" : "ERROR",
        httpStatus: res.httpStatus,
        fetchedAt: res.fetchedAt,
        contentHash: res.contentHash,
        extractedCount: parsed.length,
        carriedForward: false,
        detail: items.length > 0 ? `Trích xuất ${parsed.length} mặt hàng xăng/dầu vùng 2.` : "Không tìm thấy giá xăng RON 92/95 hợp lệ.",
      });
    } else {
      sourceAudit.push({
        sourceKey: primaryDef.sourceKey,
        kind: "FUEL",
        url: primaryDef.url,
        label: primaryDef.label,
        adapter: primaryDef.adapter,
        status: res.status === "BLOCKED_BY_POLICY" ? "BLOCKED_BY_POLICY" : "ERROR",
        httpStatus: res.httpStatus,
        fetchedAt: res.fetchedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "detail" in res ? res.detail : "FETCH_FAILED",
      });
    }
  }
  options.onProgress?.(1, 2, items.length > 0 ? `Petrolimex: ${items.length} mặt hàng` : "Petrolimex không sẵn sàng → thử nguồn dự phòng");

  // 2. Backup: Webgia HTML (only needed when primary didn't yield petrol items, or still record disabled/skipped cleanly)
  const backupDef = FUEL_SOURCE_DEFINITIONS[1]!;
  if (items.length > 0) {
    sourceAudit.push({
      sourceKey: backupDef.sourceKey,
      kind: "FUEL",
      url: backupDef.url,
      label: backupDef.label,
      adapter: backupDef.adapter,
      status: "NOT_MODIFIED",
      httpStatus: null,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: 0,
      carriedForward: false,
      detail: "Nguồn chính Petrolimex đã thành công; bỏ qua nguồn dự phòng.",
    });
  } else if (disabled.has(backupDef.sourceKey)) {
    sourceAudit.push({
      sourceKey: backupDef.sourceKey,
      kind: "FUEL",
      url: backupDef.url,
      label: backupDef.label,
      adapter: backupDef.adapter,
      status: "DISABLED",
      httpStatus: null,
      fetchedAt: generatedAt,
      contentHash: null,
      extractedCount: 0,
      carriedForward: false,
      detail: "Nguồn dự phòng đang tắt theo cấu hình Quản trị viên.",
    });
  } else {
    const res = await options.fetcher.fetchHtml(backupDef.url);
    if (res.status === "OK") {
      const parsed = parseWebgiaFuelHtml(res.html, res.fetchedAt);
      if (parsed.some(i => i.isPetrol)) {
        items = parsed;
        primarySourceLabel = "Petrolimex vùng 2 (Webgia)";
      }
      sourceAudit.push({
        sourceKey: backupDef.sourceKey,
        kind: "FUEL",
        url: backupDef.url,
        label: backupDef.label,
        adapter: backupDef.adapter,
        status: items.length > 0 ? "OK" : "ERROR",
        httpStatus: res.httpStatus,
        fetchedAt: res.fetchedAt,
        contentHash: res.contentHash,
        extractedCount: parsed.length,
        carriedForward: false,
        detail: items.length > 0 ? `Trích xuất ${parsed.length} mặt hàng từ Webgia.` : "Không tìm thấy bảng giá vùng 2.",
      });
    } else {
      sourceAudit.push({
        sourceKey: backupDef.sourceKey,
        kind: "FUEL",
        url: backupDef.url,
        label: backupDef.label,
        adapter: backupDef.adapter,
        status: res.status === "BLOCKED_BY_POLICY" ? "BLOCKED_BY_POLICY" : "ERROR",
        httpStatus: res.httpStatus,
        fetchedAt: res.fetchedAt,
        contentHash: null,
        extractedCount: 0,
        carriedForward: false,
        detail: "detail" in res ? res.detail : "FETCH_FAILED",
      });
    }
  }
  options.onProgress?.(2, 2, items.length > 0 ? `Hoàn tất giá xăng: ${items.length} mặt hàng` : "Giữ lại giá xăng bản trước");

  // Source carry-forward if at least one enabled source failed and yielded nothing
  const anyEnabled = FUEL_SOURCE_DEFINITIONS.some(d => !disabled.has(d.sourceKey));
  if (items.length === 0 && anyEnabled && prev.items.length > 0) {
    items = prev.items;
    primarySourceLabel = prev.primarySourceLabel;
    carriedForwardSources = 1;
    const last = sourceAudit.at(-1);
    if (last && last.status !== "DISABLED") {
      last.status = "CARRIED_FORWARD";
      last.carriedForward = true;
      last.extractedCount = items.length;
      last.detail = `Giữ lại ${items.length} mặt hàng từ bản trước do nguồn lỗi.`;
    }
  }

  const catalog = crawledFuelCatalogSchema.parse({
    schemaVersion: "1.0",
    generatedAt,
    primarySourceLabel,
    items: items.length > 0 ? items : prev.items,
  });

  return {
    catalog,
    itemCount: catalog.items.length,
    sourceAudit,
    carriedForwardSources,
  };
}
