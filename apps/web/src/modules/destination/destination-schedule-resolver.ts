import {
  timingFromMinute,
  timingToMinute,
  type ScheduleRule,
  type TimeWindow,
} from "./destination-visit-timing";

/**
 * ADR-71: Deterministic, client-safe, zero-I/O resolver for Destination visit timing:
 *   1. Vietnamese Lunar Calendar conversion (UTC+7, Hồ Ngọc Đức / Meeus algorithm) — skips leap months,
 *      returns null for day 30 in 29-day lunar months.
 *   2. Special schedule rules (`EVERY_N_DAYS`, `LUNAR_YEARLY`, `SOLAR_YEARLY`) with `ONLY_OPEN` & `HIGHLIGHT`.
 *   3. Effective opening hours for any date (`ONLY_OPEN` overrides weekly `openingDays` defensively).
 *   4. Soft time-window scoring (`BEST` / `AVOID` scoped by month) + special-event highlight matching.
 */

export type OpeningIntervalMinute = { opensAtMinute: number; closesAtMinute: number };
export type OpeningDayEntry = {
  dayOfWeek: string;
  status: string;
  intervals: readonly OpeningIntervalMinute[];
};

/** Accepts either DTO (`start`/`end` HH:mm) or Prisma row (`startMinute`/`endMinute`). */
export type TimeWindowInput =
  | TimeWindow
  | {
      kind: "BEST" | "AVOID";
      startMinute: number;
      endMinute: number;
      months: readonly number[];
      reason: string;
    };

/** Accepts either DTO (`start`/`end` HH:mm, `anchorDate` string) or Prisma row (`startMinute`/`endMinute`, `anchorDate` Date). */
export type ScheduleRuleInput =
  | ScheduleRule
  | {
      kind: "EVERY_N_DAYS" | "LUNAR_YEARLY" | "SOLAR_YEARLY";
      effect: "ONLY_OPEN" | "HIGHLIGHT";
      label: string;
      intervalDays: number | null;
      anchorDate: Date | string | null;
      month: number | null;
      day: number | null;
      durationDays: number;
      startMinute: number | null;
      endMinute: number | null;
      note: string | null;
    };

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const WEEKDAYS_BY_UTC_DAY = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

const VN_TIME_ZONE = 7;

// ---------------------------------------------------------------------------
// Vietnamese Lunar Calendar (UTC+7) — Hồ Ngọc Đức / Jean Meeus algorithm
// ---------------------------------------------------------------------------

