import { decodeHtmlEntities, stripHtmlToText } from "../transit-crawler/html-parser";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  buildCrawledGoogleMapsUrl,
  extractGoogleMapsFromHtml,
  isJunkCrawledPlaceName,
  stripEditorialTagline,
} from "./crawler-geocoder";
import { extractOpeningHours } from "./dining-parser";
import { resolveClusterAndCoords, type HaGiangClusterId } from "./ha-giang-clusters";
import {
  activityItemExclusionKey,
  type CrawledActivityItem,
  type CrawledActivityKind,
} from "./activities-contract";

const NON_HA_GIANG_RE =
  /\b(?:ha\s+noi|sa\s+pa|sapa|da\s+lat|da\s+nang|sai\s+gon|nha\s+trang|phu\s+quoc|ha\s+long|ninh\s+binh|moc\s+chau|lao\s+cai|cao\s+bang|bac\s+kan|ba\s+be|ban\s+gioc|tuyen\s+quang\s+city|agoda|booking\.com|traveloka)\b/iu;

const NOISE_HEADING_RE =
  /^(?:noi\s+dung|muc\s+luc|thong\s+tin|kinh\s+nghiem|luu\s+y|tong\s+hop|top\s+\d+|cau\s+hoi|ket\s+luan|loi\s+ket|xem\s+them|lien\s+he|gioi\s+thieu|doi\s+net|tim\s+kiem|tin\s+lien\s+quan|bai\s+viet|danh\s+sach|thoi\s+diem|mua\s+nao|cach\s+di|di\s+chuyen|duong\s+di|huong\s+dan|hoat\s+dong|trai\s+nghiem|an\s+gi|o\s+dau|homestay|khach\s+san|nha\s+nghi|chi\s+phi|lich\s+trinh|tour|thue\s+xe|xe\s+khach|ve\s+may\s+bay|dac\s+san|mon\s+ngon|banh\s+|qua\s+mang\s+ve|chuan\s+bi|co\s+the\s+ban|hinh\s+anh|review|chia\s+se|ban\s+do|gia\s+ve|gio\s+mo\s+cua|nhung\s+|cac\s+|dia\s+diem\s+du\s+lich|di\s+(?:ha\s+giang|dong\s+van|meo\s+vac|hoang\s+su\s+phi)|den\s+(?:ha\s+giang|dong\s+van)|le\s+hoi\s+|hoa\s+tam\s+giac\s+mach$|tam\s+giac\s+mach$|lang\s+co$|cho\s+phien\s+ha\s+giang$|khung\s+canh\s+|canh\s+sac\s+|ve\s+dep\s+|vi\s+tri\s+|dac\s+trung\s+|kham\s+pha\s+|thuong\s+thuc\s+|tham\s+ban\s+lang|giam\s+gia|khuyen\s+mai|hcm\s*[-–])/iu;

const PROSE_SPOT_NOISE_RE =
  /(?:\?|co\s+gi|mua\s+nao|can\s+chuan\s+bi|vao\s+nhung\s+mua|noi\s+tieng\s+cua|thuoc\s+thanh\s+pho|van\s+hoa\s+ban\s+dia|nhung\s+diem\s+den|dia\s+diem\s+nen\s+di|cao\s+bao\s+nhieu|dai\s+bao\s+nhieu|o\s+dau$|mua\s+nuoc\s+(?:dang|can)|net\s+van\s+hoa\s+doc\s+dao|\b\d+n\d+d\b|cap\s+nhat\s+hang\s+ngay)/iu;

const LODGING_OR_FOOD_HEADING_RE =
  /\b(?:homestay|home\s*stay|hotel|khach\s+san|resort|nha\s+nghi|hostel|bungalow|lodge|quan\s+an|nha\s+hang|quan\s+com|quan\s+pho|quan\s+bun|cafe|ca\s+phe|coffee|thang\s+co|chao\s+au\s+tau|banh\s+cuon|men\s+men|ruou\s+ngo|lau\s+ga)\b/iu;

