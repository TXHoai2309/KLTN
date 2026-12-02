import { z } from "zod";
import { crawlerSourceAuditRowSchema } from "./crawler-contract";
import { crawledCoordinateSourceSchema } from "./crawler-geocoder";
import { HA_GIANG_CLUSTER_IDS } from "./ha-giang-clusters";

export const CRAWLED_RENTAL_KINDS = ["MOTORBIKE", "CAR", "EASY_RIDER"] as const;
export type CrawledRentalKind = (typeof CRAWLED_RENTAL_KINDS)[number];

export const crawledRentalItemSchema = z.object({
  /** Stable non-Google identifier (`crawled:rental:<cluster>:<slug>`, <= 96 chars). */
  itemKey: z.string().min(3).max(96),
  name: z.string().min(2).max(120),
  kind: z.enum(CRAWLED_RENTAL_KINDS),
  clusterId: z.enum(HA_GIANG_CLUSTER_IDS),
  clusterName: z.string().min(1).max(80),
  address: z.string().min(1).max(240).nullable(),
  phone: z.string().min(6).max(40).nullable(),
  openingHours: z.string().min(2).max(80).nullable().default(null),
  minVndPerDay: z.number().int().min(100_000).max(10_000_000).nullable(),
  maxVndPerDay: z.number().int().min(100_000).max(10_000_000).nullable(),
  vehicleModels: z.array(z.string().min(1).max(60)).max(6),
  earlyRestFree: z.boolean().default(false),
  busStationDelivery: z.boolean().default(false),
  latitude: z.number().min(22.0).max(23.5),
  longitude: z.number().min(104.2).max(105.7),
  googlePlaceId: z.string().min(4).max(300).nullable().optional(),
  googleMapsUrl: z.string().url().max(1000).nullable().optional(),
  coordinateSource: crawledCoordinateSourceSchema.nullable().optional(),
  geocodedAt: z.string().datetime().nullable().optional(),
  sourceKey: z.string().min(1).max(120),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().min(10),
});
export type CrawledRentalItem = z.infer<typeof crawledRentalItemSchema>;

export const crawledRentalsCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(10),
  items: z.array(crawledRentalItemSchema).min(1).max(200),
  sources: z.array(crawlerSourceAuditRowSchema).default([]),
});
export type CrawledRentalsCatalog = z.infer<typeof crawledRentalsCatalogSchema>;

export function rentalItemExclusionKey(clusterId: string, name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 56);
  return `crawled:rental:${clusterId}:${slug || "shop"}`.slice(0, 96);
}
