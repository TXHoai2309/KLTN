import { z } from "zod";
import { bestMonthsSchema } from "./best-months";

/**
 * ADR-71: structured visit timing entered by admins. Client-safe; no import of destination-contract (it imports this).
 * - Time windows: good (BEST) or to-avoid (AVOID) time-of-day ranges, optionally limited to some months.
 * - Schedule rules: every-N-days markets (anchored on one confirmed occurrence) and lunar/solar yearly events.
 * Shared across admin editing, deterministic opening/event validators, Hybrid Optimizer Tier-3 scoring, and assistant advisories.
 */
export const TIME_WINDOW_KINDS = ["BEST", "AVOID"] as const;
export type TimeWindowKind = (typeof TIME_WINDOW_KINDS)[number];
export const TIME_WINDOW_KIND_LABELS: Record<TimeWindowKind, string> = { BEST: "Đẹp", AVOID: "Nên tránh" };

export const SCHEDULE_RULE_KINDS = ["EVERY_N_DAYS", "LUNAR_YEARLY", "SOLAR_YEARLY"] as const;
export type ScheduleRuleKind = (typeof SCHEDULE_RULE_KINDS)[number];
export const SCHEDULE_RULE_KIND_LABELS: Record<ScheduleRuleKind, string> = {
  EVERY_N_DAYS: "Chu kỳ N ngày",
  LUNAR_YEARLY: "Âm lịch hằng năm",
  SOLAR_YEARLY: "Dương lịch hằng năm",
};
export const SCHEDULE_RULE_EFFECTS = ["ONLY_OPEN", "HIGHLIGHT"] as const;
export type ScheduleRuleEffect = (typeof SCHEDULE_RULE_EFFECTS)[number];
export const SCHEDULE_RULE_EFFECT_LABELS: Record<ScheduleRuleEffect, string> = {
  ONLY_OPEN: "Chỉ hoạt động những ngày này",
  HIGHLIGHT: "Dịp nên ghé",
};

export const MAX_TIME_WINDOWS = 12;
export const MAX_SCHEDULE_RULES = 10;

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const timingToMinute = (time: string) => (time === "24:00" ? 1440 : Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
export const timingFromMinute = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const startTime = z.string().regex(clock, "Giờ phải theo HH:mm.");
const endTime = z.union([z.string().regex(clock, "Giờ phải theo HH:mm."), z.literal("24:00")], { error: "Giờ phải theo HH:mm." });
const optionalText = (max: number) =>
  z.string().transform(value => value.normalize("NFC").trim()).pipe(z.string().max(max, `Tối đa ${max} ký tự.`))
    .nullable().transform(value => value || null);

export const timeWindowSchema = z.object({
  kind: z.enum(TIME_WINDOW_KINDS, { error: "Chọn loại khung giờ." }),
  start: startTime,
  end: endTime,
  months: bestMonthsSchema,
  // Every window must say why that time is good or to be avoided (owner requirement, 2026-12-02).
  reason: z.string().transform(value => value.normalize("NFC").trim()).pipe(z.string().min(1, "Nhập lý do chọn hoặc tránh khung giờ này.").max(300, "Tối đa 300 ký tự.")),
}).strict().superRefine((window, ctx) => {
  if (timingToMinute(window.start) >= timingToMinute(window.end))
    ctx.addIssue({ code: "custom", path: ["end"], message: "Giờ kết thúc phải sau giờ bắt đầu; không hỗ trợ qua đêm." });
});
export type TimeWindow = z.infer<typeof timeWindowSchema>;

const sharesMonth = (a: readonly number[], b: readonly number[]) => !a.length || !b.length || a.some(month => b.includes(month));

export const timeWindowsSchema = z.array(timeWindowSchema).max(MAX_TIME_WINDOWS, `Tối đa ${MAX_TIME_WINDOWS} khung giờ.`)
  .superRefine((windows, ctx) => {
    windows.forEach((window, index) => {
      const clash = windows.findIndex((other, j) => j < index && sharesMonth(window.months, other.months)
        && timingToMinute(window.start) < timingToMinute(other.end) && timingToMinute(other.start) < timingToMinute(window.end));
      if (clash >= 0)
        ctx.addIssue({ code: "custom", path: [index, "start"], message: `Khung giờ chồng lấn với khung số ${clash + 1}.` });
    });
  })
  .transform(windows => [...windows].sort((a, b) => timingToMinute(a.start) - timingToMinute(b.start) || a.kind.localeCompare(b.kind)));

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const daysInSolarMonth = (month: number) => [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;

export const scheduleRuleSchema = z.object({
  kind: z.enum(SCHEDULE_RULE_KINDS, { error: "Chọn kiểu lịch." }),
  effect: z.enum(SCHEDULE_RULE_EFFECTS, { error: "Chọn tác dụng." }),
  label: z.string().transform(value => value.normalize("NFC").trim()).pipe(z.string().min(1, "Nhập tên dịp.").max(200, "Tối đa 200 ký tự.")),
  intervalDays: z.number().int("Số ngày phải là số nguyên.").min(2, "Chu kỳ từ 2 đến 60 ngày.").max(60, "Chu kỳ từ 2 đến 60 ngày.").nullable(),
  anchorDate: z.string().regex(isoDate, "Ngày phải theo YYYY-MM-DD.").refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), "Ngày không hợp lệ.").nullable(),
  month: z.number().int().min(1, "Tháng từ 1 đến 12.").max(12, "Tháng từ 1 đến 12.").nullable(),
  day: z.number().int().min(1, "Ngày không hợp lệ.").max(31, "Ngày không hợp lệ.").nullable(),
  durationDays: z.number().int("Số ngày phải là số nguyên.").min(1, "Kéo dài từ 1 đến 30 ngày.").max(30, "Kéo dài từ 1 đến 30 ngày."),
  start: startTime.nullable(),
  end: endTime.nullable(),
  note: optionalText(500),
}).strict().superRefine((rule, ctx) => {
  const need = (key: "intervalDays" | "anchorDate" | "month" | "day", message: string) => {
    if (rule[key] === null) ctx.addIssue({ code: "custom", path: [key], message });
  };
  const none = (key: "intervalDays" | "anchorDate" | "month" | "day") => {
    if (rule[key] !== null) ctx.addIssue({ code: "custom", path: [key], message: "Trường này không dùng cho kiểu lịch đã chọn." });
  };
  if (rule.kind === "EVERY_N_DAYS") {
    need("intervalDays", "Nhập số ngày của chu kỳ.");
    need("anchorDate", "Nhập một ngày họp đã biết chắc.");
    none("month"); none("day");
    if (rule.durationDays !== 1) ctx.addIssue({ code: "custom", path: ["durationDays"], message: "Lịch theo chu kỳ chỉ kéo dài 1 ngày." });
  } else {
    need("month", "Chọn tháng."); need("day", "Nhập ngày.");
    none("intervalDays"); none("anchorDate");
    const maxDay = rule.kind === "LUNAR_YEARLY" ? 30 : rule.month ? daysInSolarMonth(rule.month) : 31;
    if (rule.day !== null && rule.day > maxDay)
      ctx.addIssue({ code: "custom", path: ["day"], message: `Tháng này chỉ có tối đa ${maxDay} ngày.` });
  }
  if ((rule.start === null) !== (rule.end === null))
    ctx.addIssue({ code: "custom", path: [rule.start === null ? "start" : "end"], message: "Nhập đủ giờ bắt đầu và kết thúc, hoặc bỏ trống cả hai." });
  else if (rule.start !== null && rule.end !== null && timingToMinute(rule.start) >= timingToMinute(rule.end))
    ctx.addIssue({ code: "custom", path: ["end"], message: "Giờ kết thúc phải sau giờ bắt đầu; không hỗ trợ qua đêm." });
});
export type ScheduleRule = z.infer<typeof scheduleRuleSchema>;
export const scheduleRulesSchema = z.array(scheduleRuleSchema).max(MAX_SCHEDULE_RULES, `Tối đa ${MAX_SCHEDULE_RULES} lịch đặc biệt.`);

