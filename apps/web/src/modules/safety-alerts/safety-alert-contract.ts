import { z } from "zod";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";

export const ROAD_SAFETY_ALERT_CATEGORIES = [
  "LANDSLIDE",
  "ACCIDENT",
  "FOG",
  "ROADWORK",
  "WEATHER_HAZARD",
  "CLOSED",
  "CONGESTION",
  "OTHER",
] as const;

export type RoadSafetyAlertCategoryValue = (typeof ROAD_SAFETY_ALERT_CATEGORIES)[number];

export const ROAD_SAFETY_CATEGORY_LABELS: Record<RoadSafetyAlertCategoryValue, string> = {
  LANDSLIDE: "Sạt lở đất đá",
  ACCIDENT: "Tai nạn / sự cố",
  FOG: "Sương mù dày",
  ROADWORK: "Sửa đường / tắc đường",
  WEATHER_HAZARD: "Mưa lớn / ngập / trơn",
  CLOSED: "Đóng cửa / cấm đường",
  CONGESTION: "Ùn tắc cục bộ",
  OTHER: "Khác",
};

export const SAFETY_ALERT_DEFAULT_RADIUS_KM = 5;
// Loosened from 3 -> 30/hour for live testing & thesis demo; sliding 1-hour anti-spam check remains active.
export const SAFETY_ALERT_HOURLY_RATE_LIMIT = 30;
export const SAFETY_ALERT_COMMUNITY_RESOLVE_THRESHOLD = 1;
export const SAFETY_ALERT_MATCH_UPCOMING_DAYS = 7;
export const SAFETY_ALERT_STALE_HOURS = 24;

export const roadSafetyCategorySchema = z.enum(ROAD_SAFETY_ALERT_CATEGORIES);
export const roadSafetySeveritySchema = z.enum(["ADVISORY", "HIGH"]);
export const roadSafetyStatusSchema = z.enum(["ACTIVE", "RESOLVED", "HIDDEN_BY_ADMIN"]);
export const roadSafetyVoteKindSchema = z.enum(["STILL_ACTIVE", "RESOLVED", "REOPEN"]);
export const safetyAlertIdSchema = z.string().trim().min(1).max(64);

export const safetyAlertCreateSchema = z.object({
  category: roadSafetyCategorySchema,
  customTitle: z.string().trim().min(2).max(120).optional().nullable(),
  severity: roadSafetySeveritySchema.default("ADVISORY"),
  description: z.string().trim().max(1000).optional().default(""),
  latitude: z.number().min(21.5).max(24.0),
  longitude: z.number().min(103.5).max(106.5),
  destinationId: z.string().trim().min(1).max(64).optional().nullable(),
  radiusKm: z.number().min(0.5).max(20).default(SAFETY_ALERT_DEFAULT_RADIUS_KM),
  imageUrl: z
    .string({ error: "Vui lòng chụp hoặc chọn ảnh hiện trường trước khi gửi cảnh báo." })
    .trim()
    .min(1, "Vui lòng chụp hoặc chọn ảnh hiện trường trước khi gửi cảnh báo.")
    .pipe(publicHttpsUrl),
  publicationId: z.string().trim().min(1).max(64).optional().nullable(),
}).strict().superRefine((val, ctx) => {
  if (val.category === "OTHER" && !val.customTitle?.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["customTitle"],
      message: "Vui lòng nhập tiêu đề ngắn khi chọn mục Khác.",
    });
  }
});

export const safetyAlertListQuerySchema = z.object({
  category: roadSafetyCategorySchema.optional(),
  status: z.enum(["ACTIVE", "RESOLVED"]).default("ACTIVE"),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).default("60").transform(Number).pipe(z.number().int().min(1).max(100)),
}).strict();

export const safetyAlertVoteSchema = z.object({
  kind: roadSafetyVoteKindSchema,
  resolvedImageUrl: publicHttpsUrl.optional().nullable(),
}).strict().superRefine((val, ctx) => {
  if (val.kind === "RESOLVED" && !val.resolvedImageUrl) {
    ctx.addIssue({
      code: "custom",
      path: ["resolvedImageUrl"],
      message: "Vui lòng chụp hoặc chọn ảnh xác nhận đường đã thông.",
    });
  }
});

export const safetyAlertHideSchema = z.object({
  reason: z.string().trim().min(3).max(300),
}).strict();

export const safetyAlertRescueStatusSchema = z.object({
  contacted: z.boolean(),
  note: z.string().trim().max(300).optional().nullable(),
}).strict();

export const safetyAlertItemSchema = z.object({
  id: safetyAlertIdSchema,
  category: roadSafetyCategorySchema,
  categoryLabel: z.string(),
  customTitle: z.string().nullable(),
  severity: roadSafetySeveritySchema,
  status: roadSafetyStatusSchema,
  description: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  radiusKm: z.number(),
  destination: z.object({
    id: z.string(),
    name: z.string(),
    area: z.string(),
  }).nullable(),
  imageUrl: publicHttpsUrl.nullable(),
  reporterLabel: z.string(),
  confirmCount: z.number().int().min(1),
  resolveVoteCount: z.number().int().min(0),
  resolveThreshold: z.number().int().min(1),
  lastConfirmedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  resolvedByLabel: z.string().nullable(),
  resolvedImageUrl: publicHttpsUrl.nullable(),
  rescueContactedAt: z.iso.datetime().nullable(),
  rescueContactedByLabel: z.string().nullable(),
  rescueNote: z.string().nullable(),
  createdAt: z.iso.datetime(),
  viewerVotedStillActive: z.boolean(),
  viewerVotedResolved: z.boolean(),
  isAuthor: z.boolean(),
  isStale: z.boolean(),
  canInstantResolve: z.boolean(),
  canToggleRescueContacted: z.boolean(),
  canAdminHide: z.boolean(),
}).strict();

export const safetyAlertListResponseSchema = z.object({
  items: z.array(safetyAlertItemSchema),
  categoryCounts: z.record(roadSafetyCategorySchema, z.number().int().min(0)),
  totalActive: z.number().int().min(0),
  totalResolved: z.number().int().min(0),
}).strict();

export const tripMatchedSafetyAlertSchema = z.object({
  alert: safetyAlertItemSchema,
  matchedStopNames: z.array(z.string()),
  nearestDistanceKm: z.number().nullable(),
}).strict();

export const tripMatchedSafetyAlertsResponseSchema = z.object({
  tripId: z.string(),
  matches: z.array(tripMatchedSafetyAlertSchema),
}).strict();

export const nearbyRescueItemSchema = z.object({
  placeId: z.string(),
  name: z.string(),
  kind: z.enum(["REPAIR", "MEDICAL", "FUEL"]),
  kindLabel: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  distanceKm: z.number(),
  googleMapsUrl: z.string(),
}).strict();

export const nearbyRescueResponseSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  status: z.enum(["RESULTS", "NO_RESULTS", "UNAVAILABLE"]),
  items: z.array(nearbyRescueItemSchema),
}).strict();

export type SafetyAlertItem = z.infer<typeof safetyAlertItemSchema>;
export type SafetyAlertListResponse = z.infer<typeof safetyAlertListResponseSchema>;
export type TripMatchedSafetyAlert = z.infer<typeof tripMatchedSafetyAlertSchema>;
export type NearbyRescueResponse = z.infer<typeof nearbyRescueResponseSchema>;

export type TripSafetyAlertCardSummary = {
  count: number;
  hasHigh: boolean;
  topTitle: string;
  nearestStopName: string | null;
  nearestDistanceKm: number | null;
};
