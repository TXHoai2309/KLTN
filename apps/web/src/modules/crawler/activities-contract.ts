import { z } from "zod";
import { crawlerSourceAuditRowSchema } from "./crawler-contract";
import { crawledCoordinateSourceSchema } from "./crawler-geocoder";
import { HA_GIANG_CLUSTER_IDS } from "./ha-giang-clusters";

export const CRAWLED_ACTIVITY_KINDS = [
  "VIEWPOINT",
  "MARKET",
  "VILLAGE",
  "NATURE",
  "CULTURE",
] as const;
export type CrawledActivityKind = (typeof CRAWLED_ACTIVITY_KINDS)[number];

export const crawledActivityItemSchema = z.object({
  /** Stable non-Google identifier (`crawled:activity:<cluster>:<slug>`, <= 96 chars). */
  itemKey: z.string().min(3).max(96),
  name: z.string().min(2).max(120),
  kind: z.enum(CRAWLED_ACTIVITY_KINDS),
  clusterId: z.enum(HA_GIANG_CLUSTER_IDS),
  clusterName: z.string().min(1).max(80),
  address: z.string().min(1).max(240).nullable(),
  openingHours: z.string().min(2).max(80).nullable().default(null),
  marketSchedule: z.string().min(2).max(120).nullable().default(null),
  ticketPrice: z.string().min(2).max(120).nullable().default(null),
  highlight: z.string().min(1).max(200).nullable(),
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
export type CrawledActivityItem = z.infer<typeof crawledActivityItemSchema>;

export const crawledActivitiesCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(10),
  items: z.array(crawledActivityItemSchema).min(1).max(500),
  sources: z.array(crawlerSourceAuditRowSchema).default([]),
});
export type CrawledActivitiesCatalog = z.infer<typeof crawledActivitiesCatalogSchema>;

export function activityItemExclusionKey(clusterId: string, name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 54);
  return `crawled:activity:${clusterId}:${slug || "spot"}`.slice(0, 96);
}
