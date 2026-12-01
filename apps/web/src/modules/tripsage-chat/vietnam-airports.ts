import { haversine } from "../trip-planner/planner-geography";

/**
 * Danh sách tĩnh sân bay dân dụng Việt Nam (mã IATA, tên, tọa độ) để server tự chọn
 * sân bay đi gần tọa độ nơi xuất phát nhất.
 *
 * LƯU Ý: Dữ liệu tĩnh — cần chủ dự án kiểm tra tọa độ và mã IATA trước khi nghiệm thu.
 */
export type VietnamAirport = {
  code: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
};

export const DESTINATION_AIRPORT_HAN = "HAN" as const;
/** Northern airports already close to Hà Nội — never suggested as departure airports for flights to HAN (ADR-66). */
export const NORTHERN_HUB_AIRPORT_CODES = new Set<string>(["HAN", "HPH", "VDO"]);
/** Minimum straight-line distance to Hà Nội before offering far-origin multi-modal transfers (ADR-66). */
export const FAR_ORIGIN_MIN_HA_NOI_KM = 350;
/** Maximum straight-line distance from origin to a non-northern departure airport to consider flying (ADR-66). */
export const MAX_AIRPORT_ACCESS_KM = 120;

export const VIETNAM_AIRPORTS: readonly VietnamAirport[] = [
  { code: "HAN", name: "Sân bay Quốc tế Nội Bài", city: "Hà Nội", latitude: 21.2212, longitude: 105.8072 },
  { code: "HPH", name: "Sân bay Quốc tế Cát Bi", city: "Hải Phòng", latitude: 20.8194, longitude: 106.7249 },
  { code: "VDO", name: "Sân bay Quốc tế Vân Đồn", city: "Quảng Ninh", latitude: 21.1178, longitude: 107.4142 },
  { code: "DIN", name: "Sân bay Điện Biên Phủ", city: "Điện Biên", latitude: 21.3975, longitude: 103.0078 },
  { code: "THD", name: "Sân bay Thọ Xuân", city: "Thanh Hóa", latitude: 19.9017, longitude: 105.4678 },
  { code: "VII", name: "Sân bay Quốc tế Vinh", city: "Nghệ An", latitude: 18.7376, longitude: 105.6708 },
  { code: "VDH", name: "Sân bay Đồng Hới", city: "Quảng Bình", latitude: 17.5150, longitude: 106.5906 },
  { code: "HUI", name: "Sân bay Quốc tế Phú Bài", city: "Huế", latitude: 16.4015, longitude: 107.7026 },
  { code: "DAD", name: "Sân bay Quốc tế Đà Nẵng", city: "Đà Nẵng", latitude: 16.0439, longitude: 108.1994 },
  { code: "VCL", name: "Sân bay Chu Lai", city: "Quảng Nam", latitude: 15.4061, longitude: 108.7056 },
  { code: "PXU", name: "Sân bay Pleiku", city: "Gia Lai", latitude: 14.0045, longitude: 108.0172 },
  { code: "UIH", name: "Sân bay Phù Cát", city: "Bình Định", latitude: 13.9550, longitude: 109.0422 },
  { code: "TBB", name: "Sân bay Tuy Hòa", city: "Phú Yên", latitude: 13.0496, longitude: 109.3337 },
  { code: "BMV", name: "Sân bay Buôn Ma Thuột", city: "Đắk Lắk", latitude: 12.6683, longitude: 108.1203 },
  { code: "CXR", name: "Sân bay Quốc tế Cam Ranh", city: "Khánh Hòa", latitude: 11.9982, longitude: 109.2194 },
  { code: "DLI", name: "Sân bay Liên Khương", city: "Lâm Đồng", latitude: 11.7506, longitude: 108.3736 },
  { code: "SGN", name: "Sân bay Quốc tế Tân Sơn Nhất", city: "TP Hồ Chí Minh", latitude: 10.8188, longitude: 106.6519 },
  { code: "VCA", name: "Sân bay Quốc tế Cần Thơ", city: "Cần Thơ", latitude: 10.0851, longitude: 105.7119 },
  { code: "VCS", name: "Sân bay Côn Đảo", city: "Bà Rịa - Vũng Tàu", latitude: 8.7318, longitude: 106.6289 },
  { code: "PQC", name: "Sân bay Quốc tế Phú Quốc", city: "Kiên Giang", latitude: 10.1698, longitude: 103.9931 },
  { code: "VKG", name: "Sân bay Rạch Giá", city: "Kiên Giang", latitude: 9.9597, longitude: 105.1339 },
  { code: "CAH", name: "Sân bay Cà Mau", city: "Cà Mau", latitude: 9.1756, longitude: 105.1794 },
];

const BY_CODE = new Map(VIETNAM_AIRPORTS.map(airport => [airport.code, airport]));

