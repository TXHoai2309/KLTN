import { decodeHtmlEntities, extractTelLinks, stripHtmlToText } from "../transit-crawler/html-parser";
import { extractVietnameseHotlines, foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  buildCrawledGoogleMapsUrl,
  extractGoogleMapsFromHtml,
  isJunkCrawledPlaceName,
  stripEditorialTagline,
} from "./crawler-geocoder";
import { extractOpeningHours } from "./dining-parser";
import { resolveClusterAndCoords, type HaGiangClusterId } from "./ha-giang-clusters";
import {
  rentalItemExclusionKey,
  type CrawledRentalItem,
  type CrawledRentalKind,
} from "./rentals-contract";

const NOISE_HEADING_RE =
  /^(?:noi\s+dung|muc\s+luc|top\s+\d+|\d+\s+dia\s+diem|bang\s+gia|thu\s+tuc|kinh\s+nghiem|khong\s+thue|cach\s+tinh|kiem\s+tra|luu\s+y|cau\s+hoi|ket\s+luan|loi\s+ket|xem\s+them|lien\s+he|gioi\s+thieu|tim\s+kiem|tin\s+lien\s+quan|tong\s+hop|tai\s+sao|co\s+nen|nen\s+thue|chuan\s+bi|giay\s+to|huong\s+dan|xe\s+khach|ve\s+may\s+bay|di\s+chuyen)/iu;

const NON_HA_GIANG_RE =
  /\b(?:ha\s+noi|sa\s+pa|sapa|da\s+lat|da\s+nang|sai\s+gon|nha\s+trang|phu\s+quoc|ha\s+long|ninh\s+binh|quy\s+nhon|binh\s+duong)\b/iu;

