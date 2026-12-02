import { z } from "zod";
import { companionIdSchema } from "./companion-contract";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";

export const MAX_CHAT_IMAGES_PER_MESSAGE = 4;
export const MAX_CHAT_ATTACHMENT_BYTES = 4 * 1024 * 1024;
export const MAX_CHAT_VOICE_SECONDS = 120;

export const companionAttachmentInputSchema = z.object({
  kind: z.enum(["IMAGE", "VOICE"]),
  url: publicHttpsUrl,
  mimeType: z.string().trim().min(3).max(100),
  byteSize: z.number().int().min(1).max(MAX_CHAT_ATTACHMENT_BYTES),
  width: z.number().int().min(1).max(20_000).optional().nullable(),
  height: z.number().int().min(1).max(20_000).optional().nullable(),
  durationSeconds: z.number().int().min(1).max(MAX_CHAT_VOICE_SECONDS).optional().nullable(),
}).strict();

export const companionAttachmentDtoSchema = companionAttachmentInputSchema.extend({
  id: companionIdSchema.optional(),
});

export type CompanionAttachmentInput = z.infer<typeof companionAttachmentInputSchema>;
export type CompanionAttachmentDto = z.infer<typeof companionAttachmentDtoSchema>;

export const companionSequenceSchema = z.string().regex(/^(0|[1-9]\d{0,18})$/).pipe(z.string().refine(value => BigInt(value) <= BigInt("9223372036854775807")));
export const companionSendSchema = z.object({
  text: z.string().trim().max(4000).default(""),
  attachments: z.array(companionAttachmentInputSchema).max(MAX_CHAT_IMAGES_PER_MESSAGE).optional(),
}).strict().superRefine((val, ctx) => {
  const list = val.attachments ?? [];
  if (list.length === 0 && val.text.length < 1) {
    ctx.addIssue({ code: "custom", path: ["text"], message: "Tin nhắn cần có nội dung văn bản hoặc đính kèm ảnh/thoại." });
    return;
  }
  const hasImage = list.some((a) => a.kind === "IMAGE");
  const hasVoice = list.some((a) => a.kind === "VOICE");
  if (hasImage && hasVoice) {
    ctx.addIssue({ code: "custom", path: ["attachments"], message: "Không gửi trộn ảnh và tin nhắn thoại trong cùng một tin." });
  }
  if (hasVoice && list.length > 1) {
    ctx.addIssue({ code: "custom", path: ["attachments"], message: "Mỗi tin nhắn chỉ đính kèm 1 tin nhắn thoại." });
  }
});
export const companionSystemNoticeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ITINERARY_CHANGED"),
    revision: companionSequenceSchema,
    changes: z.object({ dates: z.boolean(), destinations: z.boolean(), times: z.boolean() }).strict(),
  }).strict(),
  z.object({ type: z.literal("COMPANION_CANCELED") }).strict(),
  z.object({
    type: z.literal("RALLY_POINT_CREATED"),
    beaconId: companionIdSchema,
    title: z.string(),
    latitude: z.number(),
    longitude: z.number(),
    meetAt: z.iso.datetime().nullable(),
  }).strict(),
  z.object({
    type: z.literal("SOS_RAISED"),
    beaconId: companionIdSchema,
    sosCategory: z.enum(["FLAT_TIRE", "OUT_OF_FUEL", "LOST", "WEATHER", "MEDICAL", "OTHER"]),
    title: z.string(),
    latitude: z.number(),
    longitude: z.number(),
  }).strict(),
  z.object({
    type: z.literal("SOS_RESOLVED"),
    beaconId: companionIdSchema,
  }).strict(),
  z.object({
    type: z.literal("ROAD_ALERT_REPORTED"),
    alertId: companionIdSchema,
    category: z.string(),
    severity: z.enum(["ADVISORY", "HIGH"]),
    latitude: z.number(),
    longitude: z.number(),
  }).strict(),
]);
const userMessageSchema = z.object({
  id: companionIdSchema, sequence: companionSequenceSchema, kind: z.literal("USER"), text: z.string(),
  author: z.object({ userId: companionIdSchema, displayName: z.string(), avatarUrl: publicHttpsUrl.nullable() }).strict(),
  createdAt: z.iso.datetime(),
  attachments: z.array(companionAttachmentDtoSchema).optional(),
}).strict();
export const companionMessageSchema = z.discriminatedUnion("kind", [userMessageSchema,
  z.object({ id: companionIdSchema, sequence: companionSequenceSchema, kind: z.literal("SYSTEM"), text: z.string(), author: z.null(), createdAt: z.iso.datetime(), notice: companionSystemNoticeSchema }).strict(),
]);
export const companionSendResultSchema = z.object({ publicationId: companionIdSchema, messageId: companionIdSchema, sequence: companionSequenceSchema }).strict();
export const companionHistoryQuerySchema = z.object({
  before: companionSequenceSchema.optional(),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).default("30").transform(Number).pipe(z.number().int().min(1).max(100)),
}).strict();
export const companionHistorySchema = z.object({
  publicationId: companionIdSchema, items: z.array(companionMessageSchema),
  olderCursor: companionSequenceSchema.nullable(), highWaterCursor: companionSequenceSchema, canSend: z.boolean(),
}).strict();
export const companionDeltaQuerySchema = z.object({
  after: companionSequenceSchema.default("0"),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).default("100").transform(Number).pipe(z.number().int().min(1).max(100)),
}).strict();
export const companionDeltaSchema = z.object({
  publicationId: companionIdSchema, items: z.array(companionMessageSchema),
  nextCursor: companionSequenceSchema, highWaterCursor: companionSequenceSchema,
  hasMore: z.boolean(), canSend: z.boolean(), relationship: z.enum(["HOST", "MEMBER"]),
}).strict();
export type CompanionMessage = z.infer<typeof companionMessageSchema>;
export type CompanionHistory = z.infer<typeof companionHistorySchema>;
export type CompanionDelta = z.infer<typeof companionDeltaSchema>;