const SPOT_KEYWORD_RE =
  /(?:^(?:ban|den)\s+(?!dia\b|ha\s+giang\b|dong\s+van\b)|\b(?:thac|suoi|ho\s+|hang\s+|dong\s+(?!van\b)|deo\s+|doc\s+|dinh\s+|nui\s+|doi\s+|thung\s+lung|hem\s+|song\s+|vach\s+da|bai\s+da|cot\s+moc|cot\s+co|km0|km\s*0|don\s+cao|cong\s+troi|cho\s+phien|cho\s+tinh|cho\s+lui|cho\s+(?:dong\s+van|meo\s+vac|yen\s+minh|quyet\s+tien|du\s+gia|pho\s+cao|sa\s+phin|lung\s+phin|coc\s+pai|hoang\s+su\s+phi|bac\s+me|minh\s+ngoc|trang\s+kim|quan\s+ba|xin\s+man)|lang\s+|thon\s+|pho\s+co|dinh\s+thu|nha\s+cua\s+pao|chua\s+|bao\s+tang|di\s+tich|cang\s+bac\s+me|cau\s+|ben\s+thuyen|canh\s+dong|ruong\s+bac\s+thang|rung\s+thong|vuon\s+hoa|thao\s+nguyen|cua\s+khau|khu\s+du\s+lich\s+sinh\s+thai|cao\s+nguyen\s+da|cay\s+co\s+don)\b)/iu;

/**
 * Canonical destinations already curated in the Explore (`Destination` DB) catalog.
 * Crawled `ACTIVITIES` MUST NOT duplicate Explore destinations so secondary check-in spots
 * and highland markets remain clean, complementary suggestions.
 */
const CANONICAL_EXPLORE_DESTINATION_PATTERNS: readonly RegExp[] = [
  /\bcao\s+nguyen\s+da\s+dong\s+van\b/u,
  /\bcho\s+(?:phien\s+)?dong\s+van\b/u,
  /\bcho\s+(?:phien\s+)?meo\s+vac\b/u,
  /\bcho\s+tinh\s+khau\s+vai\b/u,
  /\bcong\s+troi(?:\s+quan\s+ba)?\b/u,
  /\bcot\s+co\s+lung\s+cu\b/u,
  /\bcang\s+bac\s+me\b/u,
  /\bdinh\s+(?:thu\s+)?(?:ho\s+|nha\s+)?(?:vuong|vua\s+meo)\b/u,
  /\bdoc\s+(?:9\s+khoanh\s+)?bac\s+sum\b/u,
  /\bdoc\s+chin\s+khoanh\b/u,
  /\bdoc\s+tham\s+ma\b/u,
  /\b(?:hang|dong)\s+lung\s+khuy\b/u,
  /\blang\s+pho\s+cao\b/u,
  /\bnam\s+dam\b/u,
  /\bthon\s+tha\b/u,
  /\blung\s+tam\b/u,
  /\bha\s+thanh\b/u,
  /\blo\s+lo\s+chai\b/u,
  /\bnui\s+cam(?:\s+son)?\b/u,
  /\bnui\s+doi(?:\s+co\s+tien|\s+quan\s+ba)?\b/u,
  /\bpho\s+(?:co\s+)?pho\s+bang\b/u,
  /\bpho\s+co\s+dong\s+van\b/u,
  /\bpa\s+vi(?:\s+ha|\s+thuong)?\b/u,
  /\bban\s+phung\b/u,
  /\bruong\s+bac\s+thang\s+hoang\s+su\s+phi\b/u,
  /\brung\s+thong\s+yen\s+minh\b/u,
  /\bsong\s+nho\s+que\b/u,
  /\bhem\s+(?:vuc\s+)?tu\s+san\b/u,
  /\bsung\s+la\b/u,
  /\bnha\s+cua\s+pao\b/u,
  /\bthac\s+du\s+gia\b/u,
  /\bthi\s+tran\s+meo\s+vac\b/u,
  /\bdeo\s+ma\s+pi\s+leng\b/u,
  /\bchieu\s+lau\s+thi\b/u,
  /\btay\s+con\s+linh\b/u,
];

