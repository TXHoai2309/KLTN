import { z } from "zod";

export const TARGET_PROVINCE_IDS = [
  "ha-noi",
  "hai-phong",
  "thai-binh",
  "nghe-an",
  "da-nang",
  "ho-chi-minh",
] as const;

export type TargetProvinceId = (typeof TARGET_PROVINCE_IDS)[number];

export const targetProvinceIdSchema = z.enum(TARGET_PROVINCE_IDS);

export const crawledSourceEvidenceSchema = z.object({
  url: z.string().url(),
  title: z.string().trim().min(1).max(200).optional(),
  fetchedAt: z.string().datetime(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
  license: z.string().trim().max(80).optional(),
  evidenceQuote: z.string().trim().min(1).max(320),
}).strict();
export type CrawledSourceEvidence = z.infer<typeof crawledSourceEvidenceSchema>;

export const crawledDistrictSchema = z.object({
  name: z.string().trim().min(1).max(80),
  foldedName: z.string().trim().min(1).max(80),
}).strict();
export type CrawledDistrict = z.infer<typeof crawledDistrictSchema>;

export const crawledCoachOperatorSchema = z.object({
  name: z.string().trim().min(2).max(80),
  outboundClocks: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)).max(24),
  returnClocks: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)).max(24),
  vehicleTypes: z.array(z.string().trim().min(1).max(40)).max(6),
  minVnd: z.number().int().min(50_000).max(2_000_000).nullable(),
  maxVnd: z.number().int().min(50_000).max(2_000_000).nullable(),
  pickupSummary: z.string().trim().max(240).nullable(),
  hotline: z.string().trim().max(40).nullable(),
  sourceUrl: z.string().url(),
}).strict();
export type CrawledCoachOperator = z.infer<typeof crawledCoachOperatorSchema>;

export const crawledCoachCorridorSchema = z.object({
  provinceId: targetProvinceIdSchema,
  provinceName: z.string().trim().min(2).max(80),
  toHub: z.literal("TP Hà Giang"),
  directService: z.boolean(),
  distanceKm: z.number().int().min(50).max(2000).nullable(),
  minVnd: z.number().int().min(50_000).max(2_000_000).nullable(),
  maxVnd: z.number().int().min(50_000).max(2_000_000).nullable(),
  typicalDurationMinutes: z.number().int().min(120).max(1800).nullable(),
  departureClocksOutbound: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)).max(32),
  departureClocksReturn: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)).max(32),
  vehicleTypes: z.array(z.string().trim().min(1).max(40)).max(6),
  operators: z.array(crawledCoachOperatorSchema).max(16),
  sources: z.array(crawledSourceEvidenceSchema).min(1).max(12),
  crawledAt: z.string().datetime(),
}).strict().refine(
  data => data.minVnd == null || data.maxVnd == null || data.minVnd <= data.maxVnd,
  { message: "minVnd must be <= maxVnd" },
);
export type CrawledCoachCorridor = z.infer<typeof crawledCoachCorridorSchema>;

export const crawledRailStationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kmFromHaNoi: z.number().min(0).max(2500),
  address: z.string().trim().max(260),
  provinceHint: z.string().trim().max(80),
  sourceUrl: z.string().url(),
}).strict();
export type CrawledRailStation = z.infer<typeof crawledRailStationSchema>;

export const crawledRailTrainSchema = z.object({
  code: z.string().regex(/^(?:SE|NA|HP|LP|SP|QB|HD)\d{1,2}$/u),
  departTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u),
  arriveTime: z.string().trim().max(24).nullable(),
  durationMinutes: z.number().int().min(60).max(2880).nullable(),
}).strict();
export type CrawledRailTrain = z.infer<typeof crawledRailTrainSchema>;

export const crawledRailCorridorSchema = z.object({
  provinceId: targetProvinceIdSchema,
  stationName: z.string().trim().min(2).max(80),
  toStation: z.literal("Ga Hà Nội"),
  railDistanceKm: z.number().int().min(50).max(2000),
  minDurationMinutes: z.number().int().min(90).max(2880),
  maxDurationMinutes: z.number().int().min(90).max(2880),
  seatMinVnd: z.number().int().min(50_000).max(3_500_000).nullable(),
  seatMaxVnd: z.number().int().min(50_000).max(3_500_000).nullable(),
  sleeperMinVnd: z.number().int().min(50_000).max(3_500_000).nullable(),
  sleeperMaxVnd: z.number().int().min(50_000).max(3_500_000).nullable(),
  minVnd: z.number().int().min(50_000).max(3_500_000),
  maxVnd: z.number().int().min(50_000).max(3_500_000),
  trainCodes: z.array(z.string().regex(/^(?:SE|NA|HP|LP|SP|QB|HD)\d{1,2}$/u)).min(1).max(16),
  trains: z.array(crawledRailTrainSchema).max(16),
  sources: z.array(crawledSourceEvidenceSchema).min(1).max(8),
  crawledAt: z.string().datetime(),
}).strict().refine(
  data => data.minVnd <= data.maxVnd && data.minDurationMinutes <= data.maxDurationMinutes,
  { message: "min must be <= max" },
);
export type CrawledRailCorridor = z.infer<typeof crawledRailCorridorSchema>;

export const crawledProvinceDistrictsSchema = z.object({
  provinceId: targetProvinceIdSchema,
  provinceName: z.string().trim().min(2).max(80),
  districts: z.array(crawledDistrictSchema).min(1).max(60),
  source: crawledSourceEvidenceSchema,
}).strict();
export type CrawledProvinceDistricts = z.infer<typeof crawledProvinceDistrictsSchema>;

export const crawlAuditEntrySchema = z.object({
  url: z.string().url(),
  adapter: z.string().trim().min(1).max(60),
  status: z.enum(["OK", "NOT_MODIFIED", "BLOCKED_BY_POLICY", "ERROR"]),
  httpStatus: z.number().int().nullable(),
  fetchedAt: z.string().datetime(),
  contentHash: z.string().nullable(),
  detail: z.string().trim().max(240),
}).strict();
export type CrawlAuditEntry = z.infer<typeof crawlAuditEntrySchema>;

export const crawledTransitCatalogSchema = z.object({
  schemaVersion: z.literal("1.0"),
  generatedAt: z.string().datetime(),
  crawlerUserAgent: z.string().trim().min(1).max(160),
  provinces: z.array(crawledProvinceDistrictsSchema).length(TARGET_PROVINCE_IDS.length),
  coachCorridors: z.array(crawledCoachCorridorSchema).min(1).max(12),
  railStations: z.array(crawledRailStationSchema).min(1).max(200),
  railCorridors: z.array(crawledRailCorridorSchema).min(1).max(12),
  crawlAudit: z.object({
    totalSources: z.number().int().min(1),
    okCount: z.number().int().min(0),
    blockedCount: z.number().int().min(0),
    errorCount: z.number().int().min(0),
    entries: z.array(crawlAuditEntrySchema),
  }).strict(),
}).strict();
export type CrawledTransitCatalog = z.infer<typeof crawledTransitCatalogSchema>;
