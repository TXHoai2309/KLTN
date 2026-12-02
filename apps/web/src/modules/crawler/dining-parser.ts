import { decodeHtmlEntities, extractTelLinks, stripHtmlToText } from "../transit-crawler/html-parser";
import { extractVietnameseHotlines, foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  buildCrawledGoogleMapsUrl,
  extractGoogleMapsFromHtml,
  isJunkCrawledPlaceName,
  stripEditorialTagline,
} from "./crawler-geocoder";
import { matchClusterInText, resolveClusterAndCoords, type HaGiangClusterId } from "./ha-giang-clusters";
import {
  diningItemExclusionKey,
  type CrawledDiningItem,
  type CrawledDiningKind,
} from "./dining-contract";

const NON_HA_GIANG_RE =
  /\b(?:ha\s+noi|sa\s+pa|sapa|da\s+lat|da\s+nang|sai\s+gon|tp\s*hcm|nha\s+trang|phu\s+quoc|ha\s+long|ninh\s+binh|moc\s+chau|lao\s+cai|cao\s+bang|bac\s+kan|ba\s+dinh|hoan\s+kiem|cau\s+giay)\b/iu;

const NOISE_HEADING_RE =
  /^(?:noi\s+dung|muc\s+luc|thong\s+tin|kinh\s+nghiem|luu\s+y|tong\s+hop|top\s+\d+|cau\s+hoi|ket\s+luan|loi\s+ket|xem\s+them|lien\s+he|gioi\s+thieu|tim\s+kiem|tin\s+lien\s+quan|bai\s+viet|danh\s+sach|an\s+gi\s+o|o\s+dau|gia\s+ca|huong\s+dan|cach\s+di|cach\s+lam|cach\s+che\s+bien|bien\s+tau|co\s+the\s+ban|nhung\s+quan|mot\s+so\s+quan|cac\s+quan|thoi\s+diem|mua\s+nao|dac\s+san\s+mua\s+lam\s+qua|quan\s+an\s+(?:ngon|sang)\s+(?:o|tai|ha\s+giang|dong\s+van|meo\s+vac|hoang\s+su|quan\s+ba|yen\s+minh)|nha\s+hang\s+(?:o|tai|ngon\s+o)|quan\s+cafe\s+(?:o|dep\s+o)|quan\s+banh\s+cuon\s+dong\s+van)/iu;

const PROSE_BODY_TITLE_RE =
  /(?:\bcon\s+duoc\s+goi\b|\bchuan\s+vi\b|\bdep\s+20\d\d\b|\bnoi\s+tieng\s+nhat\b|\bkhong\s+the\s+bo\s+lo\b|\bnen\s+thu\b)/iu;

const GENERIC_DISH_ONLY_RE =
  /^(?:thang\s+co|chao\s+au\s+tau|banh\s+cuon|men\s+men|xoi\s+ngu\s+sac|thit\s+trau\s+gac\s+bep|ruou\s+ngo|banh\s+tam\s+giac\s+mach|pho\s+chua|com\s+lam|reu\s+nuong|ca\s+bong\s+song\s+lo|thang\s+den|lap\s+xuong|cam\s+sanh|mat\s+ong\s+bac\s+ha|che\s+shan\s+tuyet)$/iu;

const VENUE_HINT_RE =
  /\b(?:quan|nha\s+hang|cafe|ca\s+phe|coffee|tea|tra\s+sua|bar|pub|cho\s+dem|cho\s+phien|bep|com|pho|bun|banh\s+cuon|lau|nuong|chao|thang\s+co|tiem|lodge|panorama|garden|house|village|homestay|bistro|kitchen)\b/iu;

