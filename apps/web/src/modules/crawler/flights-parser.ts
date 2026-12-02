import { decodeHtmlEntities, stripHtmlToText } from "../transit-crawler/html-parser";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import {
  flightCorridorItemKey,
  formatFlightDurationVi,
  type CrawledAirlineFare,
  type CrawledDailyFloor,
  type CrawledFlightCorridor,
  type FlightCorridorDefinition,
} from "./flights-contract";

const KNOWN_AIRLINES: readonly { pattern: RegExp; canonical: string }[] = [
  { pattern: /vietnam\s*airlines/iu, canonical: "Vietnam Airlines" },
  { pattern: /viet\s*jet/iu, canonical: "Vietjet Air" },
  { pattern: /bamboo\s*airways?/iu, canonical: "Bamboo Airways" },
  { pattern: /vietravel\s*airlines?/iu, canonical: "Vietravel Airlines" },
  { pattern: /pacific\s*airlines?/iu, canonical: "Pacific Airlines" },
  { pattern: /sun\s*phu\s*quoc\s*airways?/iu, canonical: "Sun PhuQuoc Airways" },
];

function canonicalAirlineName(raw: string): string | null {
  const cleaned = decodeHtmlEntities(stripHtmlToText(raw)).replace(/\s+/gu, " ").trim();
  for (const item of KNOWN_AIRLINES) {
    if (item.pattern.test(cleaned)) return item.canonical;
  }
  return null;
}

function parseVndNumber(raw: string, min: number, max: number): number | null {
  const cleaned = decodeHtmlEntities(stripHtmlToText(raw)).replace(/\s+/gu, " ");
  // Grab the lowest valid VND figure when a cell contains a range like "1.309.000 - 2.002.000"
  const values: number[] = [];
  for (const m of cleaned.matchAll(/\b([1-9]\d{0,1}(?:\.\d{3}){2}|\d{3}\.\d{3})\b/gu)) {
    const num = Number(m[1]!.replace(/\./gu, ""));
    if (Number.isInteger(num) && num >= min && num <= max) values.push(num);
  }
  if (!values.length) return null;
  return Math.min(...values);
}

function extractTableRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  for (const tr of tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)) {
    const cells = [...tr[1]!.matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/giu)].map(c =>
      decodeHtmlEntities(stripHtmlToText(c[1] ?? "")).replace(/\s+/gu, " ").trim(),
    );
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function parseDurationMinutes(text: string): { minutes: number; label: string } | null {
  const match = /(\d)\s*(?:giờ|tiếng)\s*(?:(\d{1,2})\s*phút)?/iu.exec(text);
  if (!match) {
    const minsOnly = /\b([4-9]\d|1[0-7]\d)\s*phút\b/iu.exec(text);
    if (!minsOnly) return null;
    const mins = Number(minsOnly[1]);
    return { minutes: mins, label: formatFlightDurationVi(mins) };
  }
  const h = Number(match[1]);
  const m = match[2] ? Number(match[2]) : 0;
  const total = h * 60 + m;
  if (total < 30 || total > 360) return null;
  return { minutes: total, label: formatFlightDurationVi(total) };
}

/**
 * Extracts per-airline all-in 1-way & round-trip fares from BestPrice static HTML tables.
 * Prefers the exact single-fare summary table (`Hãng hàng không | Giá vé một chiều | Giá vé khứ hồi`)
 * and falls back to the range table (`Giá vé một chiều (VNĐ) | Giá vé khứ hồi (VNĐ) | Hãng bay`) if needed.
 */
function extractAirlineFares(tables: string[]): CrawledAirlineFare[] {
  let exactFares: CrawledAirlineFare[] = [];
  let rangeFares: CrawledAirlineFare[] = [];

  for (const tableHtml of tables) {
    const rows = extractTableRows(tableHtml);
    if (rows.length < 2) continue;
    const headerFolded = foldVietnamese(rows[0]!.join(" | "));
    const hasOneWay = headerFolded.includes("mot chieu");
    const hasRoundTrip = headerFolded.includes("khu hoi");
    const hasAirline = headerFolded.includes("hang");
    if (!hasOneWay || !hasRoundTrip || !hasAirline) continue;

    // Identify column indexes from header
    let airlineCol = -1;
    let oneWayCol = -1;
    let roundTripCol = -1;
    rows[0]!.forEach((cell, idx) => {
      const f = foldVietnamese(cell);
      if (f.includes("hang")) airlineCol = idx;
      else if (f.includes("mot chieu")) oneWayCol = idx;
      else if (f.includes("khu hoi")) roundTripCol = idx;
    });
    if (airlineCol < 0 || oneWayCol < 0 || roundTripCol < 0) continue;

    const parsed: CrawledAirlineFare[] = [];
    let hasRanges = false;
    for (const row of rows.slice(1)) {
      const airline = canonicalAirlineName(row[airlineCol] ?? "");
      if (!airline) continue;
      const rawOneWay = row[oneWayCol] ?? "";
      const rawRoundTrip = row[roundTripCol] ?? "";
      if (rawOneWay.includes("-") || rawRoundTrip.includes("-")) hasRanges = true;
      const oneWayVnd = parseVndNumber(rawOneWay, 300_000, 20_000_000);
      const roundTripVnd = parseVndNumber(rawRoundTrip, 600_000, 40_000_000);
      if (oneWayVnd === null && roundTripVnd === null) continue;
      if (!parsed.some(item => item.airline === airline)) {
        parsed.push({
          airline,
          oneWayVnd,
          roundTripVnd,
          taxesIncluded: true,
        });
      }
    }
    if (parsed.length > 0) {
      if (!hasRanges && parsed.length >= exactFares.length) {
        exactFares = parsed;
      } else if (parsed.length > rangeFares.length) {
        rangeFares = parsed;
      }
    }
  }

  const chosen = exactFares.length > 0 ? exactFares : rangeFares;
  return chosen.sort((a, b) => {
    const aPrice = a.oneWayVnd ?? (a.roundTripVnd ? Math.round(a.roundTripVnd / 2) : Number.MAX_SAFE_INTEGER);
    const bPrice = b.oneWayVnd ?? (b.roundTripVnd ? Math.round(b.roundTripVnd / 2) : Number.MAX_SAFE_INTEGER);
    return aPrice - bPrice;
  });
}

