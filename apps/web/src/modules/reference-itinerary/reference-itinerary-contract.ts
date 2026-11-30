import { z } from "zod";
import { OVERNIGHT_TOWN_CENTERS } from "@/lib/traveler-display-clean";
import { bestMonthsSchema } from "../destination/best-months";
import { DAY_WINDOW_EARLIEST_MINUTE, DAY_WINDOW_LATEST_MINUTE } from "../trip-requirement/trip-requirement-contract";
import { isValidCalendarDate } from "../trip-requirement/trip-requirement-contract";
import { originSelectionSchema, WAY_TO_HA_GIANG } from "../trip-origin/trip-origin-contract";

/** Reference itineraries spec (2026-11-30): admin-curated themed itineraries. */
export const REFERENCE_THEMES = ["CLOUD_HUNTING", "RELAXED", "CULTURE", "FAMOUS", "PHOTOGRAPHY", "FLOWER_SEASON"] as const;
export const REFERENCE_PACES = ["RELAXED", "MODERATE", "PACKED"] as const;
export const REFERENCE_TRANSPORTS = ["MOTORCYCLE", "CAR"] as const;
export const REFERENCE_MAX_DAYS = 10;
export const REFERENCE_MAX_STOPS_PER_DAY = 8;
export const OVERNIGHT_TOWNS = Object.keys(OVERNIGHT_TOWN_CENTERS);

export const THEME_LABEL: Record<(typeof REFERENCE_THEMES)[number], string> = {
  CLOUD_HUNTING: "Săn mây",
  RELAXED: "Nhẹ nhàng",
  CULTURE: "Trải nghiệm văn hóa",
  FAMOUS: "Điểm nổi tiếng",
  PHOTOGRAPHY: "Chụp ảnh",
  FLOWER_SEASON: "Mùa hoa",
};
export const PACE_LABEL: Record<(typeof REFERENCE_PACES)[number], string> = { RELAXED: "Nhẹ", MODERATE: "Vừa", PACKED: "Dày" };
export const TRANSPORT_LABEL: Record<(typeof REFERENCE_TRANSPORTS)[number], string> = { MOTORCYCLE: "Xe máy", CAR: "Ô tô" };

const minute = z.number().int().min(DAY_WINDOW_EARLIEST_MINUTE).max(DAY_WINDOW_LATEST_MINUTE);
const id = z.string().trim().regex(/^[a-zA-Z0-9_-]{1,128}$/, "Mã không hợp lệ.");
export const referenceSlugSchema = z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang.").min(3).max(120);
const isoDate = z.string().refine(isValidCalendarDate, "Ngày không hợp lệ.");

const stopSchema = z.object({
  destinationId: id,
  plannedDurationMinutes: z.number().int().min(5).max(600).nullable().optional(),
}).strict();

const daySchema = z.object({
  dayIndex: z.number().int().min(1).max(REFERENCE_MAX_DAYS),
  overnightTown: z.string().trim().nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  startMinute: minute.nullable().optional(),
  endMinute: minute.nullable().optional(),
  stops: z.array(stopSchema).min(1, "Mỗi ngày cần ít nhất một điểm ghé.").max(REFERENCE_MAX_STOPS_PER_DAY),
}).strict();

export const referenceItineraryInputSchema = z.object({
  slug: referenceSlugSchema,
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().min(10).max(2000),
  durationDays: z.number().int().min(1).max(REFERENCE_MAX_DAYS),
  transports: z.array(z.enum(REFERENCE_TRANSPORTS)).min(1).max(2),
  themes: z.array(z.enum(REFERENCE_THEMES)).min(1, "Chọn ít nhất một chủ đề.").max(2, "Tối đa 2 chủ đề."),
  pace: z.enum(REFERENCE_PACES),
  bestMonths: bestMonthsSchema.default([]),
  sourceNote: z.string().trim().max(1000).nullable().optional(),
  reviewedAt: isoDate.nullable().optional(),
  days: z.array(daySchema).min(1).max(REFERENCE_MAX_DAYS),
}).strict().superRefine((input, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (new Set(input.transports).size !== input.transports.length) issue(["transports"], "Phương tiện bị lặp.");
  if (new Set(input.themes).size !== input.themes.length) issue(["themes"], "Chủ đề bị lặp.");
  if (input.days.length !== input.durationDays) issue(["days"], `Lịch phải có đúng ${input.durationDays} ngày.`);
  input.days.forEach((day, index) => {
    if (day.dayIndex !== index + 1) issue(["days", index, "dayIndex"], "Các ngày phải đánh số liên tiếp từ 1.");
    const last = index === input.days.length - 1;
    if (day.overnightTown && last) issue(["days", index, "overnightTown"], "Ngày cuối không có nơi ngủ đêm.");
    if (day.overnightTown && !OVERNIGHT_TOWNS.includes(day.overnightTown)) issue(["days", index, "overnightTown"], "Nơi ngủ đêm phải là một thị trấn trong danh sách.");
    if (day.startMinute != null && day.endMinute != null && day.startMinute >= day.endMinute) issue(["days", index, "startMinute"], "Giờ bắt đầu phải trước giờ kết thúc.");
  });
  const ids = input.days.flatMap(day => day.stops.map(stop => stop.destinationId));
  if (new Set(ids).size !== ids.length) issue(["days"], "Một điểm đến chỉ xuất hiện một lần trong lịch.");
});
export type ReferenceItineraryInput = z.infer<typeof referenceItineraryInputSchema>;

