import { z } from "zod";
import { crawlerSourceAuditRowSchema } from "./crawler-contract";
import { crawledCoordinateSourceSchema } from "./crawler-geocoder";
import { HA_GIANG_CLUSTER_IDS } from "./ha-giang-clusters";

export const CRAWLED_DINING_KINDS = ["RESTAURANT", "CAFE", "NIGHT_MARKET"] as const;
export type CrawledDiningKind = (typeof CRAWLED_DINING_KINDS)[number];

export const crawledDiningItemSchema = z.object({
  /** Stable non-Google identifier (`crawled:dining:<cluster>:<slug>`, <= 96 chars for mealPin compatibility). */
  itemKey: z.string().min(3).max(96),
  name: z.string().min(2).max(120),
  kind: z.enum(CRAWLED_DINING_KINDS),
  clusterId: z.enum(HA_GIANG_CLUSTER_IDS),
  clusterName: z.string().min(1).max(80),
  address: z.string().min(1).max(240).nullable(),
  phone: z.string().min(6).max(40).nullable(),
  openingHours: z.string().min(2).max(80).nullable().default(null),
  specialties: z.array(z.string().min(1).max(60)).max(6),
  minVndPerMeal: z.number().int().min(15_000).max(2_000_000).nullable(),
  maxVndPerMeal: z.number().int().min(15_000).max(2_000_000).nullable(),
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
export type CrawledDiningItem = z.infer<typeof crawledDiningItemSchema>;

export const crawledDiningCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(10),
  items: z.array(crawledDiningItemSchema).min(1).max(600),
  sources: z.array(crawlerSourceAuditRowSchema).default([]),
});
export type CrawledDiningCatalog = z.infer<typeof crawledDiningCatalogSchema>;

export function diningItemExclusionKey(clusterId: string, name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 58);
  return `crawled:dining:${clusterId}:${slug || "venue"}`.slice(0, 96);
}
