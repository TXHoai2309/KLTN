import { z } from "zod";
import { tripJourneySchema } from "../trip-origin/trip-origin-contract";

/**
 * US-24 contract only. This module is intentionally client-safe: it does not
 * import server-only code, persistence, auth or API helpers.
 */

export const TRIP_REQUIREMENT_VALIDATION_ERROR_CODE = "VALIDATION_ERROR" as const;

export const MIN_DURATION_DAYS = 1;
export const MAX_DURATION_DAYS = 14;
export const MIN_GROUP_SIZE = 1;
export const MAX_GROUP_SIZE = 20;
export const MAX_INTERESTS = 8;
export const MAX_MOBILITY_FLAGS = 6;
export const MAX_NOTE_LENGTH = 500;

export const TRANSPORT_VALUES = ["MOTORCYCLE", "CAR"] as const;
export type TripTransport = (typeof TRANSPORT_VALUES)[number];

export const COMPANION_TYPE_VALUES = [
  "SOLO",
  "COUPLE",
  "FAMILY",
  "FRIENDS",
  "OTHER",
] as const;
export type CompanionType = (typeof COMPANION_TYPE_VALUES)[number];

export const INTEREST_VALUES = [
  "NATURE",
  "CULTURE_HISTORY",
  "ETHNIC_VILLAGES",
  "PHOTOGRAPHY",
  "FOOD",
  "ADVENTURE",
  "RELAXATION",
] as const;
export type TripInterest = (typeof INTEREST_VALUES)[number];

export const PACE_VALUES = ["RELAXED", "MODERATE", "PACKED"] as const;
export type TripPace = (typeof PACE_VALUES)[number];

export const MOBILITY_CONSTRAINT_VALUES = [
  "AVOID_LONG_WALKING",
  "NO_STEEP_TERRAIN",
  "WHEELCHAIR_OR_MOBILITY_AID",
  "YOUNG_CHILDREN",
  "SENIORS",
  "MOTION_SICKNESS",
] as const;
export type MobilityConstraint = (typeof MOBILITY_CONSTRAINT_VALUES)[number];

export const TRIP_REQUIREMENT_VALIDATION_CODES = {
  INVALID_FORM: "INVALID_FORM",
  START_DATE_FORMAT: "START_DATE_FORMAT",
  START_DATE_CALENDAR: "START_DATE_CALENDAR",
  DURATION_REQUIRED: "DURATION_REQUIRED",
  DURATION_RANGE: "DURATION_RANGE",
  TRANSPORT_REQUIRED: "TRANSPORT_REQUIRED",
  TRANSPORT_INVALID: "TRANSPORT_INVALID",
  COMPANIONS_INVALID: "COMPANIONS_INVALID",
  COMPANIONS_GROUP_SIZE: "COMPANIONS_GROUP_SIZE",
  COMPANIONS_RULE: "COMPANIONS_RULE",
  INTERESTS_INVALID: "INTERESTS_INVALID",
  INTERESTS_LIMIT: "INTERESTS_LIMIT",
  PACE_INVALID: "PACE_INVALID",
  MOBILITY_FLAGS_INVALID: "MOBILITY_FLAGS_INVALID",
  MOBILITY_FLAGS_LIMIT: "MOBILITY_FLAGS_LIMIT",
  MOBILITY_NOTE_LENGTH: "MOBILITY_NOTE_LENGTH",
  UNKNOWN_FIELD: "UNKNOWN_FIELD",
} as const;

export type TripRequirementValidationCode =
  (typeof TRIP_REQUIREMENT_VALIDATION_CODES)[keyof typeof TRIP_REQUIREMENT_VALIDATION_CODES];

export const TRIP_REQUIREMENT_ERROR_MESSAGES: Record<
  TripRequirementValidationCode | typeof TRIP_REQUIREMENT_VALIDATION_ERROR_CODE,
  string
