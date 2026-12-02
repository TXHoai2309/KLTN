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

export function formatFlightDurationVi(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h <= 0) return `${m} phút`;
  return m > 0 ? `${h} giờ ${m} phút` : `${h} giờ`;
}
