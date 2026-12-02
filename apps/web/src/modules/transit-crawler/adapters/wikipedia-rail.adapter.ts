import type { CrawledRailStation } from "../../transit-catalog/transit-catalog-contract";
import { extractHtmlTables } from "../html-parser";
import { foldVietnamese } from "../vi-transit-parser";

/**
 * Parses the Vietnam Railways North–South (Thống Nhất) station & exact mileage tables
 * from Vietnamese Wikipedia (CC BY-SA 4.0):
 * `https://vi.wikipedia.org/wiki/Danh_sách_nhà_ga_thuộc_tuyến_đường_sắt_Thống_Nhất`
 */

export const WIKIPEDIA_RAIL_STATIONS_URL =
  "https://vi.wikipedia.org/wiki/Danh_s%C3%A1ch_nh%C3%A0_ga_thu%E1%BB%99c_tuy%E1%BA%BFn_%C4%91%C6%B0%E1%BB%9Dng_s%E1%BA%AFt_Th%E1%BB%91ng_Nh%E1%BA%A5t";

function parseVietnameseDecimalKm(raw: string): number | null {
  const cleaned = raw.replace(/\s+/gu, "").trim();
  const match = /^(\d{1,4})(?:[.,](\d{1,3}))?$/u.exec(cleaned);
  if (!match) return null;
  // In Wikipedia's Km column, "1.726,2" or "1726,2" or "319,05" or "120,35"
  const intPart = match[1]!;
  const fracPart = match[2];
  // If formatted like "1.726" (3 digits after dot, no comma), treat dot as thousands separator
  if (cleaned.includes(".") && !cleaned.includes(",") && fracPart && fracPart.length === 3 && intPart.length === 1) {
    const thousands = Number.parseInt(`${intPart}${fracPart}`, 10);
    return Number.isFinite(thousands) ? thousands : null;
  }
  const num = Number.parseFloat(cleaned.replace(/\./gu, "").replace(",", "."));
  return Number.isFinite(num) && num >= 0 && num <= 2500 ? Math.round(num * 100) / 100 : null;
}

function inferProvinceFromAddress(address: string): string {
  const parts = address
    .split(",")
    .map(p => p.trim())
    .filter(Boolean);
  const last = parts.at(-1) ?? "";
  return last.replace(/^(?:tỉnh|thành phố|tp\.?)\s+/iu, "").trim().slice(0, 80);
}

export function parseWikipediaRailStationsHtml(input: {
  html: string;
  url: string;
}): CrawledRailStation[] {
  const tables = extractHtmlTables(input.html, { stripCitations: true });
  const stations: CrawledRailStation[] = [];
  const seen = new Set<string>();

  for (const table of tables) {
    if (table.headers.length < 3) continue;
    const h0 = foldVietnamese(table.headers[0] ?? "");
    const h1 = foldVietnamese(table.headers[1] ?? "");
    if (h0 !== "ga" || h1 !== "km") continue;

    for (const row of table.rows) {
      const rawName = row[0]?.trim();
      const rawKm = row[1]?.trim();
      const rawAddr = row[2]?.trim() ?? "";
      if (!rawName || !rawKm) continue;
      // Handle "1.726,2" style numbers
      const normalizedKmText = rawKm.replace(/\.(?=\d{3}(?:,|$))/gu, "");
      const km = parseVietnameseDecimalKm(normalizedKmText);
      if (km == null) continue;

      const stationName = rawName.startsWith("Ga ") ? rawName : `Ga ${rawName}`;
      const key = foldVietnamese(stationName);
      if (seen.has(key)) continue;
      seen.add(key);

      stations.push({
        name: stationName,
        kmFromHaNoi: km,
        address: rawAddr.slice(0, 260),
        provinceHint: inferProvinceFromAddress(rawAddr),
        sourceUrl: input.url,
      });
    }
  }

  return stations.sort((a, b) => a.kmFromHaNoi - b.kmFromHaNoi);
}