/** Publish gate (Q19): run the checks on a sample date with one of the listed transports. */
export const referencePublishInputSchema = z.object({ sampleStartDate: isoDate, transport: z.enum(REFERENCE_TRANSPORTS) }).strict();

/** "Use as my trip" (Q8 + ADR-64 T1): date, in-province transport, how to reach Hà Giang, optional confirmed home origin, group size. */
export const referenceCopyInputSchema = z.object({
  startDate: isoDate,
  transport: z.enum(REFERENCE_TRANSPORTS),
  wayToHaGiang: z.enum(WAY_TO_HA_GIANG).default("COACH"),
  /** Confirmed home origin (required on Save; optional on preview to fall back to assumed Hà Nội coach). */
  origin: originSelectionSchema.nullable().optional(),
  /** REF-05/06 (S5/S8): group size for the cost estimate pinned when saving; 1–99. */
  travelers: z.number().int().min(1).max(99).optional(),
}).strict();
export type ReferenceCopyInput = z.infer<typeof referenceCopyInputSchema>;

export const referenceListQuerySchema = z.object({
  theme: z.enum(REFERENCE_THEMES).optional(),
  transport: z.enum(REFERENCE_TRANSPORTS).optional(),
  days: z.enum(["2-3", "4-5", "6+"]).optional(),
}).strict();
export type ReferenceListQuery = z.infer<typeof referenceListQuerySchema>;

export type ReferenceStopDto = {
  order: number;
  destinationId: string;
  name: string;
  area: string;
  visible: boolean;
  plannedDurationMinutes: number | null;
  suggestedDurationMinutes: number | null;
  /** First usable public photo of the destination, for list covers. */
  image: { url: string; alt: string } | null;
  /** Spec S5/S7: public catalogue facts used for the cost estimate and the season, pass and sun notes. */
  facts: { latitude: number; longitude: number; isOutdoor: boolean; bestMonths: number[]; isMountainPass: boolean; ticketPrice: string | null };
};
export type ReferenceDayDto = {
  dayIndex: number;
  overnightTown: string | null;
  note: string | null;
  startMinute: number | null;
  endMinute: number | null;
  stops: ReferenceStopDto[];
};
export type ReferenceItineraryDto = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  durationDays: number;
  transports: (typeof REFERENCE_TRANSPORTS)[number][];
  themes: (typeof REFERENCE_THEMES)[number][];
  pace: (typeof REFERENCE_PACES)[number];
  bestMonths: number[];
  sourceNote: string | null;
  reviewedAt: string | null;
  visibility: "HIDDEN" | "VISIBLE";
  publishedAt: string | null;
  publishedValidation: unknown;
  updatedAt: string;
  days: ReferenceDayDto[];
};
export type ReferenceItinerarySummaryDto = Pick<ReferenceItineraryDto, "id" | "slug" | "title" | "summary" | "durationDays" | "transports" | "themes" | "pace" | "bestMonths" | "visibility" | "updatedAt"> & {
  stopCount: number;
  areas: string[];
  /** Spec R10: photo of the first stop that has one. */
  coverImage: { url: string; alt: string } | null;
};

export function daysBucket(durationDays: number): ReferenceListQuery["days"] {
  return durationDays <= 3 ? "2-3" : durationDays <= 5 ? "4-5" : "6+";
}
