import { z } from "zod";
import { crawlerSourceAuditRowSchema } from "./crawler-contract";

export const FLIGHT_ORIGIN_CODES = ["SGN", "DAD", "VII", "HUI", "CXR", "DLI", "VCA", "PQC"] as const;
export type FlightOriginCode = (typeof FLIGHT_ORIGIN_CODES)[number];

export type FlightCorridorDefinition = {
  originCode: FlightOriginCode;
  originCity: string;
  originAirportName: string;
  destinationCode: "HAN";
  bestPriceSlug: string;
  defaultDurationMinutes: number;
  defaultDistanceKm: number;
};

export const FLIGHT_CORRIDORS: readonly FlightCorridorDefinition[] = [
  {
    originCode: "SGN",
    originCity: "TP.HCM",
    originAirportName: "Tân Sơn Nhất",
    destinationCode: "HAN",
    bestPriceSlug: "ho-chi-minh-di-ha-noi",
    defaultDurationMinutes: 130,
    defaultDistanceKm: 1700,
  },
  {
    originCode: "DAD",
    originCity: "Đà Nẵng",
    originAirportName: "Đà Nẵng",
    destinationCode: "HAN",
    bestPriceSlug: "da-nang-di-ha-noi",
    defaultDurationMinutes: 80,
    defaultDistanceKm: 626,
  },
  {
    originCode: "VII",
    originCity: "Vinh",
    originAirportName: "Vinh",
    destinationCode: "HAN",
    bestPriceSlug: "vinh-di-ha-noi",
    defaultDurationMinutes: 60,
    defaultDistanceKm: 300,
  },
  {
    originCode: "HUI",
    originCity: "Huế",
    originAirportName: "Phú Bài",
    destinationCode: "HAN",
    bestPriceSlug: "hue-di-ha-noi",
    defaultDurationMinutes: 80,
    defaultDistanceKm: 717,
  },
  {
    originCode: "CXR",
    originCity: "Nha Trang",
    originAirportName: "Cam Ranh",
    destinationCode: "HAN",
    bestPriceSlug: "nha-trang-di-ha-noi",
    defaultDurationMinutes: 115,
    defaultDistanceKm: 1280,
  },
  {
    originCode: "DLI",
    originCity: "Đà Lạt",
    originAirportName: "Liên Khương",
    destinationCode: "HAN",
    bestPriceSlug: "da-lat-di-ha-noi",
    defaultDurationMinutes: 115,
    defaultDistanceKm: 1480,
  },
  {
    originCode: "VCA",
    originCity: "Cần Thơ",
    originAirportName: "Cần Thơ",
    destinationCode: "HAN",
    bestPriceSlug: "can-tho-di-ha-noi",
    defaultDurationMinutes: 135,
    defaultDistanceKm: 1870,
  },
  {
    originCode: "PQC",
    originCity: "Phú Quốc",
    originAirportName: "Phú Quốc",
    destinationCode: "HAN",
    bestPriceSlug: "phu-quoc-di-ha-noi",
    defaultDurationMinutes: 125,
    defaultDistanceKm: 1237,
  },
] as const;

export const FLIGHT_CORRIDOR_MAP = new Map<FlightOriginCode, FlightCorridorDefinition>(
  FLIGHT_CORRIDORS.map(c => [c.originCode, c]),
);

export const crawledAirlineFareSchema = z.object({
  airline: z.string().min(1).max(80),
  oneWayVnd: z.number().int().min(300_000).max(20_000_000).nullable(),
  roundTripVnd: z.number().int().min(600_000).max(40_000_000).nullable(),
  taxesIncluded: z.literal(true),
});
export type CrawledAirlineFare = z.infer<typeof crawledAirlineFareSchema>;

export const crawledDailyFloorSchema = z.object({
  dayOfMonth: z.number().int().min(1).max(31),
  baseFareVnd: z.number().int().min(50_000).max(20_000_000),
  taxesIncluded: z.literal(false),
});
export type CrawledDailyFloor = z.infer<typeof crawledDailyFloorSchema>;