> = {
  VALIDATION_ERROR: "Thông tin nhu cầu chuyến đi chưa hợp lệ.",
  INVALID_FORM: "Vui lòng kiểm tra lại thông tin chuyến đi.",
  START_DATE_FORMAT: "Ngày bắt đầu chưa hợp lệ. Vui lòng nhập đủ ngày, tháng và năm.",
  START_DATE_CALENDAR: "Ngày bắt đầu không tồn tại trong lịch.",
  DURATION_REQUIRED: "Vui lòng nhập số ngày chuyến đi.",
  DURATION_RANGE: `Số ngày chuyến đi phải từ ${MIN_DURATION_DAYS} đến ${MAX_DURATION_DAYS} ngày.`,
  TRANSPORT_REQUIRED: "Vui lòng chọn phương tiện di chuyển.",
  TRANSPORT_INVALID: "Phương tiện chỉ được là xe máy hoặc ô tô.",
  COMPANIONS_INVALID: "Thông tin người đi cùng không hợp lệ.",
  COMPANIONS_GROUP_SIZE: `Số người đi cùng phải từ ${MIN_GROUP_SIZE} đến ${MAX_GROUP_SIZE}.`,
  COMPANIONS_RULE: "Số người chưa phù hợp với loại nhóm đã chọn.",
  INTERESTS_INVALID: "Sở thích chuyến đi không hợp lệ.",
  INTERESTS_LIMIT: `Có thể chọn tối đa ${MAX_INTERESTS} sở thích.`,
  PACE_INVALID: "Nhịp độ chuyến đi không hợp lệ.",
  MOBILITY_FLAGS_INVALID: "Ràng buộc di chuyển không hợp lệ.",
  MOBILITY_FLAGS_LIMIT: `Có thể chọn tối đa ${MAX_MOBILITY_FLAGS} ràng buộc di chuyển.`,
  MOBILITY_NOTE_LENGTH: `Ghi chú di chuyển không được quá ${MAX_NOTE_LENGTH} ký tự.`,
  UNKNOWN_FIELD: "Dữ liệu chứa trường không được hỗ trợ.",
};

type TripOption<T extends string> = {
  value: T;
  label: string;
  description: string;
};

export const TRANSPORT_OPTIONS = [
  {
    value: "MOTORCYCLE",
    label: "Xe máy",
    description: "Phù hợp khi muốn chủ động di chuyển trên các cung đường địa phương.",
  },
  {
    value: "CAR",
    label: "Ô tô",
    description: "Phù hợp khi ưu tiên sự thuận tiện và che chắn khi di chuyển.",
  },
] as const satisfies readonly TripOption<TripTransport>[];

export const COMPANION_OPTIONS = [
  { value: "SOLO", label: "Một mình", description: "Chuyến đi chỉ có một người." },
  { value: "COUPLE", label: "Cặp đôi", description: "Chuyến đi dành cho hai người." },
  { value: "FAMILY", label: "Gia đình", description: "Chuyến đi cùng người thân." },
  { value: "FRIENDS", label: "Bạn bè", description: "Chuyến đi cùng nhóm bạn." },
  { value: "OTHER", label: "Khác", description: "Nhóm đồng hành chưa thuộc các lựa chọn trên." },
] as const satisfies readonly TripOption<CompanionType>[];

export const INTEREST_OPTIONS = [
  { value: "NATURE", label: "Thiên nhiên", description: "Núi, thung lũng, ruộng bậc thang và cảnh quan tự nhiên." },
  { value: "CULTURE_HISTORY", label: "Văn hóa - lịch sử", description: "Di sản, lịch sử và đời sống văn hóa địa phương." },
  { value: "ETHNIC_VILLAGES", label: "Bản làng dân tộc", description: "Bản làng, cộng đồng và trải nghiệm địa phương." },
  { value: "PHOTOGRAPHY", label: "Chụp ảnh", description: "Các điểm ngắm cảnh và khoảnh khắc phù hợp để chụp ảnh." },
  { value: "FOOD", label: "Ẩm thực", description: "Món ăn và trải nghiệm ẩm thực địa phương." },
  { value: "ADVENTURE", label: "Khám phá", description: "Trải nghiệm năng động và khám phá ngoài trời." },
  { value: "RELAXATION", label: "Thư giãn", description: "Nhịp điệu nhẹ nhàng, nghỉ ngơi và tận hưởng cảnh quan." },
] as const satisfies readonly TripOption<TripInterest>[];

