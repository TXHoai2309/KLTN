import { z } from "zod";
import { destinationInputSchema } from "./destination-contract";
import { bestMonthsSchema } from "./best-months";
import { mediaFields } from "./destination-media-contract";
import { destinationInterestsSchema } from "./destination-interests";
import { scheduleRulesSchema, timeWindowsSchema } from "./destination-visit-timing";
import {
  publicHttpsUrl,
  referenceId,
} from "../content-profile/content-profile-contract";

const source = z
  .object({
    id: referenceId.optional(),
    title: z.string().trim().min(1, "Nhập tên nguồn.").max(300),
    url: z.string().trim().pipe(publicHttpsUrl),
  })
  .strict();
const fields = {
  name: destinationInputSchema.shape.name,
  description: destinationInputSchema.shape.description,
  // Explore "loại hình": several of the five interests; the service derives `category` from them.
  interests: destinationInterestsSchema,
  googleMapsUrl: z
    .string()
    .trim()
    .max(2000)
    .min(1, "Dán liên kết Google Maps chứa tọa độ điểm."),
  address: z.string().trim().max(1000).nullable(),
  suggestedDurationMinutes:
    destinationInputSchema.shape.suggestedDurationMinutes,
  minimumDurationMinutes: destinationInputSchema.shape.minimumDurationMinutes,
  isOutdoor: z.boolean(),
  bestMonths: bestMonthsSchema,
  isMountainPass: z.boolean(),
  // L4: editorial visit guidance shown to the chat assistant; null clears it.
  bestVisitTime: z.string().trim().max(2000).nullable(),
  visitNotes: z.string().trim().max(4000).nullable(),
  openingDays: destinationInputSchema.shape.openingDays,
  // ADR-71: each list is replaced as a whole when sent.
  timeWindows: timeWindowsSchema,
  scheduleRules: scheduleRulesSchema,
  sources: z
    .array(source)
    .max(30)
    .superRefine((sources, ctx) => {
      const ids = sources.flatMap((s) => (s.id ? [s.id] : []));
      if (new Set(ids).size !== ids.length)
        ctx.addIssue({ code: "custom", message: "Nguồn bị lặp ID." });
    }),
  removedSourceIds: z.array(referenceId).max(30),
};
export const destinationV3CreateSchema = z
  .object(fields)
  .partial()
  .required({
    name: true,
    description: true,
    interests: true,
    googleMapsUrl: true,
  })
  .extend({ formVersion: z.literal("V3") })
  .strict();
export const destinationV3PatchSchema = z
  .object(fields)
  .partial()
  .extend({
    ...mediaFields,
    formVersion: z.literal("V3"),
    expectedUpdatedAt: z.iso.datetime().optional(),
  })
  .strict();
export type DestinationV3Input = z.infer<typeof destinationV3PatchSchema>;
