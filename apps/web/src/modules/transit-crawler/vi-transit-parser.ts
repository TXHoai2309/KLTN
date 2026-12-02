/**
 * Deterministic Vietnamese transit text parser (zero LLM / zero external API).
 * Extracts normalized VND fares (explicitly rejecting Vietnamese phone numbers),
 * departure clocks (`HH:mm` / `HhMM`), travel durations, vehicle classes, train codes,
 * hotlines, and normalized Vietnamese place keys.
 */

export function foldVietnamese(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u0300-\u036f]/gu, "")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

export function slugifyVietnamese(text: string): string {
  return foldVietnamese(text).replace(/\s+/gu, "-");
}

const PHONE_NUMBER_RE =
  /(?:(?:\+?84|\b0)(?:2\d(?:[\s.-]?\d){8,9}|(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9[0-9])(?:[\s.-]?\d){7})\b|\b1[89]00(?:[\s.-]?\d){4,6}\b)/gu;

export function stripPhoneNumbers(text: string): string {
  return text.replace(PHONE_NUMBER_RE, " ");
}

export function extractVietnameseHotlines(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(PHONE_NUMBER_RE)) {
    const digits = m[0].replace(/\D/gu, "").replace(/^84/u, "0");
    const isValidVn =
      /^(?:0(?:2\d{8,9}|(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9[0-9])\d{7})|1[89]00\d{4,6})$/u.test(digits);
    if (!isValidVn || seen.has(digits)) continue;
    seen.add(digits);
    if (/^1[89]00\d{4}$/u.test(digits)) found.push(`${digits.slice(0, 4)}.${digits.slice(4)}`);
    else if (/^0\d{9}$/u.test(digits)) found.push(`${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`);
    else found.push(m[0].trim().replace(/\s+/gu, "."));
  }
  return found.slice(0, 6);
}

export type ParsedPriceRange = {
  minVnd: number;
  maxVnd: number;
  samplesVnd: number[];
};

/**
 * Parses Vietnamese single-ticket VND prices from text or table cells.
 * Strips phone numbers first so `0917.898.898` or `1900.938` is never mistaken for VND.
 * By default requires a currency indicator (`đ`, `vnđ`, `vnd`, `₫`, `k`) unless `allowBareThousands`
 * is true (used inside explicit price columns of structured tables).
 */
export function extractVndPrices(
  text: string,
  options?: {
    allowBareThousands?: boolean;
    minVnd?: number;
    maxVnd?: number;
    excludeDoubleCabin?: boolean;
  },
): ParsedPriceRange | null {
  const minBound = options?.minVnd ?? 80_000;
  const maxBound = options?.maxVnd ?? 3_500_000;
  let cleaned = stripPhoneNumbers(text);
  if (options?.excludeDoubleCabin) {
    // Strip explicit double-cabin pair prices (e.g. "Cabin đôi: 550.000đ/khoang" or prose line solely for cabin đôi)
    // when computing per-person fares.
    const folded = foldVietnamese(cleaned);
    if (
      (folded.includes("cabin doi") || folded.includes("phong doi"))
      && !folded.includes("cabin don")
      && !folded.includes("giuong nam")
      && !folded.includes("don ")
    ) {
      return null;
    }
    cleaned = cleaned
      .replace(/(?:cabin|phòng)\s*[đd][oô]i[^|.;]*?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{3})?\s*(?:vnđ|vnd|đ|₫|k)?(?:\s*\/\s*(?:khoang|phòng|cabin|vé))?/giu, " ")
      .replace(/(?:\/\s*|(?<!\p{L}))[đd][oô]i\s*:?\s*\d{2,4}(?:[.,]\d{3})*\s*(?:vnđ|vnd|đ|₫|k)?/giu, " ");
  }

  const samples: number[] = [];

  // 1. Explicit VND amounts: 250.000đ, 1.350.000 VNĐ, 300000 ₫, 550,000đ
  // Note: do NOT use ASCII `\b` after `đ`/`₫` because non-ASCII symbols never satisfy JS `\b`.
  for (const m of cleaned.matchAll(/\b(\d{1,2}[.,]\d{3}[.,]\d{3}|\d{3}[.,]\d{3}|\d{6,7})\s*(?:vnđ|vnd|đ|₫)(?!\p{L})/giu)) {
    const val = Number.parseInt(m[1]!.replace(/[.,]/gu, ""), 10);
    if (Number.isFinite(val) && val >= minBound && val <= maxBound) {
      samples.push(val);
    }
  }

  // 2. Shorthand "k" amounts: 250k, 350k
  for (const m of cleaned.matchAll(/\b(\d{2,4})\s*k(?!\p{L})/giu)) {
    const val = Number.parseInt(m[1]!, 10) * 1000;
    if (Number.isFinite(val) && val >= minBound && val <= maxBound) {
      samples.push(val);
    }
  }

  // 3. Bare grouped thousands inside an explicit price column (e.g. "1.350.000 – 1.580.000")
  if (options?.allowBareThousands) {
    for (const m of cleaned.matchAll(/\b(\d{1,2}[.,]\d{3}[.,]\d{3}|\d{3}[.,]\d{3})(?!\d)/gu)) {
      const val = Number.parseInt(m[1]!.replace(/[.,]/gu, ""), 10);
      if (Number.isFinite(val) && val >= minBound && val <= maxBound) {
        samples.push(val);
      }
    }
  }

  if (samples.length === 0) return null;
  const unique = [...new Set(samples)].sort((a, b) => a - b);
  return {
    minVnd: unique[0]!,
    maxVnd: unique[unique.length - 1]!,
    samplesVnd: unique,
  };
}