/**
 * Interests the trip form offers. PHOTOGRAPHY and FOOD were dropped from the form (2026-12-02);
 * they stay in INTEREST_VALUES/INTEREST_OPTIONS so saved trips and AI-extracted needs keep their labels.
 * These five are also the Explore "loại hình" taxonomy (see destination-interests.ts).
 */
export const SELECTABLE_INTEREST_VALUES = ["NATURE", "CULTURE_HISTORY", "ETHNIC_VILLAGES", "ADVENTURE", "RELAXATION"] as const satisfies readonly TripInterest[];
export type SelectableTripInterest = (typeof SELECTABLE_INTEREST_VALUES)[number];
export const SELECTABLE_INTEREST_OPTIONS = INTEREST_OPTIONS.filter(
  (option): option is Extract<(typeof INTEREST_OPTIONS)[number], { value: SelectableTripInterest }> =>
    (SELECTABLE_INTEREST_VALUES as readonly string[]).includes(option.value),
);

export const PACE_OPTIONS = [
  { value: "RELAXED", label: "Thư thả", description: "Kết thúc ngày sớm hơn (17:00) và dừng nghỉ, chụp ảnh lâu hơn." },
  { value: "MODERATE", label: "Vừa phải", description: "Tham quan cả ngày đến khoảng 18:00." },
  { value: "PACKED", label: "Nhiều trải nghiệm", description: "Tham quan cả ngày đến khoảng 18:00." },
] as const satisfies readonly TripOption<TripPace>[];

export const MOBILITY_CONSTRAINT_OPTIONS = [
  { value: "AVOID_LONG_WALKING", label: "Hạn chế đi bộ xa", description: "Ưu tiên điểm đến có quãng đi bộ ngắn." },
  { value: "NO_STEEP_TERRAIN", label: "Tránh địa hình dốc", description: "Hạn chế đường dốc hoặc địa hình khó đi." },
  { value: "WHEELCHAIR_OR_MOBILITY_AID", label: "Xe lăn/dụng cụ hỗ trợ", description: "Cần cân nhắc khả năng tiếp cận cho dụng cụ hỗ trợ di chuyển." },
  { value: "YOUNG_CHILDREN", label: "Có trẻ nhỏ", description: "Cần cân nhắc nhịp độ và điều kiện phù hợp với trẻ nhỏ." },
  { value: "SENIORS", label: "Có người lớn tuổi", description: "Cần cân nhắc nhịp độ và mức vận động phù hợp." },
  { value: "MOTION_SICKNESS", label: "Dễ say xe", description: "Cần cân nhắc quãng đường và cung đường di chuyển." },
] as const satisfies readonly TripOption<MobilityConstraint>[];

const normalizeText = (value: string): string => value.normalize("NFC").trim();
const normalizeNullableText = (value: string): string | null => {
  const normalized = normalizeText(value);
  return normalized === "" ? null : normalized;
};

function canonicalizeEnumList<const T extends readonly string[]>(
  values: readonly T[number][],
  canonicalOrder: T,
): T[number][] {
  const unique = new Set(values);
  return canonicalOrder.filter((value) => unique.has(value));
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;

  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= (daysInMonth ?? 0);
}

const startDateSchema = z
  .string()
  .transform(normalizeNullableText)
  .superRefine((value, context) => {
    if (value === null) return;
    if (!ISO_DATE_PATTERN.test(value)) {
      context.addIssue({
        code: "custom",
        message: TRIP_REQUIREMENT_ERROR_MESSAGES.START_DATE_FORMAT,
      });
      return;
    }
    if (!isValidCalendarDate(value)) {
      context.addIssue({
        code: "custom",
        message: TRIP_REQUIREMENT_ERROR_MESSAGES.START_DATE_CALENDAR,
      });
    }
  })
  .nullable()
  .optional()
  .default(null);