export function findVietnamAirportByCode(code: string): VietnamAirport | null {
  return BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

export function findNearestVietnamAirport(point: { latitude: number; longitude: number }): {
  airport: VietnamAirport;
  distanceKm: number;
} {
  let best = VIETNAM_AIRPORTS[0]!;
  let bestKm = haversine(point, best);
  for (let i = 1; i < VIETNAM_AIRPORTS.length; i += 1) {
    const candidate = VIETNAM_AIRPORTS[i]!;
    const km = haversine(point, candidate);
    if (km < bestKm) {
      best = candidate;
      bestKm = km;
    }
  }
  return { airport: best, distanceKm: Math.round(bestKm * 10) / 10 };
}

const HA_NOI_REF = { latitude: 21.028511, longitude: 105.804817 };

export function distanceToHaNoiKm(point: { latitude: number; longitude: number }): number {
  return Math.round(haversine(point, HA_NOI_REF) * 10) / 10;
}

export function isFarOriginFromHaNoi(point: { latitude: number; longitude: number } | null | undefined): boolean {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return false;
  return haversine(point, HA_NOI_REF) >= FAR_ORIGIN_MIN_HA_NOI_KM;
}

export type EligibleDepartureAirportResult =
  | {
      eligible: true;
      airport: VietnamAirport;
      distanceToAirportKm: number;
      distanceToHaNoiKm: number;
    }
  | {
      eligible: false;
      reason: "TOO_CLOSE_TO_HA_NOI" | "NEAR_NORTHERN_AIRPORT" | "NO_NEARBY_AIRPORT";
      nearestAirport: VietnamAirport;
      distanceToAirportKm: number;
      distanceToHaNoiKm: number;
    };

/**
 * Geographic layer of ADR-66 two-layer airport verification:
 * Requires origin >= 350 km from Hà Nội and a non-northern airport (not HAN/HPH/VDO) within <= 120 km.
 */
export function findEligibleDepartureAirport(point: { latitude: number; longitude: number }): EligibleDepartureAirportResult {
  const toHaNoi = distanceToHaNoiKm(point);
  const nearest = findNearestVietnamAirport(point);
  if (toHaNoi < FAR_ORIGIN_MIN_HA_NOI_KM) {
    return {
      eligible: false,
      reason: "TOO_CLOSE_TO_HA_NOI",
      nearestAirport: nearest.airport,
      distanceToAirportKm: nearest.distanceKm,
      distanceToHaNoiKm: toHaNoi,
    };
  }
  if (NORTHERN_HUB_AIRPORT_CODES.has(nearest.airport.code)) {
    return {
      eligible: false,
      reason: "NEAR_NORTHERN_AIRPORT",
      nearestAirport: nearest.airport,
      distanceToAirportKm: nearest.distanceKm,
      distanceToHaNoiKm: toHaNoi,
    };
  }
  if (nearest.distanceKm > MAX_AIRPORT_ACCESS_KM) {
    return {
      eligible: false,
      reason: "NO_NEARBY_AIRPORT",
      nearestAirport: nearest.airport,
      distanceToAirportKm: nearest.distanceKm,
      distanceToHaNoiKm: toHaNoi,
    };
  }
  return {
    eligible: true,
    airport: nearest.airport,
    distanceToAirportKm: nearest.distanceKm,
    distanceToHaNoiKm: toHaNoi,
  };
}

function foldAirportText(raw: string): string {
  return raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^a-z0-9\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const CITY_AIRPORT_ALIASES: readonly { pattern: RegExp; code: string }[] = [
  { pattern: /\b(?:ho chi minh|tp hcm|tphcm|hcm|sai gon|saigon|sgn|tan son nhat)\b/u, code: "SGN" },
  { pattern: /\b(?:da nang|danang|dad)\b/u, code: "DAD" },
  { pattern: /\b(?:can tho|vca)\b/u, code: "VCA" },
  { pattern: /\b(?:nha trang|khanh hoa|cam ranh|cxr)\b/u, code: "CXR" },
  { pattern: /\b(?:da lat|dalat|lam dong|lien khuong|dli)\b/u, code: "DLI" },
  { pattern: /\b(?:hue|thua thien hue|phu bai|hui)\b/u, code: "HUI" },
  { pattern: /\b(?:phu quoc|pqc)\b/u, code: "PQC" },
  { pattern: /\b(?:quy nhon|binh dinh|phu cat|uih)\b/u, code: "UIH" },
  { pattern: /\b(?:vinh|nghe an|vii)\b/u, code: "VII" },
  { pattern: /\b(?:buon ma thuot|dak lak|bmv)\b/u, code: "BMV" },
  { pattern: /\b(?:pleiku|gia lai|pxu)\b/u, code: "PXU" },
  { pattern: /\b(?:tuy hoa|phu yen|tbb)\b/u, code: "TBB" },
  { pattern: /\b(?:chu lai|quang nam|quang ngai|tam ky|vcl)\b/u, code: "VCL" },
  { pattern: /\b(?:dong hoi|quang binh|vdh)\b/u, code: "VDH" },
  { pattern: /\b(?:thanh hoa|tho xuan|thd)\b/u, code: "THD" },
  { pattern: /\b(?:hai phong|cat bi|hph)\b/u, code: "HPH" },
  { pattern: /\b(?:van don|quang ninh|ha long|vdo)\b/u, code: "VDO" },
  { pattern: /\b(?:dien bien|din)\b/u, code: "DIN" },
  { pattern: /\b(?:con dao|vcs)\b/u, code: "VCS" },
  { pattern: /\b(?:rach gia|kien giang|vkg)\b/u, code: "VKG" },
  { pattern: /\b(?:ca mau|cah)\b/u, code: "CAH" },
  { pattern: /\b(?:ha noi|hanoi|noi bai|han)\b/u, code: "HAN" },
];

/** Resolves a Vietnamese home city / airport label to its known civil airport, if any (ADR-66). */
export function findVietnamAirportByCityName(cityLabel: string | null | undefined): VietnamAirport | null {
  if (!cityLabel?.trim()) return null;
  const trimmed = cityLabel.trim();
  const byCode = findVietnamAirportByCode(trimmed);
  if (byCode) return byCode;
  const folded = foldAirportText(trimmed);
  if (!folded) return null;
  for (const entry of CITY_AIRPORT_ALIASES) {
    if (entry.pattern.test(folded)) return findVietnamAirportByCode(entry.code);
  }
  for (const airport of VIETNAM_AIRPORTS) {
    const cityFolded = foldAirportText(airport.city);
    if (cityFolded && (folded.includes(cityFolded) || cityFolded.includes(folded))) {
      return airport;
    }
  }
  return null;
}
