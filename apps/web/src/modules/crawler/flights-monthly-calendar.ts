import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import {
  FLIGHT_ON_DEMAND_MAX_MONTHS_AHEAD,
  crawledMonthlyCalendarSchema,
  type CrawledDateFloor,
  type CrawledMonthlyCalendar,
} from "./flights-contract";

const AIRLINE_CODE_TO_NAME: Record<string, string> = {
  VJ: "Vietjet Air",
  VN: "Vietnam Airlines",
  VU: "Vietravel Airlines",
  QH: "Bamboo Airways",
  BL: "Pacific Airlines",
  "9G": "Sun PhuQuoc Airways",
};

const AIRPORT_CITY_LABELS: Record<string, string> = {
  HAN: "Hà Nội (HAN)",
  SGN: "Hồ Chí Minh (SGN)",
  DAD: "Đà Nẵng (DAD)",
  VII: "Vinh (VII)",
  HUI: "Huế (HUI)",
  CXR: "Nha Trang (CXR)",
  DLI: "Đà Lạt (DLI)",
  VCA: "Cần Thơ (VCA)",
  PQC: "Phú Quốc (PQC)",
};

export function mapBestPriceAirlineCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  return AIRLINE_CODE_TO_NAME[normalized] ?? normalized;
}

export function buildBestPriceMonthlyCalendarUrl(
  originCode: string,
  destinationCode: string,
  yearMonth: string,
): string {
  const from = originCode.trim().toUpperCase();
  const to = destinationCode.trim().toUpperCase();
  const [yyyy, mm] = yearMonth.split("-");
  const qs = new URLSearchParams({
    Type: "oneway",
    From: AIRPORT_CITY_LABELS[from] ?? from,
    To: AIRPORT_CITY_LABELS[to] ?? to,
    From_Code: from,
    To_Code: to,
    Depart: `01/${mm}/${yyyy}`,
    Return: "",
    ADT: "1",
    CHD: "0",
    INF: "0",
    is_domistic: "1",
  });
  return `https://www.bestprice.vn/ajax-get-flight-cheapest.html?${qs.toString()}`;
}

export function isYearMonthWithinOnDemandWindow(
  yearMonth: string,
  now: Date = new Date(),
  maxMonthsAhead: number = FLIGHT_ON_DEMAND_MAX_MONTHS_AHEAD,
): boolean {
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(yearMonth)) return false;
  const vnToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
  }).format(now);
  const [curY, curM] = vnToday.split("-").map(Number) as [number, number];
  const [reqY, reqM] = yearMonth.split("-").map(Number) as [number, number];
  const diffMonths = (reqY - curY) * 12 + (reqM - curM);
  return diffMonths >= 0 && diffMonths <= maxMonthsAhead;
}

/**
 * Parses BestPrice's public monthly calendar JSON (`data_depart`) into validated daily base-fare floors.
 * Explicitly keeps `taxesIncluded: false` so tax-excluded base fares are NEVER confused with all-in totals.
 */
export function parseBestPriceMonthlyCalendarJson(
  payload: unknown,
  yearMonth: string,
  fetchedAt: string,
): CrawledMonthlyCalendar | null {
  if (!payload || typeof payload !== "object") return null;
  const rawDepart = (payload as Record<string, unknown>).data_depart;
  if (!rawDepart || typeof rawDepart !== "object" || Array.isArray(rawDepart)) return null;

  const byDate = new Map<string, CrawledDateFloor>();
  for (const entry of Object.values(rawDepart as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const rawDate = typeof rec.Date === "string" ? rec.Date.trim() : "";
    const dateMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(rawDate);
    if (!dateMatch) continue;
    const isoDate = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
    if (!isoDate.startsWith(`${yearMonth}-`)) continue;

    const rawPrice =
      typeof rec.price_last === "number"
        ? rec.price_last
        : typeof rec.price_last === "string"
          ? Number(rec.price_last.replace(/[^\d]/gu, ""))
          : Number.NaN;
    if (!Number.isInteger(rawPrice) || rawPrice < 50_000 || rawPrice > 20_000_000) continue;

    const airline = mapBestPriceAirlineCode(rec.Airline);
    const rawFlight = typeof rec.FlightNumber === "string" ? rec.FlightNumber.replace(/[^A-Za-z0-9-]/gu, "").trim() : "";
    const flightNumber = rawFlight.length >= 2 && rawFlight.length <= 24 ? rawFlight : null;
    const isMonthLowest = rec.is_price_min === 1 || rec.is_price_min === "1" || rec.is_price_min === true;

    const existing = byDate.get(isoDate);
    if (!existing || rawPrice < existing.baseFareVnd) {
      byDate.set(isoDate, {
        date: isoDate,
        baseFareVnd: rawPrice,
        airline,
        flightNumber,
        isMonthLowest: isMonthLowest || undefined,
        taxesIncluded: false,
      });
    }
  }

  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (days.length === 0) return null;

  return crawledMonthlyCalendarSchema.parse({
    yearMonth,
    days,
    fetchedAt,
  });
}

export async function fetchBestPriceMonthlyCalendar(options: {
  fetcher: PoliteFetcher;
  originCode: string;
  destinationCode: string;
  yearMonth: string;
  now?: () => Date;
}): Promise<{ calendar: CrawledMonthlyCalendar; sourceUrl: string } | null> {
  const sourceUrl = buildBestPriceMonthlyCalendarUrl(
    options.originCode,
    options.destinationCode,
    options.yearMonth,
  );
  const res = await options.fetcher.fetchJson<unknown>(sourceUrl);
  if (res.status !== "OK") return null;
  const fetchedAt = (options.now ?? (() => new Date()))().toISOString();
  const calendar = parseBestPriceMonthlyCalendarJson(res.data, options.yearMonth, fetchedAt);
  if (!calendar) return null;
  return { calendar, sourceUrl };
}