function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = Math.floor((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd =
    dd
    + Math.floor((153 * m + 2) / 5)
    + 365 * y
    + Math.floor(y / 4)
    - Math.floor(y / 100)
    + Math.floor(y / 400)
    - 32045;
  if (jd < 2299161) {
    jd = dd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - 32083;
  }
  return jd;
}

function jdToDate(jd: number): [number, number, number] {
  let a: number;
  let b: number;
  let c: number;
  if (jd > 2299160) {
    a = jd + 32044;
    b = Math.floor((4 * a + 3) / 146097);
    c = a - Math.floor((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = b * 100 + d - 4800 + Math.floor(m / 10);
  return [day, month, year];
}

function newMoonJd(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const dr = Math.PI / 180;
  let jd1 = 2415020.75933 + 29.53058868 * k + 0.0001178 * T2 - 0.000000155 * T3;
  jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * dr);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * dr) + 0.0021 * Math.sin(2 * dr * M);
  C1 = C1 - 0.4068 * Math.sin(Mpr * dr) + 0.0161 * Math.sin(dr * 2 * Mpr);
  C1 = C1 - 0.0004 * Math.sin(dr * 3 * Mpr);
  C1 = C1 + 0.0104 * Math.sin(dr * 2 * F) - 0.0051 * Math.sin(dr * (M + Mpr));
  C1 = C1 - 0.0074 * Math.sin(dr * (M - Mpr)) + 0.0004 * Math.sin(dr * (2 * F + M));
  C1 = C1 - 0.0004 * Math.sin(dr * (2 * F - M)) - 0.0006 * Math.sin(dr * (2 * F + Mpr));
  C1 = C1 + 0.001 * Math.sin(dr * (2 * F - Mpr)) + 0.0005 * Math.sin(dr * (2 * Mpr + M));
  const deltaT =
    T < -11
      ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3
      : -0.000278 + 0.000265 * T + 0.000262 * T2;
  return jd1 + C1 - deltaT;
}

function getNewMoonDay(k: number, timeZone: number): number {
  return Math.floor(newMoonJd(k) + 0.5 + timeZone / 24);
}

function sunLongitude(jdn: number): number {
  const T = (jdn - 2451545.0) / 36525;
  const T2 = T * T;
  const dr = Math.PI / 180;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(dr * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(dr * 2 * M) + 0.00029 * Math.sin(dr * 3 * M);
  let L = (L0 + DL) * dr;
  L -= Math.PI * 2 * Math.floor(L / (Math.PI * 2));
  return L;
}

function getSunLongitudeSector(dayNumber: number, timeZone: number): number {
  return Math.floor((sunLongitude(dayNumber - 0.5 - timeZone / 24) / Math.PI) * 6);
}

function getLunarMonth11(yy: number, timeZone: number): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = Math.floor(off / 29.530588853);
  let nm = getNewMoonDay(k, timeZone);
  const sunLong = getSunLongitudeSector(nm, timeZone);
  if (sunLong >= 9) {
    nm = getNewMoonDay(k - 1, timeZone);
  }
  return nm;
}

function getLeapMonthOffset(a11: number, timeZone: number): number {
  const k = Math.floor((a11 - 2415021.076998695) / 29.530588853 + 0.5);
  let last = 0;
  let i = 1;
  let arc = getSunLongitudeSector(getNewMoonDay(k + i, timeZone), timeZone);
  do {
    last = arc;
    i += 1;
    arc = getSunLongitudeSector(getNewMoonDay(k + i, timeZone), timeZone);
  } while (arc !== last && i < 14);
  return i - 1;
}

function formatIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Converts a non-leap Vietnamese lunar date `(lunarYear, lunarMonth, lunarDay)` in UTC+7
 * to a Gregorian ISO date `"YYYY-MM-DD"`.
 * Returns `null` if `lunarDay` exceeds that lunar month's actual length (e.g. day 30 in a 29-day month).
 */
export function vietnameseLunarToSolarDate(
  lunarYear: number,
  lunarMonth: number,
  lunarDay: number,
): string | null {
  if (
    !Number.isInteger(lunarYear)
    || !Number.isInteger(lunarMonth)
    || !Number.isInteger(lunarDay)
    || lunarMonth < 1
    || lunarMonth > 12
    || lunarDay < 1
    || lunarDay > 30
  ) {
    return null;
  }

  let a11: number;
  let b11: number;
  if (lunarMonth < 11) {
    a11 = getLunarMonth11(lunarYear - 1, VN_TIME_ZONE);
    b11 = getLunarMonth11(lunarYear, VN_TIME_ZONE);
  } else {
    a11 = getLunarMonth11(lunarYear, VN_TIME_ZONE);
    b11 = getLunarMonth11(lunarYear + 1, VN_TIME_ZONE);
  }

  const k = Math.floor(0.5 + (a11 - 2415021.076998695) / 29.530588853);
  let off = lunarMonth - 11;
  if (off < 0) off += 12;

  if (b11 - a11 > 365) {
    const leapOff = getLeapMonthOffset(a11, VN_TIME_ZONE);
    // Regular (non-leap) months after the leap month shift forward by +1 lunation.
    if (off >= leapOff) {
      off += 1;
    }
  }

  const monthStart = getNewMoonDay(k + off, VN_TIME_ZONE);
  const nextMonthStart = getNewMoonDay(k + off + 1, VN_TIME_ZONE);
  const monthLength = nextMonthStart - monthStart;
  if (lunarDay > monthLength) {
    return null;
  }

  const [dd, mm, yy] = jdToDate(monthStart + lunarDay - 1);
  return formatIso(yy, mm, dd);
}

// ---------------------------------------------------------------------------
// Date & normalization helpers
// ---------------------------------------------------------------------------

function parseIsoParts(iso: string): { year: number; month: number; day: number; jd: number; weekday: string } | null {
  const m = ISO_DATE_RE.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(utc.getTime())
    || utc.getUTCFullYear() !== year
    || utc.getUTCMonth() + 1 !== month
    || utc.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    jd: jdFromDate(day, month, year),
    weekday: WEEKDAYS_BY_UTC_DAY[utc.getUTCDay()]!,
  };
}

function normalizeAnchorIso(anchor: Date | string | null | undefined): string | null {
  if (!anchor) return null;
  if (anchor instanceof Date) {
    if (Number.isNaN(anchor.getTime())) return null;
    return anchor.toISOString().slice(0, 10);
  }
  const s = anchor.trim().slice(0, 10);
  return ISO_DATE_RE.test(s) ? s : null;
}

export function normalizeRuleClockRange(
  rule: ScheduleRuleInput,
): { startMinute: number; endMinute: number } | null {
  const start = "startMinute" in rule
    ? rule.startMinute
    : rule.start != null
      ? timingToMinute(rule.start)
      : null;
  const end = "endMinute" in rule
    ? rule.endMinute
    : rule.end != null
      ? timingToMinute(rule.end)
      : null;
  if (start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start < 0 || end > 1440 || start >= end) return null;
  return { startMinute: start, endMinute: end };
}

export function normalizeWindowClockRange(
  window: TimeWindowInput,
): { startMinute: number; endMinute: number } | null {
  const start = "startMinute" in window ? window.startMinute : timingToMinute(window.start);
  const end = "endMinute" in window ? window.endMinute : timingToMinute(window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 1440 || start >= end) return null;
  return { startMinute: start, endMinute: end };
}

/** Normalizes either a Prisma row or a DTO into a client-safe `ScheduleRule` DTO. */
export function toScheduleRuleDto(rule: ScheduleRuleInput): ScheduleRule {
  if (!("startMinute" in rule)) return rule;
  return {
    kind: rule.kind,
    effect: rule.effect,
    label: rule.label,
    intervalDays: rule.intervalDays,
    anchorDate: normalizeAnchorIso(rule.anchorDate),
    month: rule.month,
    day: rule.day,
    durationDays: rule.durationDays,
    start: rule.startMinute === null ? null : timingFromMinute(rule.startMinute),
    end: rule.endMinute === null ? null : timingFromMinute(rule.endMinute),
    note: rule.note,
  };
}

/** Normalizes either a Prisma row or a DTO into a client-safe `TimeWindow` DTO. */
export function toTimeWindowDto(win: TimeWindowInput): TimeWindow {
  if (!("startMinute" in win)) return win;
  return {
    kind: win.kind,
    start: timingFromMinute(win.startMinute),
    end: timingFromMinute(win.endMinute),
    months: [...win.months].sort((a, b) => a - b),
    reason: win.reason,
  };
}

// ---------------------------------------------------------------------------
// Schedule rule & effective opening evaluation
// ---------------------------------------------------------------------------

/** Returns true when a single special schedule rule occurs on `isoDate` (`YYYY-MM-DD`, Vietnam local date). */
export function evaluateScheduleRuleOnDate(rule: ScheduleRuleInput, isoDate: string): boolean {
  const target = parseIsoParts(isoDate);
  if (!target) return false;
  const duration = Math.max(1, Math.min(30, Math.round(rule.durationDays || 1)));

  if (rule.kind === "EVERY_N_DAYS") {
    const interval = rule.intervalDays;
    const anchorIso = normalizeAnchorIso(rule.anchorDate);
    if (!interval || interval < 2 || !anchorIso) return false;
    const anchor = parseIsoParts(anchorIso);
    if (!anchor) return false;
    const delta = target.jd - anchor.jd;
    const mod = ((delta % interval) + interval) % interval;
    return mod === 0;
  }

  if (rule.kind === "SOLAR_YEARLY") {
    if (rule.month == null || rule.day == null) return false;
    // Check both current year and previous year (for multi-day spans crossing Dec -> Jan).
    for (const y of [target.year, target.year - 1]) {
      const startIso = formatIso(y, rule.month, rule.day);
      const start = parseIsoParts(startIso);
      if (!start) continue; // e.g., Feb 29 in a non-leap year
      const diff = target.jd - start.jd;
      if (diff >= 0 && diff < duration) return true;
    }
    return false;
  }

  if (rule.kind === "LUNAR_YEARLY") {
    if (rule.month == null || rule.day == null) return false;
    // A lunar date in lunarYear Y can land in solarYear Y or Y+1 (for month 11/12).
    for (const ly of [target.year, target.year - 1, target.year + 1]) {
      const startIso = vietnameseLunarToSolarDate(ly, rule.month, rule.day);
      if (!startIso) continue;
      const start = parseIsoParts(startIso);
      if (!start) continue;
      const diff = target.jd - start.jd;
      if (diff >= 0 && diff < duration) return true;
    }
    return false;
  }

  return false;
}

/** Returns all special schedule rules active on `isoDate`. */
export function matchingScheduleRulesOnDate<T extends ScheduleRuleInput>(
  scheduleRules: readonly T[] | null | undefined,
  isoDate: string | null | undefined,
): T[] {
  if (!scheduleRules?.length || !isoDate) return [];
  return scheduleRules.filter(rule => evaluateScheduleRuleOnDate(rule, isoDate));
}

/**
 * Single source of truth for effective opening hours on `isoDate` (ADR-71 §5 Step 1).
 * - When `scheduleRules` contains ANY `ONLY_OPEN` rule:
 *     - If `isoDate` is unknown (`null`): returns `UNKNOWN` (fail-closed, never assume open).
 *     - If `isoDate` matches >= 1 `ONLY_OPEN` rule: returns `OPEN` with the matched rule intervals
 *       (or `00:00–24:00` when a matched rule has null start/end).
 *     - Otherwise: returns `CLOSED` (defensively overrides any misconfigured weekly `OPEN` days).
 * - Otherwise falls back to weekly `openingDays[weekday]`.
 */
export function resolveEffectiveOpeningForDate(
  openingDays: readonly OpeningDayEntry[] | null | undefined,
  scheduleRules: readonly ScheduleRuleInput[] | null | undefined,
  isoDate: string | null | undefined,
): OpeningDayEntry | null {
  const onlyOpenRules = (scheduleRules ?? []).filter(r => r.effect === "ONLY_OPEN");
  if (onlyOpenRules.length > 0) {
    if (!isoDate) {
      return { dayOfWeek: "UNKNOWN", status: "UNKNOWN", intervals: [] };
    }
    const target = parseIsoParts(isoDate);
    if (!target) {
      return { dayOfWeek: "UNKNOWN", status: "UNKNOWN", intervals: [] };
    }
    const matched = onlyOpenRules.filter(rule => evaluateScheduleRuleOnDate(rule, isoDate));
    if (matched.length === 0) {
      return { dayOfWeek: target.weekday, status: "CLOSED", intervals: [] };
    }
    const rawIntervals: OpeningIntervalMinute[] = [];
    for (const rule of matched) {
      const hasExplicitStart = "startMinute" in rule ? rule.startMinute !== null : rule.start !== null;
      const hasExplicitEnd = "endMinute" in rule ? rule.endMinute !== null : rule.end !== null;
      if (!hasExplicitStart && !hasExplicitEnd) {
        rawIntervals.push({ opensAtMinute: 0, closesAtMinute: 1440 });
        continue;
      }
      const range = normalizeRuleClockRange(rule);
      if (!range) {
        // Fail-closed: malformed non-null clock bounds on ONLY_OPEN are UNKNOWN, never widened to 24h.
        return { dayOfWeek: target.weekday, status: "UNKNOWN", intervals: [] };
      }
      rawIntervals.push({ opensAtMinute: range.startMinute, closesAtMinute: range.endMinute });
    }
    rawIntervals.sort((a, b) => a.opensAtMinute - b.opensAtMinute || a.closesAtMinute - b.closesAtMinute);
    const merged: OpeningIntervalMinute[] = [];
    for (const iv of rawIntervals) {
      const prev = merged.at(-1);
      if (prev && iv.opensAtMinute <= prev.closesAtMinute) {
        prev.closesAtMinute = Math.max(prev.closesAtMinute, iv.closesAtMinute);
      } else {
        merged.push({ ...iv });
      }
    }
    return { dayOfWeek: target.weekday, status: "OPEN", intervals: merged };
  }

  if (!isoDate || !openingDays?.length) return null;
  const target = parseIsoParts(isoDate);
  if (!target) return null;
  return openingDays.find(d => d.dayOfWeek === target.weekday) ?? null;
}

// ---------------------------------------------------------------------------
// Soft timing evaluation (BEST / AVOID windows + HIGHLIGHT special events)
// ---------------------------------------------------------------------------

export type MatchedSpecialEvent = {
  label: string;
  effect: "ONLY_OPEN" | "HIGHLIGHT";
  clockRange: string | null;
  note: string | null;
};

/** Projects a matched `ScheduleRuleInput` into a display/advisory summary with normalized clock range. */
export function formatMatchedSpecialEvent(rule: ScheduleRuleInput): MatchedSpecialEvent {
  const range = normalizeRuleClockRange(rule);
  return {
    label: rule.label,
    effect: rule.effect,
    clockRange: range ? `${timingFromMinute(range.startMinute)}–${timingFromMinute(range.endMinute)}` : null,
    note: rule.note ?? null,
  };
}

export type VisitTimingEvaluation = {
  /** True when at least one valid `timeWindows` entry applies on this month/destination. */
  hasApplicableTimeWindows: boolean;
  /** Best overlap ratio across applicable `BEST` windows (0..1). */
  bestFit: number;
  /** Total overlap ratio across applicable `AVOID` windows (0..1). */
  avoidHit: number;
  /** True when `isoDate` matches a `HIGHLIGHT` rule AND the visit overlaps its active hours (or all-day). */
  highlightHit: boolean;
  matchedBestReasons: string[];
  matchedAvoidReasons: string[];
  matchedSpecialEvents: MatchedSpecialEvent[];
};

function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function windowAppliesToMonth(months: readonly number[], month: number | null): boolean {
  if (!months || months.length === 0) return true; // ADR-71 §1: [] means all year
  if (month === null) return false;
  return months.includes(month);
}

/**
 * Evaluates a candidate visit `[startMinute, startMinute + durationMinutes)` on `isoDate`
 * against ADR-71 `timeWindows` and `scheduleRules` (ADR-71 §5 Step 3 & Step 4).
 */
export function evaluateVisitTiming(input: {
  timeWindows?: readonly TimeWindowInput[] | null;
  scheduleRules?: readonly ScheduleRuleInput[] | null;
  isoDate: string | null | undefined;
  startMinute: number | null;
  durationMinutes: number;
}): VisitTimingEvaluation {
  const target = input.isoDate ? parseIsoParts(input.isoDate) : null;
  const month = target?.month ?? null;
  const dur = Math.max(1, Math.round(input.durationMinutes || 1));
  const visitStart = input.startMinute;
  const visitEnd = visitStart != null ? visitStart + dur : null;

  const matchedRules = matchingScheduleRulesOnDate(input.scheduleRules, input.isoDate);
  const ruleOverlapsVisit = (rule: ScheduleRuleInput): boolean => {
    if (visitStart == null || visitEnd == null) return true;
    const range = normalizeRuleClockRange(rule);
    if (!range) return true; // all-day special rule
    return overlapMinutes(visitStart, visitEnd, range.startMinute, range.endMinute) > 0;
  };
  const overlappingRules = matchedRules.filter(ruleOverlapsVisit);
  const matchedSpecialEvents: MatchedSpecialEvent[] = overlappingRules.map(formatMatchedSpecialEvent);
  const highlightHit = overlappingRules.some(r => r.effect === "HIGHLIGHT");

  let hasApplicableTimeWindows = false;
  let bestFit = 0;
  let avoidOverlapSum = 0;
  const matchedBestReasons: string[] = [];
  const matchedAvoidReasons: string[] = [];

  for (const win of input.timeWindows ?? []) {
    const range = normalizeWindowClockRange(win);
    if (!range) continue;
    if (!windowAppliesToMonth(win.months, month)) continue;
    hasApplicableTimeWindows = true;
    if (visitStart == null || visitEnd == null) continue;

    const ov = overlapMinutes(visitStart, visitEnd, range.startMinute, range.endMinute);
    if (ov <= 0) continue;

    if (win.kind === "BEST") {
      const denom = Math.max(1, Math.min(dur, range.endMinute - range.startMinute));
      const ratio = Math.min(1, ov / denom);
      if (ratio > bestFit) bestFit = ratio;
      if (win.reason && !matchedBestReasons.includes(win.reason)) {
        matchedBestReasons.push(win.reason);
      }
    } else if (win.kind === "AVOID") {
      avoidOverlapSum += ov;
      if (win.reason && !matchedAvoidReasons.includes(win.reason)) {
        matchedAvoidReasons.push(win.reason);
      }
    }
  }

  const avoidHit = Math.min(1, avoidOverlapSum / dur);

  return {
    hasApplicableTimeWindows,
    bestFit,
    avoidHit,
    highlightHit,
    matchedBestReasons,
    matchedAvoidReasons,
    matchedSpecialEvents,
  };
}