function extractRentalPricesVnd(text: string): number[] {
  const cleaned = text
    .replace(/(?:0[235789]\d{1,2}[.\s-]?\d{3}[.\s-]?\d{3,4}|1[89]00[.\s-]?\d{4,6})/gu, " ")
    .replace(/\b20[12]\d\b/gu, " ");
  const values: number[] = [];

  for (const m of cleaned.matchAll(/\b([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:đ|₫|vnđ|vnd|đồng)(?!\p{L})/giu)) {
    const num = Number(m[1]!.replace(/[.,]/gu, ""));
    if (Number.isInteger(num) && num >= 100_000 && num <= 6_000_000) values.push(num);
  }
  for (const m of cleaned.matchAll(/\b([1-9]\d{2}|[1-5]\d{3})\s*k(?:\s*\/\s*(?:xe|ngày|người|lượt))?(?!\p{L})/giu)) {
    const num = Number(m[1]!) * 1000;
    if (num >= 100_000 && num <= 5_000_000) values.push(num);
  }
  for (const m of cleaned.matchAll(/\b([1-5])(?:[.,](\d))?\s*(?:triệu|tr)(?:\s*\/\s*(?:ngày|xe))?(?!\p{L})/giu)) {
    const num = Math.round((Number(m[1]!) + (m[2] ? Number(m[2]) / 10 : 0)) * 1_000_000);
    if (num >= 500_000 && num <= 6_000_000) values.push(num);
  }

  return [...new Set(values)].sort((a, b) => a - b);
}

function extractAddress(sectionText: string): string | null {
  const match = /(?:Địa\s*chỉ|Cơ\s*sở|Vị\s*trí)\s*[:：\-–]\s*([^\n•|]{6,180}?)(?=(?:\s*(?:Điện\s*thoại|Hotline|SĐT|Liên\s*hệ|Giờ\s*mở\s*cửa|Giá\s*thuê|Mức\s*giá|Đánh\s*giá|Dịch\s*vụ|Website|Fanpage|>>>|>>)|\n|$))/iu.exec(sectionText);
  if (!match?.[1]) return null;
  const addr = match[1].replace(/\s+/gu, " ").trim().replace(/[.,;:\-–]+$/u, "");
  return addr.length >= 6 ? addr.slice(0, 240) : null;
}

function extractVehicleModels(sectionText: string, kind: CrawledRentalKind): string[] {
  const folded = foldVietnamese(sectionText);
  const models: string[] = [];
  if (kind === "CAR") {
    if (/\b(?:16\s*cho|ford\s*transit|solati)\b/u.test(folded)) models.push("Xe 16 chỗ");
    if (/\b(?:7\s*cho|innova|fortuner|xpander)\b/u.test(folded)) models.push("Xe 7 chỗ");
    if (/\b(?:4\s*cho|5\s*cho|sedan)\b/u.test(folded)) models.push("Xe 4–5 chỗ");
    if (/\blimousine\b/u.test(folded)) models.push("Limousine");
    if (models.length === 0) models.push("Ô tô du lịch");
    return models.slice(0, 4);
  }
  if (/\b(?:xe\s+so|sirius|wave|blade|future|jupiter)\b/u.test(folded)) models.push("Xe số (Sirius/Wave/Blade)");
  if (/\b(?:xe\s+con|con\s+tay|winner|exciter|xr\s*150|crf|cao\s+cao)\b/u.test(folded)) models.push("Xe côn tay (Winner/Exciter/XR150)");
  if (/\b(?:xe\s+ga|tay\s+ga|vision|air\s*blade|lead)\b/u.test(folded)) models.push("Xe tay ga");
  if (/\b(?:easy\s*rider|co\s+tai\s+xe|co\s+nguoi\s+lai)\b/u.test(folded)) models.push("Easy Rider (có người lái)");
  return models.slice(0, 4);
}

function cleanRentalShopName(rawTitle: string): string | null {
  let decoded = decodeHtmlEntities(stripHtmlToText(rawTitle))
    .replace(/^\d+\s*[.)\-–:]\s*/u, "")
    .replace(/^(?:Địa\s*điểm\s*)?(?:Cho\s*)?Thuê\s*xe\s*(?:máy|ô\s*tô)\s*(?:tại|ở)?\s*(?:Hà\s*Giang|Đồng\s*Văn)?\s*(?:[-–—|:]|tại|ở)?\s*/iu, "")
    .replace(/\s*[-–—|:]\s*(?:cơ\s*sở\s*cho\s*thuê|địa\s*chỉ|chất\s*lượng|uy\s*tín|giá\s*rẻ|thủ\s*tục).*$/iu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (decoded.length < 3 || decoded.length > 80) return null;
  if (decoded.split(" ").length > 10) return null;
  if (isJunkCrawledPlaceName(decoded)) return null;
  const folded = foldVietnamese(decoded);
  if (NOISE_HEADING_RE.test(folded) || NON_HA_GIANG_RE.test(folded)) return null;
  if (/^ben\s+xe\s+ha\s+giang\s*[-–]/u.test(folded)) {
    decoded = decoded.replace(/^bến\s+xe\s+Hà\s+Giang\s*[-–]\s*/iu, "") + " (Bến xe Hà Giang)";
  }
  return decoded.charAt(0).toLocaleUpperCase("vi") + decoded.slice(1);
}

/**
 * Parses Vietnamese Hà Giang motorbike & car rental guide HTML into normalized `CrawledRentalItem` records.
 * Captures pricing, phone, address, opening hours, early-morning free rest/shower after night buses, and bus-station delivery.
 */
export function parseRentalsListicleHtml(input: {
  html: string;
  sourceKey: string;
  sourceUrl: string;
  defaultClusterId: HaGiangClusterId;
  defaultKind?: CrawledRentalKind;
  fetchedAt: string;
}): CrawledRentalItem[] {
  const body = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");

  const headingMatches = [...body.matchAll(/<(h[23])\b[^>]*>([\s\S]*?)<\/\1>/giu)];
  const items: CrawledRentalItem[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i]!;
    const rawTitle = decodeHtmlEntities(stripHtmlToText(match[2] ?? "")).trim();
    const isNumbered = /^\d+\s*[.)\-–:]/u.test(rawTitle);
    if (!isNumbered) continue;

    const foldedRaw = foldVietnamese(rawTitle);
    if (NOISE_HEADING_RE.test(foldedRaw.replace(/^\d+\s*[.)\-–:]\s*/u, ""))) continue;

    const name = cleanRentalShopName(rawTitle);
    if (!name) continue;

    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx = headingMatches[i + 1]?.index ?? Math.min(body.length, startIdx + 4500);
    const sectionHtml = body.slice(startIdx, Math.min(endIdx, startIdx + 5000));
    const sectionText = decodeHtmlEntities(stripHtmlToText(sectionHtml));

    const address = extractAddress(sectionText);
    const telLinks = extractTelLinks(sectionHtml);
    const textPhones = extractVietnameseHotlines(sectionText);
    const phone = telLinks[0] ?? textPhones[0] ?? null;

    // Require at least a phone, address, or concrete price so editorial tips ("1. Không thuê xe giá rẻ") never pass.
    const prices = extractRentalPricesVnd(sectionText);
    if (!phone && !address && prices.length === 0) continue;

    const foldedSection = foldVietnamese(`${rawTitle} ${sectionText}`);
    const kind: CrawledRentalKind =
      input.defaultKind
      ?? (/\b(?:o\s+to|16\s+cho|7\s+cho|limousine)\b/u.test(foldedRaw) ? "CAR" : "MOTORBIKE");

    const locHay = foldVietnamese(`${name} ${address ?? ""}`);
    const isTpHaGiang = /\b(?:ben\s+xe\s+ha\s+giang|cau\s+me|phuong\s+thien|thon\s+lup|lam\s+dong|nguyen\s+trai|tp\.?\s*ha\s+giang|phuong\s+ha\s+giang)\b/u.test(locHay);
    const geo = isTpHaGiang
      ? resolveClusterAndCoords("tp ha giang", "tp-ha-giang", { latitude: 22.8233, longitude: 104.9836 })
      : resolveClusterAndCoords(`${name} ${address ?? ""}`, input.defaultClusterId);
    const itemKey = rentalItemExclusionKey(geo.clusterId, name);
    if (seenKeys.has(itemKey)) continue;
    seenKeys.add(itemKey);

    const earlyRestFree =
      /(?:nghi\s*(?:ngoi|tam|qua\s*dem|chan)|tam\s*rua|phong\s*nghi)[^.\n]{0,50}?(?:mien\s*phi|free)|(?:mien\s*phi)[^.\n]{0,40}?(?:nghi|tam\s*rua|cho\s*nghi)/u.test(foldedSection)
      || /(?:den\s*vao\s*(?:toi\s*hom\s*truoc|sang\s*som)|sau\s*chuyen\s*xe\s*dem)[^.\n]{0,80}?(?:nghi|tam)/u.test(foldedSection);

    const busStationDelivery =
      /(?:giao\s*(?:nhan\s*)?xe\s*(?:tai|o|tan\s*noi|ben\s*xe)|ben\s*xe\s*ha\s*giang|gan\s*ben\s*xe|doi\s*dien\s*ben\s*xe)/u.test(foldedSection);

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
      minVndPerDay: prices.length > 0 ? prices[0]! : null,
      maxVndPerDay: prices.length > 1 ? prices[prices.length - 1]! : (prices[0] ?? null),
      vehicleModels: extractVehicleModels(sectionText, kind),
      earlyRestFree,
      busStationDelivery,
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