const SPECIALTY_KEYWORDS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /thắng\s*cố/iu, label: "Thắng cố" },
  { pattern: /cháo\s*ấu\s*tẩu/iu, label: "Cháo ấu tẩu" },
  { pattern: /bánh\s*cuốn/iu, label: "Bánh cuốn nóng" },
  { pattern: /lẩu\s*gà\s*đen/iu, label: "Lẩu gà đen" },
  { pattern: /lẩu\s*ngựa|thịt\s*ngựa/iu, label: "Lẩu ngựa" },
  { pattern: /cá\s*suối|cá\s*bỗng/iu, label: "Cá suối" },
  { pattern: /lợn\s*(?:cắp\s*nách|bản|đen)/iu, label: "Lợn bản" },
  { pattern: /trâu\s*gác\s*bếp/iu, label: "Trâu gác bếp" },
  { pattern: /mèn\s*mén/iu, label: "Mèn mén" },
  { pattern: /phở\s*chua/iu, label: "Phở chua" },
  { pattern: /xôi\s*ngũ\s*sắc/iu, label: "Xôi ngũ sắc" },
  { pattern: /thắng\s*dền/iu, label: "Thắng dền" },
  { pattern: /cơm\s*lam/iu, label: "Cơm lam" },
  { pattern: /cà\s*phê|cafe|coffee|trà\s*shan/iu, label: "Cà phê & đồ uống" },
  { pattern: /đồ\s*nướng|xiên\s*nướng|bbq/iu, label: "Đồ nướng" },
];

export function inferDiningKind(name: string, contextText = "", defaultKind?: CrawledDiningKind): CrawledDiningKind {
  const foldedName = foldVietnamese(name);
  if (/\b(?:cho\s+dem|cho\s+am\s+thuc|cho\s+phien)\b/u.test(foldedName)) return "NIGHT_MARKET";
  if (/\b(?:cafe|ca\s+phe|coffee|tea|tra|roastery|espresso|bar|pub|panorama)\b/u.test(foldedName)) return "CAFE";
  if (defaultKind) return defaultKind;
  const foldedCtx = foldVietnamese(contextText.slice(0, 180));
  if (/\b(?:cho\s+dem)\b/u.test(foldedCtx) && foldedName.includes("cho")) return "NIGHT_MARKET";
  if (/\b(?:quan\s+cafe|quan\s+ca\s+phe|do\s+uong|view\s+cafe)\b/u.test(foldedCtx) && !/\b(?:nha\s+hang|quan\s+com|lau|pho|bun)\b/u.test(foldedName)) {
    return "CAFE";
  }
  return "RESTAURANT";
}