export function isCanonicalExploreDestination(
  name: string,
  extraExploreFoldedNames?: ReadonlySet<string>,
): boolean {
  const folded = foldVietnamese(name);
  if (!folded) return false;
  // Markets like "Chợ phiên Phố Cáo" are distinct from Explore village "Làng Phố Cáo".
  const isMarket = /\bcho\s+(?:phien|lui)\b/u.test(folded);
  for (const re of CANONICAL_EXPLORE_DESTINATION_PATTERNS) {
    if (re.test(folded)) return true;
  }
  if (extraExploreFoldedNames && extraExploreFoldedNames.size > 0) {
    for (const exploreName of extraExploreFoldedNames) {
      if (exploreName.length < 5) continue;
      if (exploreName === folded) return true;
      if (isMarket && !exploreName.includes("cho")) continue;
      if (folded.includes(exploreName) || exploreName.includes(folded)) {
        if (Math.min(folded.length, exploreName.length) >= 8) return true;
      }
    }
  }
  return false;
}

/** Sub-spot GPS anchors for popular secondary spots so Haversine distances stay accurate within 5-8 km. */
const SUB_SPOT_COORDS: readonly { keywords: readonly string[]; clusterId: HaGiangClusterId; lat: number; lng: number }[] = [
  { keywords: ["km0", "km 0", "cot moc so 0", "cot moc km", "quang truong 26/3"], clusterId: "tp-ha-giang", lat: 22.8233, lng: 104.9836 },
  { keywords: ["thac so 6", "chua sung khanh", "chua binh lam", "bao tang ha giang", "den doi co cau ma", "den tho gia long"], clusterId: "tp-ha-giang", lat: 22.826, lng: 104.988 },
  { keywords: ["ho noong", "hang phuong thien", "hang lung vai", "thac thi", "nam an", "ho quang minh", "hang tung ba", "hang bach son", "hang nam pau"], clusterId: "tp-ha-giang", lat: 22.749, lng: 104.962 },
  { keywords: ["thanh thuy", "cua khau thanh thuy"], clusterId: "tp-ha-giang", lat: 22.946, lng: 104.847 },
  { keywords: ["cho quyet tien", "quyet tien", "hang na luong", "cho phien quan ba", "cho quan ba"], clusterId: "quan-ba", lat: 23.027, lng: 104.971 },
  { keywords: ["cau trang kim", "cho trang kim", "trang kim"], clusterId: "quan-ba", lat: 23.0588, lng: 105.0432 },
  { keywords: ["cho yen minh", "cho phien yen minh"], clusterId: "yen-minh", lat: 23.116, lng: 105.138 },
  { keywords: ["du gia", "thac tham luong", "tham luong", "suoi du gia", "cho du gia", "cho phien du gia"], clusterId: "du-gia", lat: 22.928, lng: 105.21 },
  { keywords: ["cho pho cao", "cho phien pho cao", "pho cao"], clusterId: "sung-la-pho-bang", lat: 23.2008, lng: 105.1759 },
  { keywords: ["cho sa phin", "cho lui sa phin", "lao xa", "lang lao xa"], clusterId: "sung-la-pho-bang", lat: 23.231, lng: 105.219 },
  { keywords: ["don cao", "bai da mat trang"], clusterId: "dong-van", lat: 23.279, lng: 105.362 },
  { keywords: ["cho lung phin", "cho lui lung phin", "lung phin"], clusterId: "dong-van", lat: 23.218, lng: 105.318 },
  { keywords: ["vach da trang", "ben thuyen nho que", "ta lang", "xom san", "cay co don", "sam pun", "cua khau sam pun", "sang pa a"], clusterId: "meo-vac", lat: 23.235, lng: 105.412 },
  { keywords: ["cot moc 428", "then pa", "lang then pa", "ho mat rong", "cuc bac"], clusterId: "lung-cu", lat: 23.368, lng: 105.331 },
  { keywords: ["ban luoc", "san sa ho", "nam ty", "thong nguyen", "ban nhung", "nam hong", "den vinh quang", "cho phien hoang su phi", "cho hoang su phi", "cho vinh quang"], clusterId: "hoang-su-phi", lat: 22.7436, lng: 104.6775 },
  { keywords: ["suoi khoang quang nguyen", "quang nguyen"], clusterId: "hoang-su-phi", lat: 22.627, lng: 104.602 },
  { keywords: ["cho coc pai", "coc pai", "bai da co nam dan", "nam dan", "thac tien", "deo gio", "thao nguyen suoi thau", "suoi thau", "xin man", "cho phien xin man", "cua khau xin man"], clusterId: "hoang-su-phi", lat: 22.685, lng: 104.542 },
  { keywords: ["dong en", "song gam", "long ho bac me", "cho bac me", "cho minh ngoc"], clusterId: "bac-me", lat: 22.742, lng: 105.325 },
];