export const crawledDateFloorSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  baseFareVnd: z.number().int().min(50_000).max(20_000_000),
  airline: z.string().min(1).max(80).nullable().optional(),
  flightNumber: z.string().min(2).max(24).nullable().optional(),
  isMonthLowest: z.boolean().optional(),
  taxesIncluded: z.literal(false),
});
export type CrawledDateFloor = z.infer<typeof crawledDateFloorSchema>;

export const crawledMonthlyCalendarSchema = z.object({
  yearMonth: z.string().regex(/^\d{4}-\d{2}$/u),
  days: z.array(crawledDateFloorSchema).max(31),
  fetchedAt: z.string().min(10),
});
export type CrawledMonthlyCalendar = z.infer<typeof crawledMonthlyCalendarSchema>;

export const FLIGHT_PRE_CRAWL_DAYS = 60;
export const FLIGHT_MONTH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const FLIGHT_ON_DEMAND_MAX_MONTHS_AHEAD = 11;

export const crawledFlightCorridorSchema = z.object({
  itemKey: z.string().min(3).max(80),
  originCode: z.enum(FLIGHT_ORIGIN_CODES),
  originCity: z.string().min(1).max(80),
  originAirportName: z.string().min(1).max(80),
  destinationCode: z.literal("HAN"),
  durationMinutes: z.number().int().min(30).max(600),
  durationText: z.string().min(1).max(80),
  distanceKm: z.number().int().min(100).max(5000).nullable(),
  dailyFrequency: z.string().min(1).max(100).nullable(),
  earliestDepartWindow: z.string().min(1).max(32).nullable(),
  latestDepartWindow: z.string().min(1).max(32).nullable(),
  airlineFares: z.array(crawledAirlineFareSchema).min(1).max(12),
  calendarDailyFloors: z.array(crawledDailyFloorSchema).max(31),
  monthlyCalendars: z.array(crawledMonthlyCalendarSchema).max(12).default([]),
  calendarNote: z.string().min(1).max(160),
  lowestAllInOneWayVnd: z.number().int().min(300_000).max(20_000_000).nullable(),
  lowestAllInRoundTripVnd: z.number().int().min(600_000).max(40_000_000).nullable(),
  sourceKey: z.string().min(1).max(120),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().min(10),
});
export type CrawledFlightCorridor = z.infer<typeof crawledFlightCorridorSchema>;

export const crawledFlightsCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(10),
  corridors: z.array(crawledFlightCorridorSchema).min(1).max(20),
  sources: z.array(crawlerSourceAuditRowSchema).default([]),
});
export type CrawledFlightsCatalog = z.infer<typeof crawledFlightsCatalogSchema>;

export function flightCorridorItemKey(originCode: FlightOriginCode): string {
  return `flights:${originCode}-HAN`;
}

/**
 * Returns the distinct `YYYY-MM` months (in `Asia/Ho_Chi_Minh`) required to cover at least
 * `horizonDays` (default 60 days) starting from `now`.
 */
export function getPreCrawlMonths(now: Date = new Date(), horizonDays: number = FLIGHT_PRE_CRAWL_DAYS): string[] {
  const vnToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [y0, m0, d0] = vnToday.split("-").map(Number) as [number, number, number];
  const startUtc = Date.UTC(y0, m0 - 1, d0);
  const endUtc = startUtc + Math.max(1, horizonDays - 1) * 86_400_000;
  const endDate = new Date(endUtc);

  const months: string[] = [];
  let y = y0;
  let m = m0;
  const endY = endDate.getUTCFullYear();
  const endM = endDate.getUTCMonth() + 1;
  while (y < endY || (y === endY && m <= endM)) {
    months.push(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (months.length >= 6) break;
  }
  return months;
}

export function formatFlightDurationVi(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h <= 0) return `${m} phút`;
  return m > 0 ? `${h} giờ ${m} phút` : `${h} giờ`;
}