export function extractMealPricesVnd(text: string): number[] {
  const cleaned = text
    .replace(/(?:0[235789]\d{1,2}[.\s-]?\d{3}[.\s-]?\d{3,4}|1[89]00[.\s-]?\d{4,6})/gu, " ")
    .replace(/\b20[12]\d\b/gu, " ");
  const values: number[] = [];

  for (const m of cleaned.matchAll(/\b([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:đ|₫|vnđ|vnd|đồng)(?!\p{L})/giu)) {
    const num = Number(m[1]!.replace(/[.,]/gu, ""));
    if (Number.isInteger(num) && num >= 15_000 && num <= 1_500_000) values.push(num);
  }
  for (const m of cleaned.matchAll(/\b([1-9]\d{0,2}(?:[.,]\d{3}))\s*(?:-|–|—|đến)\s*([1-9]\d{0,2}(?:[.,]\d{3}))\s*(?:đ|₫|vnđ|vnd|đồng)?/giu)) {
    for (const raw of [m[1]!, m[2]!]) {
      const num = Number(raw.replace(/[.,]/gu, ""));
      if (Number.isInteger(num) && num >= 15_000 && num <= 1_500_000) values.push(num);
    }
  }
  for (const m of cleaned.matchAll(/\b([2-9]\d|[1-9]\d{2})\s*k(?:\s*\/\s*(?:người|món|suất|bát|nồi|ly))?(?!\p{L})/giu)) {
    const num = Number(m[1]!) * 1000;
    if (num >= 15_000 && num <= 1_000_000) values.push(num);
  }

  return [...new Set(values)].sort((a, b) => a - b);
}

function extractAddress(sectionText: string): string | null {
  const match = /(?:Địa\s*chỉ|Vị\s*trí)\s*[:：\-–]\s*([^\n•|]{6,180}?)(?=(?:\s*(?:Điện\s*thoại|Hotline|SĐT|Liên\s*hệ|Giờ\s*mở\s*cửa|Thời\s*gian\s*mở\s*cửa|Mở\s*cửa|Giá\s*(?:tham\s*khảo|bán|từ)|Mức\s*giá|Fanpage|Website|>>>|>>)|\n|$))/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const addr = match[1].replace(/\s+/gu, " ").trim().replace(/[.,;:\-–]+$/u, "");
  return addr.length >= 6 ? addr.slice(0, 240) : null;
}

function normalizeVietnameseClock(hStr: string, mStr?: string): string | null {
  const h = Number(hStr);
  const m = mStr ? Number(mStr) : 0;
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 24 || m < 0 || m > 59) return null;
  if (h === 24 && m > 0) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function extractOpeningHours(sectionText: string): string | null {
  const match = /(?:Giờ\s*mở\s*cửa|Thời\s*gian\s*(?:mở\s*cửa|hoạt\s*động|phục\s*vụ)|Giờ\s*(?:phục\s*vụ|hoạt\s*động)|Mở\s*cửa)\s*[:：\-–]?\s*([^\n•|]{3,70})/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const raw = match[1].replace(/\s+/gu, " ").trim();
  const rangeMatch = /\b([01]?\d|2[0-4])\s*(?::|h|giờ)\s*([0-5]\d)?\s*(?:sáng|trưa|chiều|tối)?\s*(?:-|–|—|đến|tới)\s*([01]?\d|2[0-4])\s*(?::|h|giờ)\s*([0-5]\d)?/iu.exec(raw);
  if (rangeMatch) {
    const start = normalizeVietnameseClock(rangeMatch[1]!, rangeMatch[2]);
    const end = normalizeVietnameseClock(rangeMatch[3]!, rangeMatch[4]);
    if (start && end) return `${start} – ${end}`;
  }
  if (/\b(?:24\s*\/\s*24|24\s*\/\s*7|24\s*giờ|cả\s*ngày)\b/iu.test(raw)) {
    return "Mở cả ngày";
  }
  return null;
}

function extractSpecialties(name: string, sectionText: string): string[] {
  const hay = `${name} ${sectionText.slice(0, 600)}`;
  const found: string[] = [];
  for (const item of SPECIALTY_KEYWORDS) {
    if (item.pattern.test(hay) && !found.includes(item.label)) {
      found.push(item.label);
    }
    if (found.length >= 4) break;
  }
  return found;
}

function cleanVenueName(rawTitle: string): string | null {
  const decoded = stripEditorialTagline(
    decodeHtmlEntities(stripHtmlToText(rawTitle))
      .replace(/^\d+\s*[.)\-–:]\s*/u, "")
      .replace(/\s*[-–—|:]\s*(?:địa\s*chỉ|top\s+\d+|quán\s+ăn\s+ngon|nhà\s+hàng\s+ngon|quán\s+cafe\s+đẹp|món\s+ngon).*$/iu, "")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  if (decoded.length < 3 || decoded.length > 85) return null;
  if (decoded.split(" ").length > 11) return null;
  if (isJunkCrawledPlaceName(decoded)) return null;
  const folded = foldVietnamese(decoded);
  if (NOISE_HEADING_RE.test(folded) || PROSE_BODY_TITLE_RE.test(folded) || GENERIC_DISH_ONLY_RE.test(folded) || NON_HA_GIANG_RE.test(folded)) {
    return null;
  }
  return decoded;
}

/**
 * Parses Vietnamese travel guide HTML articles (`dulich9.com`, `motortrip.vn`, `sinhtour.vn`, `justfly.vn`)
 * into normalized `CrawledDiningItem` records anchored to the 10 Hà Giang clusters.
 */
export function parseDiningListicleHtml(input: {
  html: string;
  sourceKey: string;
  sourceUrl: string;
  defaultClusterId: HaGiangClusterId;
  defaultKind?: CrawledDiningKind;
  fetchedAt: string;
}): CrawledDiningItem[] {
  const body = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");

  const headingMatches = [...body.matchAll(/<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/giu)];
  const items: CrawledDiningItem[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i]!;
    const rawTitle = decodeHtmlEntities(stripHtmlToText(match[2] ?? "")).trim();
    const isNumbered = /^\d+\s*[.)\-–:]/u.test(rawTitle);
    const foldedRaw = foldVietnamese(rawTitle);
    const isVenueHeading = VENUE_HINT_RE.test(foldedRaw);

    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx = headingMatches[i + 1]?.index ?? Math.min(body.length, startIdx + 5000);
    const sectionHtml = body.slice(startIdx, Math.min(endIdx, startIdx + 5500));
    const sectionText = decodeHtmlEntities(stripHtmlToText(sectionHtml));
    const address = extractAddress(sectionText);

    // Require either a numbered heading, a clear venue-keyword heading, or an explicit "Địa chỉ:" in the section.
    if (!isNumbered && !isVenueHeading && !address) continue;
    if (!address && !isVenueHeading) continue;

    const name = cleanVenueName(rawTitle);
    if (!name) continue;

    // Filter out lodging-only articles accidentally mixed into food roundups unless it's a cafe/restaurant.
    const foldedName = foldVietnamese(name);
    if (/\b(?:homestay|khach\s+san|hotel|resort|nha\s+nghi)\b/u.test(foldedName) && !/\b(?:nha\s+hang|quan|cafe|ca\s+phe|coffee|bep|panorama)\b/u.test(foldedName)) {
      continue;
    }
    if (address && NON_HA_GIANG_RE.test(foldVietnamese(address)) && !/ha\s+giang|dong\s+van|meo\s+vac|quan\s+ba|yen\s+minh|hoang\s+su\s+phi|bac\s+me|lung\s+cu|du\s+gia/u.test(foldVietnamese(address))) {
      continue;
    }

    const telLinks = extractTelLinks(sectionHtml);
    const textPhones = extractVietnameseHotlines(sectionText);
    const phone = telLinks[0] ?? textPhones[0] ?? null;

    const prices = extractMealPricesVnd(sectionText);
    const minVndPerMeal = prices.length > 0 ? prices[0]! : null;
    const maxVndPerMeal = prices.length > 1 ? prices[prices.length - 1]! : minVndPerMeal;

    // Resolve cluster from name + address FIRST so incidental district mentions in prose never hijack an explicit Đồng Văn address.
    const geo =
      matchClusterInText(`${name} ${address ?? ""}`)
      ?? resolveClusterAndCoords(sectionText.slice(0, 350), input.defaultClusterId);
    const kind = inferDiningKind(name, sectionText, input.defaultKind);
    const itemKey = diningItemExclusionKey(geo.clusterId, name);
    if (seenKeys.has(itemKey)) continue;
    seenKeys.add(itemKey);

    const htmlMaps = extractGoogleMapsFromHtml(sectionHtml, geo.clusterId);
    const hasHtmlCoords = htmlMaps.latitude !== null && htmlMaps.longitude !== null;

    items.push({
      itemKey,
      name,
      kind,
      clusterId: geo.clusterId,
      clusterName: geo.clusterName,
      address,
      phone,
      openingHours: extractOpeningHours(sectionText),
      specialties: extractSpecialties(name, sectionText),
      minVndPerMeal,
      maxVndPerMeal,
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