/**
 * Extracts normalized 24h departure clocks (`HH:MM`) from Vietnamese strings such as
 * `07h00`, `20:30`, `6h00 sáng`, `17h00 chiều`, `19h00 tối`.
 */
export function extractDepartureClocks(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const m of text.matchAll(/\b([01]?\d|2[0-3])\s*[:hH]\s*([0-5]\d)\b(?:\s*(sáng|trưa|chiều|tối|đêm))?/giu)) {
    // Ignore durations written like "8h15'" or "15h 05p"
    const afterIndex = (m.index ?? 0) + m[0].length;
    const trailing = text.slice(afterIndex, afterIndex + 3);
    if (/^['’p]/iu.test(trailing)) continue;

    let hour = Number.parseInt(m[1]!, 10);
    const minute = Number.parseInt(m[2]!, 10);
    const period = m[3]?.toLowerCase();
    if (period && (period === "chiều" || period === "tối") && hour >= 1 && hour <= 11) {
      hour += 12;
    }
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) continue;
    const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    if (seen.has(clock)) continue;
    seen.add(clock);
    found.push(clock);
  }

  return found.sort();
}

/**
 * Extracts travel duration in minutes from Vietnamese text like:
 * `6,5 - 7 tiếng`, `8h15'`, `15h 05p`, `31 giờ 15 phút`, `15 – 17 tiếng`.
 */
export function extractDurationMinutes(text: string): { minMinutes: number; maxMinutes: number } | null {
  const candidates: number[] = [];

  // Pattern A: "31 giờ 15 phút" / "15h 05p" / "8h15'"
  for (const m of text.matchAll(/\b(\d{1,2})\s*(?:giờ|tiếng|h)\s*(\d{1,2})\s*(?:phút|p|['’])/giu)) {
    const h = Number.parseInt(m[1]!, 10);
    const min = Number.parseInt(m[2]!, 10);
    if (h >= 1 && h <= 48 && min >= 0 && min < 60) {
      candidates.push(h * 60 + min);
    }
  }

  // Pattern B: range "6,5 - 7 tiếng" / "15 – 17 tiếng" / "7 - 8 giờ"
  for (const m of text.matchAll(/\b(\d{1,2}(?:[.,]\d)?)\s*(?:-|–|—|đến|tới)\s*(\d{1,2}(?:[.,]\d)?)\s*(?:tiếng|giờ)\b/giu)) {
    const a = Number.parseFloat(m[1]!.replace(",", "."));
    const b = Number.parseFloat(m[2]!.replace(",", "."));
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 1 && b <= 48 && a <= b) {
      candidates.push(Math.round(a * 60), Math.round(b * 60));
    }
  }

  // Pattern C: single "17 giờ" / "10 tiếng"
  if (candidates.length === 0) {
    for (const m of text.matchAll(/\b(\d{1,2}(?:[.,]\d)?)\s*(?:tiếng|giờ)\b/giu)) {
      const h = Number.parseFloat(m[1]!.replace(",", "."));
      if (Number.isFinite(h) && h >= 1 && h <= 48) {
        candidates.push(Math.round(h * 60));
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a - b);
  return {
    minMinutes: candidates[0]!,
    maxMinutes: candidates[candidates.length - 1]!,
  };
}

export function extractKmDistance(text: string): number | null {
  const m = text.match(/(?:~|khoảng\s*)?(\d{1,2}[.,]\d{3}|\d{2,4}(?:[.,]\d{1,3})?)\s*km\b/iu);
  if (!m?.[1]) return null;
  const raw = m[1];
  // Distinguish "1.726 km" (thousands separator) from "115,775 km" (Vietnamese decimal comma)
  let value: number;
  if (/^\d{1,2}\.\d{3}$/u.test(raw)) {
    value = Number.parseInt(raw.replace(".", ""), 10);
  } else {
    value = Number.parseFloat(raw.replace(",", "."));
  }
  return Number.isFinite(value) && value >= 0 && value <= 4000 ? Math.round(value) : null;
}

export function extractVehicleTypes(text: string): string[] {
  const folded = foldVietnamese(text);
  const found: string[] = [];
  if (/\bgiuong nam\b/u.test(folded)) found.push("Giường nằm");
  if (/\bcabin\b|cung dien|phong rieng|khach san di dong/u.test(folded)) found.push("Cabin VIP");
  if (/\blimousine\b/u.test(folded)) found.push("Limousine");
  return found;
}

export function extractTrainCodes(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/\b((?:SE|NA|HP|LP|SP|QB|HD)\d{1,2})\b/gu)) {
    const code = m[1]!;
    if (seen.has(code)) continue;
    seen.add(code);
    found.push(code);
  }
  return found;
}

/** Great-circle Haversine distance in kilometers (zero external routing API). */
export function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat
    + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * sinLon * sinLon;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
