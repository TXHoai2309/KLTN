import { z } from "zod";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";

export const crawledFuelItemSchema = z.object({
  itemKey: z.string().min(1).max(120),
  fuelName: z.string().trim().min(2).max(120),
  zone1VndPerLiter: z.number().int().min(10_000).max(60_000).nullable(),
  zone2VndPerLiter: z.number().int().min(10_000).max(60_000),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  sourceLabel: z.string().trim().min(1).max(120),
  sourceUrl: z.string().url(),
  isPetrol: z.boolean(),
}).strict();
export type CrawledFuelItem = z.infer<typeof crawledFuelItemSchema>;

export const crawledFuelCatalogSchema = z.object({
  schemaVersion: z.literal("1.0"),
  generatedAt: z.string().datetime(),
  primarySourceLabel: z.string().trim().min(1).max(120),
  items: z.array(crawledFuelItemSchema).min(1).max(20),
}).strict();
export type CrawledFuelCatalog = z.infer<typeof crawledFuelCatalogSchema>;

export function fuelItemExclusionKey(fuelName: string): string {
  return `fuel:${foldVietnamese(fuelName).replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "")}`;
}

/** Verified live 2026-12-02 fallback snapshot from Petrolimex Zone 2 (Hà Giang). */
export const STATIC_FUEL_CATALOG: CrawledFuelCatalog = {
  schemaVersion: "1.0",
  generatedAt: "2026-12-02T06:00:00.000Z",
  primarySourceLabel: "Petrolimex vùng 2",
  items: [
    {
      itemKey: fuelItemExclusionKey("Xăng E5 RON 92-II"),
      fuelName: "Xăng E5 RON 92-II",
      zone1VndPerLiter: 18390,
      zone2VndPerLiter: 18750,
      asOf: "2026-11-26",
      sourceLabel: "Petrolimex vùng 2",
      sourceUrl: "https://www.petrolimex.com.vn/",
      isPetrol: true,
    },
    {
      itemKey: fuelItemExclusionKey("Xăng E10 RON 95-III"),
      fuelName: "Xăng E10 RON 95-III",
      zone1VndPerLiter: 19050,
      zone2VndPerLiter: 19430,
      asOf: "2026-11-26",
      sourceLabel: "Petrolimex vùng 2",
      sourceUrl: "https://www.petrolimex.com.vn/",
      isPetrol: true,
    },
    {
      itemKey: fuelItemExclusionKey("Xăng E10 RON 95-V"),
      fuelName: "Xăng E10 RON 95-V",
      zone1VndPerLiter: 21050,
      zone2VndPerLiter: 21470,
      asOf: "2026-11-26",
      sourceLabel: "Petrolimex vùng 2",
      sourceUrl: "https://www.petrolimex.com.vn/",
      isPetrol: true,
    },
  ],
};
