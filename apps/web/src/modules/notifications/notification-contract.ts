import { z } from "zod";

export const USER_NOTIFICATION_TYPES = [
  "COMPANION_ITINERARY_CHANGED",
  "COMPANION_MEMBER_JOINED",
  "COMPANION_MEMBER_LEFT",
  "COMPANION_MEMBER_REMOVED",
  "COMPANION_SOS",
  "COMPANION_RALLY_POINT",
  "COMPANION_STRAGGLER",
  "SAFETY_ALERT_MATCHED",
  "TRIP_UPCOMING_REMINDER",
] as const;

export type UserNotificationTypeValue = (typeof USER_NOTIFICATION_TYPES)[number];

export const userNotificationTypeSchema = z.enum(USER_NOTIFICATION_TYPES);
export const userNotificationPrioritySchema = z.enum(["NORMAL", "HIGH"]);

export const NOTIFICATION_RETENTION_DAYS = 30;
export const NOTIFICATION_DEFAULT_LIMIT = 20;
export const NOTIFICATION_MAX_LIMIT = 50;

export const notificationIdSchema = z.string().trim().min(1).max(64);

export const notificationListQuerySchema = z.object({
  cursor: z.string().trim().min(1).max(120).optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .default(String(NOTIFICATION_DEFAULT_LIMIT))
    .transform(Number)
    .pipe(z.number().int().min(1).max(NOTIFICATION_MAX_LIMIT)),
}).strict();

export const userNotificationItemSchema = z.object({
  id: notificationIdSchema,
  type: userNotificationTypeSchema,
  priority: userNotificationPrioritySchema,
  title: z.string(),
  body: z.string(),
  href: z.string(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
}).strict();

export const notificationListResponseSchema = z.object({
  items: z.array(userNotificationItemSchema),
  unreadCount: z.number().int().min(0),
  nextCursor: z.string().nullable(),
}).strict();

export const notificationMarkReadResponseSchema = z.object({
  id: notificationIdSchema,
  readAt: z.iso.datetime(),
}).strict();

export const notificationMarkAllReadResponseSchema = z.object({
  updatedCount: z.number().int().min(0),
}).strict();

export type UserNotificationItem = z.infer<typeof userNotificationItemSchema>;
export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;