const durationDaysSchema = z
  .number({ error: TRIP_REQUIREMENT_ERROR_MESSAGES.DURATION_REQUIRED })
  .int(TRIP_REQUIREMENT_ERROR_MESSAGES.DURATION_RANGE)
  .min(MIN_DURATION_DAYS, TRIP_REQUIREMENT_ERROR_MESSAGES.DURATION_RANGE)
  .max(MAX_DURATION_DAYS, TRIP_REQUIREMENT_ERROR_MESSAGES.DURATION_RANGE);

const transportSchema = z.enum(TRANSPORT_VALUES, {
  error: TRIP_REQUIREMENT_ERROR_MESSAGES.TRANSPORT_INVALID,
});

const companionsSchema = z
  .object({
    type: z.enum(COMPANION_TYPE_VALUES, {
      error: TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_INVALID,
    }),
    groupSize: z
      .number({ error: TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_GROUP_SIZE })
      .int(TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_GROUP_SIZE)
      .min(MIN_GROUP_SIZE, TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_GROUP_SIZE)
      .max(MAX_GROUP_SIZE, TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_GROUP_SIZE),
  })
  .strict()
  .superRefine((value, context) => {
    const expectedSize = value.type === "SOLO" ? 1 : value.type === "COUPLE" ? 2 : null;
    if (expectedSize !== null && value.groupSize !== expectedSize) {
      context.addIssue({
        code: "custom",
        path: ["groupSize"],
        message: TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_RULE,
      });
    } else if (expectedSize === null && value.groupSize < 2) {
      context.addIssue({
        code: "custom",
        path: ["groupSize"],
        message: TRIP_REQUIREMENT_ERROR_MESSAGES.COMPANIONS_RULE,
      });
    }
  });

const interestsSchema = z
  .array(z.enum(INTEREST_VALUES, { error: TRIP_REQUIREMENT_ERROR_MESSAGES.INTERESTS_INVALID }))
  .transform((values) => canonicalizeEnumList(values, INTEREST_VALUES))
  .refine((values) => values.length <= MAX_INTERESTS, {
    message: TRIP_REQUIREMENT_ERROR_MESSAGES.INTERESTS_LIMIT,
  });

const paceSchema = z.enum(PACE_VALUES, {
  error: TRIP_REQUIREMENT_ERROR_MESSAGES.PACE_INVALID,
});

const mobilityFlagsSchema = z
  .array(z.enum(MOBILITY_CONSTRAINT_VALUES, { error: TRIP_REQUIREMENT_ERROR_MESSAGES.MOBILITY_FLAGS_INVALID }))
  .transform((values) => canonicalizeEnumList(values, MOBILITY_CONSTRAINT_VALUES))
  .refine((values) => values.length <= MAX_MOBILITY_FLAGS, {
    message: TRIP_REQUIREMENT_ERROR_MESSAGES.MOBILITY_FLAGS_LIMIT,
  });

const mobilityConstraintsSchema = z
  .object({
    flags: mobilityFlagsSchema,
    note: z
      .string()
      .transform(normalizeNullableText)
      .nullable()
      .optional()
      .default(null)
      .refine((value) => value === null || value.length <= MAX_NOTE_LENGTH, {
        message: TRIP_REQUIREMENT_ERROR_MESSAGES.MOBILITY_NOTE_LENGTH,
      }),
  })
  .strict()
  .transform((value) =>
    value.flags.length === 0 && value.note === null ? null : value,
  );

/**
 * Optional per-trip scheduling preferences (ADR-42 §3): a longer lunch and an earlier latest visit end only make a
 * schedule more conservative, so the Constraint Validator and the Save re-check are unchanged. Not stored on Save.
 */