type TimeWindowRow = { kind: TimeWindowKind; startMinute: number; endMinute: number; months: number[]; reason: string };
type ScheduleRuleRow = {
  kind: ScheduleRuleKind; effect: ScheduleRuleEffect; label: string; intervalDays: number | null; anchorDate: Date | null;
  month: number | null; day: number | null; durationDays: number; startMinute: number | null; endMinute: number | null; note: string | null;
};

export const timeWindowFromRow = (row: TimeWindowRow): TimeWindow => ({
  kind: row.kind, start: timingFromMinute(row.startMinute), end: timingFromMinute(row.endMinute), months: [...row.months].sort((a, b) => a - b), reason: row.reason,
});
export const timeWindowToRow = (window: TimeWindow, position: number) => ({
  position, kind: window.kind, startMinute: timingToMinute(window.start), endMinute: timingToMinute(window.end), months: window.months, reason: window.reason,
});
export const scheduleRuleFromRow = (row: ScheduleRuleRow): ScheduleRule => ({
  kind: row.kind, effect: row.effect, label: row.label, intervalDays: row.intervalDays,
  anchorDate: row.anchorDate ? row.anchorDate.toISOString().slice(0, 10) : null,
  month: row.month, day: row.day, durationDays: row.durationDays,
  start: row.startMinute === null ? null : timingFromMinute(row.startMinute),
  end: row.endMinute === null ? null : timingFromMinute(row.endMinute),
  note: row.note,
});
export const scheduleRuleToRow = (rule: ScheduleRule, position: number) => ({
  position, kind: rule.kind, effect: rule.effect, label: rule.label, intervalDays: rule.intervalDays,
  anchorDate: rule.anchorDate ? new Date(`${rule.anchorDate}T00:00:00Z`) : null,
  month: rule.month, day: rule.day, durationDays: rule.durationDays,
  startMinute: rule.start === null ? null : timingToMinute(rule.start),
  endMinute: rule.end === null ? null : timingToMinute(rule.end),
  note: rule.note,
});

/** Reusable Prisma `select` fragments for ADR-71 relations (plain `as const`, zero `@KLTN/db` import, client-safe). */
export const destinationTimeWindowsSelect = {
  select: { kind: true, startMinute: true, endMinute: true, months: true, reason: true },
  orderBy: { position: "asc" as const },
} as const;

export const destinationScheduleRulesSelect = {
  select: {
    kind: true, effect: true, label: true, intervalDays: true, anchorDate: true,
    month: true, day: true, durationDays: true, startMinute: true, endMinute: true, note: true,
  },
  orderBy: { position: "asc" as const },
} as const;
