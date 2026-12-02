import type { CrawledDistrict, CrawledProvinceDistricts, TargetProvinceId } from "../../transit-catalog/transit-catalog-contract";
import { extractHtmlTables, extractHtmlTitle } from "../html-parser";
import { foldVietnamese } from "../vi-transit-parser";

/**
 * Parses Vietnam's full district-level administrative table from Vietnamese Wikipedia (CC BY-SA 4.0):
 * `https://vi.wikipedia.org/wiki/Danh_sách_đơn_vị_hành_chính_cấp_huyện_của_Việt_Nam`
 * Extracts every district (`quận`, `huyện`, `thị xã`, `thành phố thuộc tỉnh/TP`) for the 6 target provinces.
 */

export const WIKIPEDIA_DISTRICTS_URL =
  "https://vi.wikipedia.org/wiki/Danh_s%C3%A1ch_%C4%91%C6%A1n_v%E1%BB%8B_h%C3%A0nh_ch%C3%ADnh_c%E1%BA%A5p_huy%E1%BB%87n_c%E1%BB%A7a_Vi%E1%BB%87t_Nam";

const PROVINCE_MATCHERS: readonly {
  provinceId: TargetProvinceId;
  provinceName: string;
  wikiNames: readonly string[];
}[] = [
  { provinceId: "ha-noi", provinceName: "Hà Nội", wikiNames: ["ha noi", "thanh pho ha noi"] },
  { provinceId: "hai-phong", provinceName: "Hải Phòng", wikiNames: ["hai phong", "thanh pho hai phong"] },
  { provinceId: "thai-binh", provinceName: "Thái Bình", wikiNames: ["thai binh", "tinh thai binh"] },
  { provinceId: "nghe-an", provinceName: "Nghệ An", wikiNames: ["nghe an", "tinh nghe an"] },
  { provinceId: "da-nang", provinceName: "Đà Nẵng", wikiNames: ["da nang", "thanh pho da nang"] },
  {
    provinceId: "ho-chi-minh",
    provinceName: "TP. Hồ Chí Minh",
    wikiNames: ["thanh pho ho chi minh", "tp ho chi minh", "ho chi minh"],
  },
];

function matchTargetProvince(rawCell: string): { provinceId: TargetProvinceId; provinceName: string } | null {
  const folded = foldVietnamese(rawCell);
  for (const item of PROVINCE_MATCHERS) {
    if (item.wikiNames.includes(folded)) {
      return { provinceId: item.provinceId, provinceName: item.provinceName };
    }
  }
  return null;
}

export function parseWikipediaDistrictsHtml(input: {
  html: string;
  url: string;
  fetchedAt: string;
  contentHash: string;
}): CrawledProvinceDistricts[] {
  const tables = extractHtmlTables(input.html, { stripCitations: true });
  const targetTable = tables.find(table => {
    const joinedHeaders = foldVietnamese(table.headers.join(" "));
    return (
      table.rows.length >= 100
      && joinedHeaders.includes("ten don vi hanh chinh")
      && joinedHeaders.includes("tinh thanh pho")
    );
  });

  if (!targetTable) {
    throw new Error("WIKIPEDIA_DISTRICTS_TABLE_NOT_FOUND");
  }

  const nameCol = targetTable.headers.findIndex(h => foldVietnamese(h).includes("ten don vi"));
  const provCol = targetTable.headers.findIndex(h => foldVietnamese(h).includes("tinh"));
  if (nameCol < 0 || provCol < 0) {
    throw new Error("WIKIPEDIA_DISTRICTS_COLUMNS_NOT_FOUND");
  }

  const byProvince = new Map<TargetProvinceId, { name: string; districts: CrawledDistrict[]; seen: Set<string> }>();
  for (const item of PROVINCE_MATCHERS) {
    byProvince.set(item.provinceId, { name: item.provinceName, districts: [], seen: new Set() });
  }

  for (const row of targetTable.rows) {
    const rawDistrict = row[nameCol]?.trim();
    const rawProvince = row[provCol]?.trim();
    if (!rawDistrict || !rawProvince) continue;
    const matched = matchTargetProvince(rawProvince);
    if (!matched) continue;

    const bucket = byProvince.get(matched.provinceId)!;
    const foldedName = foldVietnamese(rawDistrict);
    if (!foldedName || bucket.seen.has(foldedName)) continue;
    bucket.seen.add(foldedName);
    bucket.districts.push({ name: rawDistrict, foldedName });
  }

  const title = extractHtmlTitle(input.html) ?? "Danh sách đơn vị hành chính cấp huyện của Việt Nam – Wikipedia";
  const results: CrawledProvinceDistricts[] = [];

  for (const item of PROVINCE_MATCHERS) {
    const bucket = byProvince.get(item.provinceId)!;
    bucket.districts.sort((a, b) => a.name.localeCompare(b.name, "vi"));
    const sampleNames = bucket.districts.slice(0, 6).map(d => d.name).join(", ");
    results.push({
      provinceId: item.provinceId,
      provinceName: bucket.name,
      districts: bucket.districts,
      source: {
        url: input.url,
        title,
        fetchedAt: input.fetchedAt,
        contentHash: input.contentHash,
        license: "CC BY-SA 4.0 (Wikipedia tiếng Việt)",
        evidenceQuote: `${bucket.name}: ${bucket.districts.length} đơn vị cấp quận/huyện (${sampleNames}…).`,
      },
    });
  }

  return results;
}