/**
 * Extracts the monthly daily-floor calendar table (explicitly tax-excluded: "chưa gồm thuế phí").
 * NEVER used for budget/cost injection!
 */
function extractMonthlyCalendarFloors(tables: string[]): CrawledDailyFloor[] {
  for (const tableHtml of tables) {
    const folded = foldVietnamese(stripHtmlToText(tableHtml).slice(0, 200));
    if (!folded.includes("chu nhat") || !folded.includes("thu 2")) continue;

    const byDay = new Map<number, number>();
    for (const td of tableHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)) {
      const text = decodeHtmlEntities(stripHtmlToText(td[1] ?? "")).replace(/\s+/gu, " ").trim();
      // Matches patterns like "5 748 .000đ" or "3 1.008 .000đ" or "12 290.000đ"
      const m = /^(\d{1,2})\s+(\d(?:\.\d{3})?|\d{3})\s*\.\s*000\s*(?:đ|d)/iu.exec(text);
      if (!m) continue;
      const dayOfMonth = Number(m[1]);
      if (dayOfMonth < 1 || dayOfMonth > 31) continue;
      const baseThousands = Number(m[2]!.replace(/\./gu, ""));
      const baseFareVnd = baseThousands * 1000;
      if (baseFareVnd >= 50_000 && baseFareVnd <= 20_000_000) {
        const existing = byDay.get(dayOfMonth);
        if (existing === undefined || baseFareVnd < existing) {
          byDay.set(dayOfMonth, baseFareVnd);
        }
      }
    }

    if (byDay.size > 0) {
      return [...byDay.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([dayOfMonth, baseFareVnd]) => ({
          dayOfMonth,
          baseFareVnd,
          taxesIncluded: false as const,
        }));
    }
  }
  return [];
}

function extractRouteMetadata(tables: string[], fullText: string): {
  durationMinutes: number | null;
  durationText: string | null;
  distanceKm: number | null;
  dailyFrequency: string | null;
  earliestDepartWindow: string | null;
  latestDepartWindow: string | null;
} {
  let durationMinutes: number | null = null;
  let durationText: string | null = null;
  let distanceKm: number | null = null;
  let dailyFrequency: string | null = null;

  for (const tableHtml of tables) {
    const rows = extractTableRows(tableHtml);
    for (const row of rows) {
      if (row.length < 2) continue;
      const key = foldVietnamese(row[0]!);
      const val = row[1]!;
      if (key.includes("thoi gian bay") && !durationMinutes) {
        const parsed = parseDurationMinutes(val);
        if (parsed) {
          durationMinutes = parsed.minutes;
          durationText = val.slice(0, 60);
        }
      } else if (key.includes("khoang cach") && !distanceKm) {
        const kmMatch = /(\d{3,4})\s*km/iu.exec(val.replace(/[.,](?=\d{3}\b)/gu, ""));
        if (kmMatch) distanceKm = Number(kmMatch[1]);
      } else if (key.includes("tan suat") && !dailyFrequency) {
        if (val.length >= 2 && val.length <= 90) dailyFrequency = val;
      }
    }
  }

  if (!dailyFrequency) {
    const heroFreq = /TẦN\s+SUẤT\s+(\d{1,3}\s*chuyến\s*\/\s*ngày)/u.exec(fullText)
      ?? /tần\s*suất(?:\s+bay)?(?:\s+(?:khoảng|lên\s*tới|trung\s*bình))?\s+(\d{1,3}\s*chuyến\s*(?:\/\s*ngày|mỗi\s*ngày))/iu.exec(fullText);
    if (heroFreq?.[1]) {
      dailyFrequency = heroFreq[1].replace(/\s+/gu, " ").replace(/mỗi\s*ngày/iu, "/ngày").trim();
    }
  }

  // Extract explicit earliest/latest departure clocks ONLY when stated in text (never fabricated).
  // Use matchAll so FAQ question titles without clocks ("chuyến sớm nhất cất cánh lúc mấy giờ?") never shadow the answer right below.
  const normalizeClock = (raw: string | undefined) => {
    if (!raw) return null;
    const [h, m] = raw.toLowerCase().replace("h", ":").split(":");
    if (!h || !m) return null;
    const hh = Number(h);
    const mm = Number(m);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  };

  let earliestDepartWindow: string | null = null;
  for (const m of fullText.matchAll(/(?:chuyến(?:\s+bay)?\s*)?(?:sớm\s*nhất|đầu\s*tiên)[^?\n]{0,70}?\b([01]?\d[:h][0-5]\d)\b/giu)) {
    const clock = normalizeClock(m[1]);
    if (clock) {
      earliestDepartWindow = clock;
      break;
    }
  }

  let latestDepartWindow: string | null = null;
  for (const m of fullText.matchAll(/(?:chuyến(?:\s+bay)?\s*)?(?:muộn\s*nhất|cuối\s*cùng)[^?\n]{0,70}?\b([012]?\d[:h][0-5]\d)\b/giu)) {
    const clock = normalizeClock(m[1]);
    if (clock) {
      latestDepartWindow = clock;
      break;
    }
  }

  return {
    durationMinutes,
    durationText,
    distanceKm,
    dailyFrequency,
    earliestDepartWindow,
    latestDepartWindow,
  };
}

