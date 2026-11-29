import { z } from "zod";

/**
 * Ticket 12 (ADR-59 §6, ADR-60 §3): planning data of a destination. Client-safe. Every field is optional;
 * an empty value means unknown, and the planner treats unknown as missing data, never as a pass.
 */
export const EXPERIENCE_TAGS = [
  "CLOUD_SUNRISE", "BOAT", "HIKE_STEEP", "LONG_STAIRS", "MARKET_DAY", "CRAFT_WORKSHOP", "VIEWPOINT_ROADSIDE", "ROADSIDE_PARKING",
] as const;
export type ExperienceTag = (typeof EXPERIENCE_TAGS)[number];
export const VISIT_WINDOWS = ["SUNRISE", "MORNING", "MIDDAY", "AFTERNOON", "SUNSET"] as const;
export type VisitWindow = (typeof VISIT_WINDOWS)[number];
export const EFFORT_LEVELS = ["EASY", "MODERATE", "HARD"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const EXPERIENCE_TAG_LABELS: Record<ExperienceTag, string> = {
  CLOUD_SUNRISE: "Săn mây, bình minh", BOAT: "Đi thuyền", HIKE_STEEP: "Leo dốc", LONG_STAIRS: "Nhiều bậc thang",
  MARKET_DAY: "Chợ phiên", CRAFT_WORKSHOP: "Làng nghề", VIEWPOINT_ROADSIDE: "Ngắm ven đường", ROADSIDE_PARKING: "Đỗ xe sát đường",
};
export const VISIT_WINDOW_LABELS: Record<VisitWindow, string> = { SUNRISE: "Bình minh", MORNING: "Buổi sáng", MIDDAY: "Buổi trưa", AFTERNOON: "Buổi chiều", SUNSET: "Hoàng hôn" };
export const EFFORT_LEVEL_LABELS: Record<EffortLevel, string> = { EASY: "Nhẹ", MODERATE: "Vừa", HARD: "Nặng" };

const uniqueSorted = <T extends string>(values: readonly T[], order: readonly T[]) => order.filter(value => values.includes(value));

/** 1 = nổi bật (giữ trong lịch), 2 = nên đi, 3 = tùy chọn; null = chưa xếp. */
export const destinationPlanningFields = {
  priority: z.number().int().min(1).max(3).nullable(),
  experienceTags: z.array(z.enum(EXPERIENCE_TAGS)).max(EXPERIENCE_TAGS.length).transform(v => uniqueSorted(v, EXPERIENCE_TAGS)),
  effortLevel: z.enum(EFFORT_LEVELS).nullable(),
  visitWindows: z.array(z.enum(VISIT_WINDOWS)).max(VISIT_WINDOWS.length).transform(v => uniqueSorted(v, VISIT_WINDOWS)),
};
export const destinationPlanningSchema = z.object(destinationPlanningFields).strict();
export type DestinationPlanning = z.infer<typeof destinationPlanningSchema>;
