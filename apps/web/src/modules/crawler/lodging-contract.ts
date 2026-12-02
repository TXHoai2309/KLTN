import { z } from "zod";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import { crawledCoordinateSourceSchema } from "./crawler-geocoder";
import { haGiangClusterIdSchema, type HaGiangClusterId } from "./ha-giang-clusters";

export const CRAWLED_LODGING_KINDS = ["HOMESTAY", "HOTEL", "GUESTHOUSE"] as const;
export type CrawledLodgingKind = (typeof CRAWLED_LODGING_KINDS)[number];

export const crawledLodgingItemSchema = z.object({
  itemKey: z.string().min(1).max(160),
  name: z.string().trim().min(2).max(120),
  kind: z.enum(CRAWLED_LODGING_KINDS),
  clusterId: haGiangClusterIdSchema,
  clusterName: z.string().trim().min(2).max(80),
  address: z.string().trim().max(260).nullable(),
  phone: z.string().trim().max(40).nullable(),
  checkInOut: z.string().trim().max(80).nullable().optional(),
  roomSummary: z.string().trim().max(160).nullable(),
  minVndPerNight: z.number().int().min(50_000).max(15_000_000).nullable(),
  maxVndPerNight: z.number().int().min(50_000).max(15_000_000).nullable(),
  latitude: z.number().finite().min(22.0).max(23.5),
  longitude: z.number().finite().min(104.2).max(105.7),
  googlePlaceId: z.string().min(4).max(300).nullable().optional(),
  googleMapsUrl: z.string().url().max(1000).nullable().optional(),
  coordinateSource: crawledCoordinateSourceSchema.nullable().optional(),
  geocodedAt: z.string().datetime().nullable().optional(),
  sourceKey: z.string().min(1).max(128),
  sourceUrl: z.string().url(),
  fetchedAt: z.string().datetime(),
  carriedForward: z.boolean().optional(),
}).strict().refine(
  d => d.minVndPerNight == null || d.maxVndPerNight == null || d.minVndPerNight <= d.maxVndPerNight,
  { message: "minVndPerNight must be <= maxVndPerNight" },
);
export type CrawledLodgingItem = z.infer<typeof crawledLodgingItemSchema>;

export const crawledLodgingCatalogSchema = z.object({
  schemaVersion: z.literal("1.0"),
  generatedAt: z.string().datetime(),
  items: z.array(crawledLodgingItemSchema).min(1).max(600),
}).strict();
export type CrawledLodgingCatalog = z.infer<typeof crawledLodgingCatalogSchema>;

export function lodgingItemExclusionKey(clusterId: HaGiangClusterId, name: string): string {
  return `lodging:${clusterId}:${foldVietnamese(name).replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 80)}`;
}