export function inferActivityKind(name: string, contextText = ""): CrawledActivityKind {
  const f = foldVietnamese(`${name} ${contextText.slice(0, 120)}`);
  const fn = foldVietnamese(name);
  if (/\b(?:cho\s+phien|cho\s+tinh|cho\s+lui|cho\s+vung\s+cao|cho\s+)/u.test(fn)) return "MARKET";
  if (/\b(?:lang|ban|thon)\b/u.test(fn)) return "VILLAGE";
  if (/\b(?:thac|suoi|ho\s+|hang\s+|dong\s+|rung\s+|song\s+|hem\s+|thao\s+nguyen|ruong\s+bac\s+thang|bai\s+da)\b/u.test(fn)) {
    return "NATURE";
  }
  if (/\b(?:dinh\s+thu|chua|den|bao\s+tang|di\s+tich|pho\s+co|nha\s+cua\s+pao|cang\s+bac\s+me|don\s+cao)\b/u.test(fn)) {
    return "CULTURE";
  }
  if (/\b(?:deo|doc|dinh|nui|cong\s+troi|cot\s+moc|km0|km\s*0|vach\s+da|doi\s+hoa|tam\s+giac\s+mach|thung\s+lung|cau|ben\s+thuyen|cay\s+co\s+don|cua\s+khau)\b/u.test(f)) {
    return "VIEWPOINT";
  }
  return "VIEWPOINT";
}

function extractAddress(sectionText: string): string | null {
  const match = /(?:Địa\s*chỉ|Vị\s*trí)\s*[:：\-–]\s*([^\n•|]{6,180}?)(?=(?:\s*(?:Giờ\s*mở\s*cửa|Thời\s*gian|Giá\s*vé|Mức\s*giá|Cách\s*đi|>>>|>>)|\n|$))/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const addr = match[1].replace(/\s+/gu, " ").trim().replace(/[.,;:\-–]+$/u, "");
  return addr.length >= 6 ? addr.slice(0, 240) : null;
}

/**
 * Extracts explicit highland market schedule from article prose (e.g. "Chủ Nhật hàng tuần (sáng)",
 * "Thứ Sáu hàng tuần (sáng)", or lunar "Chợ lùi theo ngày Âm lịch"). Never fabricates schedules.
 */
export function extractMarketSchedule(name: string, sectionText: string): string | null {
  const hay = sectionText.slice(0, 320);
  const folded = foldVietnamese(hay);
  const parts: string[] = [];

  if (/\bcho\s+lui\b/u.test(foldVietnamese(name)) || /\bcho\s+lui\b/u.test(folded) || /\bngay\s+(?:ty|hoi|dan|than|tuat|thin|mao|dau|suu|mui|ngo)\b/u.test(folded)) {
    const pairMatch = /ng[àa]y\s+((?:T[ýị]|Hợi|Dần|Thân|Thìn|Tuất|Mão|Dậu|Sửu|Mùi|Ngọ)(?:\s*(?:và|,|–|-|\/)\s*(?:T[ýị]|Hợi|Dần|Thân|Thìn|Tuất|Mão|Dậu|Sửu|Mùi|Ngọ)){1,3})/iu.exec(hay);
    if (pairMatch?.[1]) {
      parts.push(`Chợ lùi ngày ${pairMatch[1].replace(/\s+/gu, " ").trim()} Âm lịch`);
    } else {
      parts.push("Chợ lùi theo ngày Âm lịch (6 ngày/phiên)");
    }
  } else {
    const weekdayLabels: string[] = [];
    if (/\b(?:chu\s+nhat|cn)\b/u.test(folded)) weekdayLabels.push("Chủ Nhật");
    if (/\b(?:thu\s+7|thu\s+bay)\b/u.test(folded)) weekdayLabels.push("Thứ Bảy");
    if (/\b(?:thu\s+6|thu\s+sau)\b/u.test(folded)) weekdayLabels.push("Thứ Sáu");
    if (/\b(?:thu\s+5|thu\s+nam)\b/u.test(folded)) weekdayLabels.push("Thứ Năm");
    if (/\b(?:thu\s+4|thu\s+tu)\b/u.test(folded)) weekdayLabels.push("Thứ Tư");
    if (/\b(?:thu\s+3|thu\s+ba)\b/u.test(folded)) weekdayLabels.push("Thứ Ba");
    if (/\b(?:thu\s+2|thu\s+hai)\b/u.test(folded)) weekdayLabels.push("Thứ Hai");
    if (weekdayLabels.length > 0 && weekdayLabels.length <= 2) {
      const morning = /\bsang\b/u.test(folded) ? " (buổi sáng)" : "";
      parts.push(`Họp ${weekdayLabels.join(", ")} hàng tuần${morning}`);
    }
  }

  return parts.length > 0 ? parts.join(" · ").slice(0, 120) : null;
}