export function parseBestPriceFlightHtml(input: {
  html: string;
  corridor: FlightCorridorDefinition;
  sourceKey: string;
  sourceUrl: string;
  fetchedAt: string;
}): CrawledFlightCorridor | null {
  const noScript = input.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ");
  const tables = [...noScript.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/giu)].map(m => m[0]);
  if (tables.length === 0) return null;

  const airlineFares = extractAirlineFares(tables);
  if (airlineFares.length === 0) return null;

  const calendarDailyFloors = extractMonthlyCalendarFloors(tables);
  const embeddedMonthMatch =
    /<option\b[^>]*\bselected(?:=["']?selected["']?)?[^>]*>\s*Tháng\s+(\d{1,2})\s*\/\s*(20\d{2})\s*<\/option>/iu.exec(
      noScript,
    );
  const embeddedMonthlyCalendars =
    embeddedMonthMatch && calendarDailyFloors.length > 0
      ? (() => {
          const yyyy = embeddedMonthMatch[2]!;
          const mm = embeddedMonthMatch[1]!.padStart(2, "0");
          const yearMonth = `${yyyy}-${mm}`;
          const daysInMonth = new Date(Date.UTC(Number(yyyy), Number(mm), 0)).getUTCDate();
          const days = calendarDailyFloors
            .filter(f => f.dayOfMonth >= 1 && f.dayOfMonth <= daysInMonth)
            .map(f => ({
              date: `${yearMonth}-${String(f.dayOfMonth).padStart(2, "0")}`,
              baseFareVnd: f.baseFareVnd,
              taxesIncluded: false as const,
            }));
          return days.length > 0 ? [{ yearMonth, days, fetchedAt: input.fetchedAt }] : [];
        })()
      : [];
  const fullText = decodeHtmlEntities(stripHtmlToText(noScript));
  const meta = extractRouteMetadata(tables, fullText);

  const oneWayValues = airlineFares
    .map(f => f.oneWayVnd)
    .filter((v): v is number => v !== null);
  const roundTripValues = airlineFares
    .map(f => f.roundTripVnd)
    .filter((v): v is number => v !== null);

  const durationMinutes = meta.durationMinutes ?? input.corridor.defaultDurationMinutes;
  const durationText = meta.durationText ?? formatFlightDurationVi(durationMinutes);

  return {
    itemKey: flightCorridorItemKey(input.corridor.originCode),
    originCode: input.corridor.originCode,
    originCity: input.corridor.originCity,
    originAirportName: input.corridor.originAirportName,
    destinationCode: "HAN",
    durationMinutes,
    durationText,
    distanceKm: meta.distanceKm ?? input.corridor.defaultDistanceKm,
    dailyFrequency: meta.dailyFrequency,
    earliestDepartWindow: meta.earliestDepartWindow,
    latestDepartWindow: meta.latestDepartWindow,
    airlineFares,
    calendarDailyFloors,
    monthlyCalendars: embeddedMonthlyCalendars,
    calendarNote: "Giá sàn theo ngày trong tháng chưa gồm thuế phí — chỉ dùng tham khảo, không cộng vào ngân sách.",
    lowestAllInOneWayVnd: oneWayValues.length > 0 ? Math.min(...oneWayValues) : null,
    lowestAllInRoundTripVnd: roundTripValues.length > 0 ? Math.min(...roundTripValues) : null,
    sourceKey: input.sourceKey,
    sourceUrl: input.sourceUrl,
    fetchedAt: input.fetchedAt,
  };
}
