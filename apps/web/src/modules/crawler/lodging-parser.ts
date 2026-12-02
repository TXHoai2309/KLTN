import { decodeHtmlEntities, extractTelLinks, stripHtmlToText } from "../transit-crawler/html-parser";
import { extractVietnameseHotlines, foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  buildCrawledGoogleMapsUrl,
  extractGoogleMapsFromHtml,
  isJunkCrawledPlaceName,
  stripEditorialTagline,
} from "./crawler-geocoder";
import {
  matchClusterInText,
  resolveClusterAndCoords,
  type HaGiangClusterId,
} from "./ha-giang-clusters";
import {
  lodgingItemExclusionKey,
  type CrawledLodgingItem,
  type CrawledLodgingKind,
} from "./lodging-contract";

const NON_HA_GIANG_NOISE_RE =
  /\b(?:da\s+lat|soc\s+son|ba\s+vi|phu\s+quoc|mui\s+ne|phan\s+thiet|ho\s+tram|ho\s+coc|quy\s+nhon|sam\s+son|moc\s+chau|y\s+ty|lao\s+cai|hoa\s+binh|sa\s+pa|sapa|tam\s+dao|cat\s+ba|ha\s+long|ninh\s+binh|nha\s+trang|vung\s+tau|da\s+nang|hoi\s+an|can\s+tho)\b/iu;

const NOISE_HEADING_RE =
  /^(?:noi\s+dung|muc\s+luc|thong\s+tin\s+chung|kinh\s+nghiem|luu\s+y|tong\s+hop|top\s+\d+|cac\s+homestay|cau\s+hoi|ket\s+luan|loi\s+ket|xem\s+them|lien\s+he|gioi\s+thieu|tim\s+kiem|tin\s+doc\s+nhieu)/iu;

const UNNUMBERED_PROPERTY_RE =
  /\b(?:homestay|ecolodge|lodge|bungalow|resort|nha\s+nghi|nha\s+khach|hostel|hotel|khach\s+san|lang\s+sinh\s+thai|panorama)\b/iu;

const RELATED_ARTICLE_RE =
  /(?::\s*(?:top\s+)?\d+\s+(?:dia|diem|khong\s+gian|can)|top\s+\d+\s+homestay|homestay\s+(?:ha\s+giang|dong\s+van|meo\s+vac|quan\s+ba|du\s+gia|yen\s+minh|lang\s+pa\s+vi|lo\s+lo\s+chai)\s*:)/iu;

export function inferLodgingKind(name: string, contextText = ""): CrawledLodgingKind {
  const folded = foldVietnamese(`${name} ${contextText.slice(0, 120)}`);
  if (/\b(?:resort|ecolodge|retreat|khach\s+san|hotel)\b/u.test(folded) && !/\bhomestay\b/u.test(foldVietnamese(name))) {
    return "HOTEL";
  }
  if (/\b(?:nha\s+nghi|nha\s+khach|hostel)\b/u.test(foldVietnamese(name))) {
    return "GUESTHOUSE";
  }
  return "HOMESTAY";
}

/**
 * Deterministic Vietnamese lodging nightly price extractor:
 * Strips phone numbers first so phone digits never leak as VND prices.
 * Supports `450.000đ`, `400.000 - 800.000 VNĐ`, `1,2 triệu`, `500k/đêm`.
 */