/** ADR-62: a day's visit window may open from 05:00 and close by 21:00. */
export const DAY_WINDOW_EARLIEST_MINUTE = 300;
export const DAY_WINDOW_LATEST_MINUTE = 1260;
/** Preferred per-day lunch start bounds: 09:00–16:00. */
export const LUNCH_START_EARLIEST_MINUTE = 540;
export const LUNCH_START_LATEST_MINUTE = 960;
const windowMinute = z.number().int().min(DAY_WINDOW_EARLIEST_MINUTE).max(DAY_WINDOW_LATEST_MINUTE);
const lunchStartMinuteSchema = z.number().int().min(LUNCH_START_EARLIEST_MINUTE).max(LUNCH_START_LATEST_MINUTE);
export const dayWindowOverrideSchema = z
  .object({
    /** 1-based trip day. */
    day: z.number().int().min(1).max(30),
    startMinute: windowMinute.optional(),
    endMinute: windowMinute.optional(),
    /** Optional traveler-preferred lunch start clock for this day (minutes since midnight, 09:00–16:00). */
    lunchStartMinute: lunchStartMinuteSchema.optional(),
    /** Optional destination ID immediately after which the traveler wants to take lunch on this day. */
    lunchAfterDestinationId: z.string().trim().min(1).max(128).optional(),
    /** Optional per-day lunch duration (60–120 minutes) so changing Day N's lunch does not affect other days. */
    lunchMinutes: z.number().int().min(60).max(120).optional(),
  })
  .strict()
  .refine(
    value =>
      value.startMinute !== undefined
      || value.endMinute !== undefined
      || value.lunchStartMinute !== undefined
      || value.lunchAfterDestinationId !== undefined
      || value.lunchMinutes !== undefined,
    "Cần giờ bắt đầu, giờ kết thúc hoặc mốc nghỉ trưa.",
  )
  .refine(value => value.startMinute === undefined || value.endMinute === undefined || value.startMinute < value.endMinute, "Giờ bắt đầu phải trước giờ kết thúc.");
export type DayWindowOverride = z.infer<typeof dayWindowOverrideSchema>;
export const dayRhythmSchema = z
  .object({
    lunchMinutes: z.number().int().min(60).max(120),
    dayEndMinute: z.number().int().min(900).max(1080),
    /** Earliest Day 1 visit (e.g. 840 = 14:00, or 300 = 05:00 for sunrise, ADR-62); the outbound leg itself is unchanged. */
    firstDayStartMinute: z.number().int().min(DAY_WINDOW_EARLIEST_MINUTE).max(1140).optional(),
    /** ADR-62: per-day visit windows; a day without an entry keeps the trip default (08:00 to `dayEndMinute`). */
    days: z.array(dayWindowOverrideSchema).max(30)
      .refine(list => new Set(list.map(item => item.day)).size === list.length, "Mỗi ngày chỉ có một khung giờ.")
      .optional(),
  })
  .strict();
export type DayRhythm = z.infer<typeof dayRhythmSchema>;

export const tripRequirementInputSchema = z
  .object({
    startDate: startDateSchema,
    journey: tripJourneySchema.nullable().optional(),
    durationDays: durationDaysSchema,
    transport: transportSchema,
    companions: companionsSchema.nullable().optional().default(null),
    interests: interestsSchema.optional().default([]),
    pace: paceSchema.nullable().optional().default(null),
    mobilityConstraints: mobilityConstraintsSchema
      .nullable()
      .optional()
      .default(null),
    dayRhythm: dayRhythmSchema.optional(),
    /** ADR-48: COMPACT shortens roadside breaks to 10 minutes; set only by the planner's flexible retry. */
    restMode: z.enum(["STANDARD", "COMPACT"]).optional(),
  })
  .strict();

export type TripRequirementInput = z.infer<typeof tripRequirementInputSchema>;
export type TripRequirementInputRaw = z.input<typeof tripRequirementInputSchema>;

export function tripRequirementFieldErrors(
  error: z.ZodError,
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        const prefix = issue.path.map(String).join(".");
        const fieldPath = prefix ? `${prefix}.${key}` : key;
        fieldErrors[fieldPath] ??= TRIP_REQUIREMENT_ERROR_MESSAGES.UNKNOWN_FIELD;
      }
      continue;
    }
    const fieldPath = issue.path.length > 0 ? issue.path.map(String).join(".") : "_form";
    fieldErrors[fieldPath] ??= issue.message;
  }
  return fieldErrors;
}
