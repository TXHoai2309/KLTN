import { z } from "zod";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { companionIdSchema } from "./companion-contract";

export const COMPANION_SHARE_MODES = ["ONE_HOUR", "END_OF_DAY", "TRIP_END"] as const;
export type CompanionShareModeValue = (typeof COMPANION_SHARE_MODES)[number];

export const COMPANION_SHARE_MODE_LABELS: Record<CompanionShareModeValue, string> = {
  ONE_HOUR: "1 giờ",
  END_OF_DAY: "Hết hôm nay",
  TRIP_END: "Hết chuyến",
};

export const COMPANION_SOS_CATEGORIES = [
  "FLAT_TIRE",
  "OUT_OF_FUEL",
  "LOST",
  "WEATHER",
  "MEDICAL",
  "OTHER",
] as const;
export type CompanionSosCategoryValue = (typeof COMPANION_SOS_CATEGORIES)[number];

export const COMPANION_SOS_CATEGORY_LABELS: Record<CompanionSosCategoryValue, string> = {
  FLAT_TIRE: "Thủng lốp / hỏng xe",
  OUT_OF_FUEL: "Hết xăng",
  LOST: "Lạc đoàn / lạc đường",
  WEATHER: "Mưa lớn / sương mù không đi tiếp được",
  MEDICAL: "Cần hỗ trợ y tế",
  OTHER: "Sự cố khác",
};

export const STRAGGLER_DISTANCE_THRESHOLD_KM = 5;
export const STRAGGLER_FRESHNESS_MAX_MINUTES = 15;
export const STRAGGLER_NOTIFY_COOLDOWN_MINUTES = 15;

export const companionLocationUpsertSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(50_000).optional().nullable(),
  source: z.enum(["GPS", "MANUAL"]),
  shareMode: z.enum(COMPANION_SHARE_MODES).default("END_OF_DAY"),
}).strict();

export const companionBeaconCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("RALLY_POINT"),
    title: z.string().trim().min(2).max(160),
    note: z.string().trim().max(1000).optional().nullable(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    meetAt: z.iso.datetime().optional().nullable(),
  }).strict(),
  z.object({
    kind: z.literal("SOS"),
    sosCategory: z.enum(COMPANION_SOS_CATEGORIES),
    note: z.string().trim().max(1000).optional().nullable(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    imageUrl: publicHttpsUrl.optional().nullable(),
  }).strict(),
]);

export const companionMemberLocationDtoSchema = z.object({
  userId: companionIdSchema,
  displayName: z.string(),
  avatarUrl: publicHttpsUrl.nullable(),
  relationship: z.enum(["HOST", "MEMBER"]),
  latitude: z.number(),
  longitude: z.number(),
  accuracyMeters: z.number().nullable(),
  source: z.enum(["GPS", "MANUAL"]),
  shareMode: z.enum(COMPANION_SHARE_MODES),
  freshness: z.enum(["ACTIVE", "AGING", "STALE"]),
  ageMinutes: z.number().int().min(0),
  expiresAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).strict();

export const companionStragglerAlertDtoSchema = z.object({
  distanceKm: z.number(),
  thresholdKm: z.number(),
  memberA: z.object({ userId: companionIdSchema, displayName: z.string() }).strict(),
  memberB: z.object({ userId: companionIdSchema, displayName: z.string() }).strict(),
}).strict();

export const companionBeaconDtoSchema = z.object({
  id: companionIdSchema,
  kind: z.enum(["RALLY_POINT", "SOS"]),
  status: z.enum(["ACTIVE", "RESOLVED"]),
  sosCategory: z.enum(COMPANION_SOS_CATEGORIES).nullable(),
  sosCategoryLabel: z.string().nullable(),
  title: z.string(),
  note: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
  meetAt: z.iso.datetime().nullable(),
  imageUrl: publicHttpsUrl.nullable(),
  createdBy: z.object({
    userId: companionIdSchema,
    displayName: z.string(),
    avatarUrl: publicHttpsUrl.nullable(),
  }).strict(),
  canResolve: z.boolean(),
  googleMapsUrl: z.string(),
  createdAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
}).strict();

export const companionLiveStateSchema = z.object({
  publicationId: companionIdSchema,
  tripStatus: z.enum(["UPCOMING", "ONGOING", "COMPLETED"]),
  canShareLive: z.boolean(),
  lockReason: z.enum(["COMPLETED", "CANCELED"]).nullable(),
  totalActiveParticipants: z.number().int().min(1),
  myLocation: companionMemberLocationDtoSchema.nullable(),
  memberLocations: z.array(companionMemberLocationDtoSchema),
  straggler: companionStragglerAlertDtoSchema.nullable(),
  activeRallyPoint: companionBeaconDtoSchema.nullable(),
  activeSos: z.array(companionBeaconDtoSchema),
}).strict();

export type CompanionLiveState = z.infer<typeof companionLiveStateSchema>;
export type CompanionMemberLocationDto = z.infer<typeof companionMemberLocationDtoSchema>;
export type CompanionBeaconDto = z.infer<typeof companionBeaconDtoSchema>;