export function extractLodgingPricesVnd(text: string): number[] {
  const cleaned = text
    .replace(/(?:0[235789]\d{1,2}[.\s-]?\d{3}[.\s-]?\d{3,4}|1[89]00[.\s-]?\d{4,6})/gu, " ")
    .replace(/\b20[12]\d\b/gu, " ");
  const values: number[] = [];

  // Full VND numbers: 100.000đ, 450.000 VNĐ, 1.500.000 VND, 450,000₫
  for (const m of cleaned.matchAll(/\b([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:đ|₫|vnđ|vnd|đồng)(?!\p{L})/giu)) {
    const digits = m[1]!.replace(/[.,]/gu, "");
    const num = Number(digits);
    if (Number.isInteger(num) && num >= 80_000 && num <= 12_000_000) {
      values.push(num);
    }
  }

  // Range pairs where only one side carries currency: "350.000 - 1.300.000đ", "400.000 đến 500.000"
  for (const m of cleaned.matchAll(/\b([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:-|–|—|đến|tới|to)\s*([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:đ|₫|vnđ|vnd|đồng)?/giu)) {
    for (const raw of [m[1]!, m[2]!]) {
      const num = Number(raw.replace(/[.,]/gu, ""));
      if (Number.isInteger(num) && num >= 80_000 && num <= 12_000_000) {
        values.push(num);
      }
    }
  }

  // Million shorthand: "1,2 triệu" / "2.5 triệu/đêm"
  for (const m of cleaned.matchAll(/\b([1-9]|1[0-2])(?:[.,](\d{1,2}))?\s*(?:triệu|tr)(?:\s*\/\s*(?:đêm|phòng))?(?!\p{L})/giu)) {
    const whole = Number(m[1]!);
    const frac = m[2] ? Number(m[2].padEnd(2, "0")) / 100 : 0;
    const num = Math.round((whole + frac) * 1_000_000);
    if (num >= 80_000 && num <= 12_000_000) values.push(num);
  }

  // Thousand shorthand: "350k/đêm", "150k - 400k"
  for (const m of cleaned.matchAll(/\b([1-9]\d{2}|1[0-5]\d{2})\s*k(?:\s*\/\s*(?:đêm|phòng|người))?(?!\p{L})/giu)) {
    const num = Number(m[1]!) * 1000;
    if (num >= 80_000 && num <= 3_000_000) values.push(num);
  }

  return [...new Set(values)].sort((a, b) => a - b);
}

function extractAddressFromSection(sectionText: string): string | null {
  const match = /(?:Địa\s*chỉ|Vị\s*trí)\s*[:：]\s*([^\n•|]{8,180}?)(?=(?:\s*(?:Điện\s*thoại|Hotline|SĐT|Liên\s*hệ|Giá\s*(?:phòng|tham\s*khảo)|Mức\s*giá|Fanpage|Website|>>>|>>)|\n|$))/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const addr = match[1].replace(/\s+/gu, " ").trim().replace(/[.,;:\-–]+$/u, "");
  return addr.length >= 6 ? addr.slice(0, 240) : null;
}

function extractRoomSummary(sectionText: string): string | null {
  const folded = foldVietnamese(sectionText);
  const tags: string[] = [];
  if (/\b(?:dorm|tap\s+the|nha\s+san\s+cong\s+dong|phong\s+cong\s+dong)\b/u.test(folded)) tags.push("Phòng dorm/tập thể");
  if (/\b(?:phong\s+doi|phong\s+rieng|double|deluxe|standard|tieu\s+chuan)\b/u.test(folded)) tags.push("Phòng riêng/đôi");
  if (/\b(?:bungalow|villa|nha\s+trinh\s+tuong)\b/u.test(folded)) tags.push("Bungalow/nhà trình tường");
  if (/\b(?:gia\s+dinh|family|triple|nhom)\b/u.test(folded)) tags.push("Phòng gia đình");
  return tags.length > 0 ? tags.slice(0, 3).join(", ") : null;
}

export function extractCheckInOut(sectionText: string): string | null {
  const normClock = (hStr: string, mStr?: string) => {
    const h = Number(hStr);
    const m = mStr ? Number(mStr) : 0;
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  const inMatch = /(?:nhận\s*phòng|check[\s-]*in)\s*[:：\-–]?\s*(?:từ\s*|sau\s*)?([01]?\d|2[0-3])\s*(?::|h|giờ)\s*([0-5]\d)?/iu.exec(sectionText);
  const outMatch = /(?:trả\s*phòng|check[\s-]*out)\s*[:：\-–]?\s*(?:trước\s*)?([01]?\d|2[0-3])\s*(?::|h|giờ)\s*([0-5]\d)?/iu.exec(sectionText);
  const checkIn = inMatch ? normClock(inMatch[1]!, inMatch[2]) : null;
  const checkOut = outMatch ? normClock(outMatch[1]!, outMatch[2]) : null;
  if (checkIn && checkOut) return `Nhận ${checkIn} · Trả ${checkOut}`;
  if (checkIn) return `Nhận phòng ${checkIn}`;
  if (checkOut) return `Trả phòng ${checkOut}`;
  return null;
}

function cleanPropertyName(rawHeading: string): string | null {
  const decoded = stripEditorialTagline(
    decodeHtmlEntities(stripHtmlToText(rawHeading))
      .replace(/^\d+\s*[.)\-–:]\s*/u, "")
      .replace(/\s*[:\-–|]\s*(?:địa\s*chỉ|top\s+\d+|view\s+đẹp|cột\s*cờ|thị\s*trấn|tại\s+yên\s+minh).*$/iu, "")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  if (decoded.length < 3 || decoded.length > 90) return null;
  if (isJunkCrawledPlaceName(decoded)) return null;
  const folded = foldVietnamese(decoded);
  if (NOISE_HEADING_RE.test(folded) || NON_HA_GIANG_NOISE_RE.test(folded)) return null;
  // Must look like a property or stay name (not a random blog paragraph header)
  if (decoded.split(" ").length > 12) return null;
  return decoded;
}

/**
 * Parses Vietnamese numbered-heading travel guide HTML (`motogo.vn`, `atravel.vn`, `kenhhomestay.com`)
 * into normalized `CrawledLodgingItem` records anchored to the 10 Hà Giang clusters.
 */
export function parseLodgingListicleHtml(input: {
  html: string;
  sourceKey: string;
  sourceUrl: string;
  defaultClusterId: HaGiangClusterId;
  fetchedAt: string;
}): CrawledLodgingItem[] {
  const body = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");

  const headingMatches = [...body.matchAll(/<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/giu)];
  const items: CrawledLodgingItem[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i]!;
    const rawTitle = decodeHtmlEntities(stripHtmlToText(match[2] ?? "")).trim();
    const isNumbered = /^\d+\s*[.)\-–:]/u.test(rawTitle);
    const foldedRaw = foldVietnamese(rawTitle);
    const isUnnumberedProperty =
      match[1]?.toLowerCase() === "h2"
      && UNNUMBERED_PROPERTY_RE.test(foldedRaw)
      && !RELATED_ARTICLE_RE.test(foldedRaw);
    if (!isNumbered && !isUnnumberedProperty) continue;

    const name = cleanPropertyName(rawTitle);
    if (!name) continue;

    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx = headingMatches[i + 1]?.index ?? Math.min(body.length, startIdx + 6000);
    const sectionHtml = body.slice(startIdx, Math.min(endIdx, startIdx + 7000));
    const sectionText = decodeHtmlEntities(stripHtmlToText(sectionHtml));

    if (NON_HA_GIANG_NOISE_RE.test(foldVietnamese(name))) continue;

    const address = extractAddressFromSection(sectionText);
    const telLinks = extractTelLinks(sectionHtml);
    const textPhones = extractVietnameseHotlines(sectionText);
    const phone = telLinks[0] ?? textPhones[0] ?? null;

    const prices = extractLodgingPricesVnd(sectionText);
    const minVndPerNight = prices.length > 0 ? prices[0]! : null;
    const maxVndPerNight = prices.length > 0 ? prices[prices.length - 1]! : null;

    const resolved =
      matchClusterInText(`${name} ${address ?? ""}`)
      ?? resolveClusterAndCoords(sectionText.slice(0, 260), input.defaultClusterId);
    const itemKey = lodgingItemExclusionKey(resolved.clusterId, name);
    if (seenKeys.has(itemKey)) continue;
    seenKeys.add(itemKey);

    const htmlMaps = extractGoogleMapsFromHtml(sectionHtml, resolved.clusterId);
    const hasHtmlCoords = htmlMaps.latitude !== null && htmlMaps.longitude !== null;

    items.push({
      itemKey,
      name,
      kind: inferLodgingKind(name, sectionText),
      clusterId: resolved.clusterId,
      clusterName: resolved.clusterName,
      address,
      phone,
      checkInOut: extractCheckInOut(sectionText),
      roomSummary: extractRoomSummary(sectionText),
      minVndPerNight,
      maxVndPerNight,
      latitude: hasHtmlCoords ? htmlMaps.latitude! : resolved.latitude,
      longitude: hasHtmlCoords ? htmlMaps.longitude! : resolved.longitude,
      googleMapsUrl: buildCrawledGoogleMapsUrl({
        name,
        address,
        clusterName: resolved.clusterName,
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

/**
 * Parses an official single-property website (e.g., H'mong Village, Lolo Village Homestay,
 * Hoang Su Phi Lodge, P'apiu Resort) into a verified `CrawledLodgingItem`.
 */
export function parseOfficialLodgingPageHtml(input: {
  html: string;
  sourceKey: string;
  sourceUrl: string;
  propertyName: string;
  kind: CrawledLodgingKind;
  clusterId: HaGiangClusterId;
  clusterName: string;
  latitude: number;
  longitude: number;
  fallbackAddress: string;
  fetchedAt: string;
}): CrawledLodgingItem | null {
  const body = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ");
  const text = decodeHtmlEntities(stripHtmlToText(body));
  if (text.length < 80) return null;

  const telLinks = extractTelLinks(body);
  const textPhones = extractVietnameseHotlines(text);
  const phone = telLinks[0] ?? textPhones[0] ?? null;
  const address = extractAddressFromSection(text) ?? input.fallbackAddress;
  const prices = extractLodgingPricesVnd(text);
  const roomSummary = extractRoomSummary(text);
  const htmlMaps = extractGoogleMapsFromHtml(body, input.clusterId);
  const hasHtmlCoords = htmlMaps.latitude !== null && htmlMaps.longitude !== null;

  return {
    itemKey: lodgingItemExclusionKey(input.clusterId, input.propertyName),
    name: input.propertyName,
    kind: input.kind,
    clusterId: input.clusterId,
    clusterName: input.clusterName,
    address,
    phone,
    checkInOut: extractCheckInOut(text),
    roomSummary,
    minVndPerNight: prices.length > 0 ? prices[0]! : null,
    maxVndPerNight: prices.length > 0 ? prices[prices.length - 1]! : null,
    latitude: hasHtmlCoords ? htmlMaps.latitude! : input.latitude,
    longitude: hasHtmlCoords ? htmlMaps.longitude! : input.longitude,
    googleMapsUrl: buildCrawledGoogleMapsUrl({
      name: input.propertyName,
      address,
      clusterName: input.clusterName,
      extractedUrl: htmlMaps.url,
    }),
    coordinateSource: hasHtmlCoords ? "HTML_LINK" : "CLUSTER_FALLBACK",
    geocodedAt: hasHtmlCoords ? input.fetchedAt : null,
    sourceKey: input.sourceKey,
    sourceUrl: input.sourceUrl,
    fetchedAt: input.fetchedAt,
  };
}