/** Extracts explicit entry/service ticket price note when stated in the source section. */
export function extractActivityTicketPrice(sectionText: string): string | null {
  const match = /(?:Giá\s*vé|Vé\s*(?:vào\s*cửa|tham\s*quan|thuyền|đi\s*thuyền)|Phí\s*tham\s*quan)\s*[:：\-–]?\s*([^\n•|]{3,100})/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const raw = match[1].replace(/\s+/gu, " ").trim();
  if (/miễn\s*phí|không\s*thu\s*vé|free/iu.test(raw)) return "Miễn phí";
  const priceMatch = /\b([1-9]\d{0,2}(?:[.,]\d{3})(?:\s*(?:-|–|đến)\s*[1-9]\d{0,2}(?:[.,]\d{3}))?\s*(?:đ|₫|vnđ|vnd|đồng)(?:\s*\/\s*(?:người|khách|lượt|vé))?|[1-9]\d{1,2}k(?:\s*\/\s*(?:người|khách|lượt))?)/iu.exec(raw);
  if (priceMatch?.[1]) return priceMatch[1].replace(/\s+/gu, " ").trim().slice(0, 120);
  return null;
}

function canonicalizeSpotName(decoded: string): string {
  let out = decoded
    .replace(/^(?:Đi|Trekking|Khám\s+phá|Ghé\s+thăm)\s+/iu, "")
    .replace(/\s+(?:ở|tại)\s+(?:Du\s+Già\s+)?Hà\s+Giang$/iu, "")
    .replace(/(?<!\bTP\.?)\s+Hà\s+Giang$/iu, "")
    .trim();
  const folded = foldVietnamese(out);
  if (/^cot\s+moc\s+km\s*(?:so\s*)?0$/u.test(folded)) return "Cột mốc Km0";
  if (/^cua\s+khau\s+(?:quoc\s+te\s+)?thanh\s+thuy$/u.test(folded)) return "Cửa khẩu quốc tế Thanh Thủy";
  return out.charAt(0).toLocaleUpperCase("vi") + out.slice(1);
}

function cleanSpotName(rawTitle: string): string | null {
  const decoded = stripEditorialTagline(
    decodeHtmlEntities(stripHtmlToText(rawTitle))
      .replace(/^\d+\s*[.)\-–:]\s*/u, "")
      .replace(/\s*[-–—|:]\s*(?:địa\s*điểm|top\s+\d+|check[\s-]*in|điểm\s+du\s+lịch|vẻ\s+đẹp|khám\s+phá|trải\s+nghiệm|hướng\s+dẫn|nét\s+văn\s+hóa).*$/iu, "")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  if (decoded.length < 4 || decoded.length > 85) return null;
  if (decoded.includes("?")) return null;
  if (decoded.split(" ").length > 11) return null;
  if (isJunkCrawledPlaceName(decoded)) return null;
  const folded = foldVietnamese(decoded);
  if (
    NOISE_HEADING_RE.test(folded)
    || PROSE_SPOT_NOISE_RE.test(folded)
    || LODGING_OR_FOOD_HEADING_RE.test(folded)
    || NON_HA_GIANG_RE.test(folded)
  ) {
    return null;
  }
  const canonical = canonicalizeSpotName(decoded);
  if (canonical.length < 4) return null;
  const canonicalFolded = foldVietnamese(canonical);
  if (NOISE_HEADING_RE.test(canonicalFolded) || !SPOT_KEYWORD_RE.test(canonicalFolded)) return null;
  return canonical;
}

