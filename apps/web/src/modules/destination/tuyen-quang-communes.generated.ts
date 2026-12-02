import { z } from "zod";
import { communeSchema, type Commune } from "./address-contract";
import rawData from "./tuyen-quang-communes.generated.json";

export const adminUnitsSnapshotSchema = z.object({
  schemaVersion: z.literal("1.0"),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  provinceCode: z.literal("08"),
  provinceName: z.string().min(2).max(120),
  communes: z.array(communeSchema).min(1).max(500),
}).strict();

export type AdminUnitsSnapshot = z.infer<typeof adminUnitsSnapshotSchema>;

export const STATIC_PROVINCE_08_SNAPSHOT = rawData as unknown as AdminUnitsSnapshot;
export const STATIC_PROVINCE_08_COMMUNES: readonly Commune[] = STATIC_PROVINCE_08_SNAPSHOT.communes;