/**
 * Parses Vietnamese Hà Giang sightseeing / market / check-in guide HTML into normalized
 * `CrawledActivityItem` records anchored across the 10 Hà Giang clusters.
 * Deduplicates against Explore (`Destination` DB) destinations so only complementary
 * secondary spots & highland markets are retained.
 */
export function parseActivitiesListicleHtml(input: {
  html: string;
  sourceKey: string;
  sourceUrl: string;
  defaultClusterId: HaGiangClusterId;
  fetchedAt: string;
  excludeExploreNames?: ReadonlySet<string>;
}): CrawledActivityItem[] {
  const body = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");

  const headingMatches = [...body.matchAll(/<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/giu)];
  const items: CrawledActivityItem[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i]!;
    const rawTitle = decodeHtmlEntities(stripHtmlToText(match[2] ?? "")).trim();
    const name = cleanSpotName(rawTitle);
    if (!name) continue;
    if (isCanonicalExploreDestination(name, input.excludeExploreNames)) continue;

    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx = headingMatches[i + 1]?.index ?? Math.min(body.length, startIdx + 4000);
    const sectionHtml = body.slice(startIdx, Math.min(endIdx, startIdx + 4500));
    const sectionText = decodeHtmlEntities(stripHtmlToText(sectionHtml));

    const address = extractAddress(sectionText);
    const primaryHay = `${name} ${address ?? ""}`;
    const foldedPrimary = foldVietnamese(primaryHay);
    const foldedFull = foldVietnamese(`${primaryHay} ${sectionText.slice(0, 260)}`);

    // Match fine-grained sub-spot coordinates on title+address FIRST so body mentions ("tỉnh cực Bắc") never hijack unrelated spots.
    const subSpot =
      SUB_SPOT_COORDS.find(s => s.keywords.some(kw => foldedPrimary.includes(kw)))
      ?? SUB_SPOT_COORDS.find(s => s.keywords.some(kw => foldedFull.includes(kw)));
    const geo = subSpot
      ? resolveClusterAndCoords(primaryHay, subSpot.clusterId, { latitude: subSpot.lat, longitude: subSpot.lng })
      : resolveClusterAndCoords(primaryHay, input.defaultClusterId);

    const kind = inferActivityKind(name, sectionText);
    const itemKey = activityItemExclusionKey(geo.clusterId, name);
    if (seenKeys.has(itemKey)) continue;
    seenKeys.add(itemKey);

    const marketSchedule = kind === "MARKET" ? extractMarketSchedule(name, sectionText) : null;
    const openingHours = extractOpeningHours(sectionText) ?? (marketSchedule && /buổi sáng/iu.test(marketSchedule) ? "05:00 – 12:00 (ngày họp chợ)" : null);
    const ticketPrice = extractActivityTicketPrice(sectionText);

    const firstSentence = sectionText
      .split(/[.!?\n]/u)
      .map(s => s.trim())
      .find(s => s.length >= 25 && s.length <= 200 && !/^địa\s*chỉ|^vị\s*trí/iu.test(s));

    const htmlMaps = extractGoogleMapsFromHtml(sectionHtml, geo.clusterId);
    const hasHtmlCoords = htmlMaps.latitude !== null && htmlMaps.longitude !== null;

    items.push({
      itemKey,
      name,
      kind,
      clusterId: geo.clusterId,
      clusterName: geo.clusterName,
      address,
      openingHours,
      marketSchedule,
      ticketPrice,
      highlight: firstSentence ? firstSentence.slice(0, 195) : null,
      latitude: hasHtmlCoords ? htmlMaps.latitude! : geo.latitude,
      longitude: hasHtmlCoords ? htmlMaps.longitude! : geo.longitude,
      googleMapsUrl: buildCrawledGoogleMapsUrl({
        name,
        address,
        clusterName: geo.clusterName,
        extractedUrl: htmlMaps.url,
      }),
      coordinateSource: hasHtmlCoords ? "HTML_LINK" : "CLUSTER_FALLBACK",
      geocodedAt: hasHtmlCoords ? input.fetchedAt : null,
      sourceKey: input.sourceKey,
      sourceUrl: input.sourceUrl,
      fetchedAt: input.fetchedAt,
    });
  }

  return items;
}
