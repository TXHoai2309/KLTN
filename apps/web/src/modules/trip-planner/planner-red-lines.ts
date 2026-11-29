import { RED_LINE_KEYS, redLineCheckSchema, type CheckStatus, type PlannerResult, type RedLineCheck, type RedLineIssue, type RedLineKey } from "./planner-contract";
import { resolveSunset, type PlanningPolicy, type SunsetLookup } from "./planning-policy";

/**
 * Ticket 06/07 (ADR-59 §4): red lines checked by the server. Same PASS / VIOLATION / INSUFFICIENT_DATA vocabulary as the
 * Constraint Validator, kept apart from `checks` so they never take away Save (ADR-57). Missing data is never a pass.
 */
export { RED_LINE_KEYS, redLineCheckSchema, type RedLineCheck, type RedLineIssue, type RedLineKey };

const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(Math.round(minute) % 60).padStart(2, "0")}`;
const rank: Record<CheckStatus, number> = { PASS: 0, INSUFFICIENT_DATA: 1, VIOLATION: 2 };

export function redLineCollector() {
  const checks = new Map<RedLineKey, RedLineCheck>();
  return {
    add(key: RedLineKey, status: CheckStatus, issue?: RedLineIssue) {
      const check = checks.get(key) ?? { key, status: "PASS" as CheckStatus, issues: [] };
      if (rank[status] > rank[check.status]) check.status = status;
      if (issue && check.issues.length < 40) check.issues.push(issue);
      checks.set(key, check);
    },
    list: (keys: readonly RedLineKey[]) => keys.map(key => checks.get(key) ?? { key, status: "PASS" as CheckStatus, issues: [] }),
  };
}

export type DayLunch = { startMinute: number; endMinute: number } | null;

/** Driving minutes of a day: the journey legs when the plan has them, else the stops' inbound routes. Null when a leg is unrouted. */
export function dayDriveMinutes(result: PlannerResult, dayNo: number): { total: number; longest: number } | null {
  const legs = result.journeyPlan?.legs.filter(leg => leg.day === dayNo);
  // A journey leg that already includes roadside rests (ADR-55 rest policy) is not one unbroken stretch.
  const items = legs?.length
    ? legs.map(leg => ({ seconds: leg.route.durationSeconds, rested: (leg.restMinutes ?? 0) > 0 }))
    : (result.days.find(day => day.day === dayNo)?.stops ?? []).filter(stop => stop.inbound).map(stop => ({ seconds: stop.inbound!.durationSeconds, rested: false }));
  if (items.some(item => item.seconds === null)) return null;
  const minutes = items.map(item => ({ value: Math.round(item.seconds! / 60), rested: item.rested }));
  const unbroken = minutes.filter(item => !item.rested).map(item => item.value);
  return { total: minutes.reduce((sum, item) => sum + item.value, 0), longest: unbroken.length ? Math.max(...unbroken) : 0 };
}

/** When the party reaches the place it sleeps (or home on the last day), from routed clocks only. */
export function arrivalAtSleepMinute(result: PlannerResult, dayNo: number, lunch: DayLunch): number | null {
  const day = result.days.find(item => item.day === dayNo);
  if (!day) return null;
  const legs = result.journeyPlan?.legs.filter(leg => leg.day === dayNo) ?? [];
  const returning = legs.find(leg => leg.kind === "RETURN");
  if (returning) return returning.endMinute;
  const lastEnd = day.stops.at(-1)?.departureMinute ?? legs.find(leg => leg.kind === "OUTBOUND")?.endMinute ?? null;
  if (lastEnd === null) return null;
  // A lunch taken after the last stop delays the drive to bed, but only a real midday one (a 16:00 "lunch" is MEAL_WINDOW's problem).
  const afterLunch = lunch && lunch.startMinute >= lastEnd && lunch.startMinute <= 14 * 60 ? lunch.endMinute : lastEnd;
  const checkin = result.journeyPlan?.overnightStays?.find(stay => stay.day === dayNo)?.checkinRoute;
  const checkinMinutes = checkin?.status === "VERIFIED" && checkin.durationSeconds !== null ? Math.round(checkin.durationSeconds / 60) : 0;
  return afterLunch + checkinMinutes;
}

export function validateMealDaylightDrive(input: {
  result: PlannerResult;
  policy: PlanningPolicy;
  lunchByDay: ReadonlyMap<number, DayLunch>;
  sunset?: SunsetLookup;
}, collector = redLineCollector()) {
  const { result, policy } = input;
  for (const day of result.days) {
    const stops = day.stops;
    const lunch = input.lunchByDay.get(day.day) ?? null;
    // MEAL_WINDOW: a day whose activities span noon needs a lunch that starts inside the party's window.
    const first = stops[0]?.arrivalMinute ?? null;
    const last = stops.at(-1)?.departureMinute ?? null;
    if (stops.length > 0 && (first === null || last === null)) collector.add("MEAL_WINDOW", "INSUFFICIENT_DATA", { code: "TIME_UNKNOWN", message: `Ngày ${day.day} chưa có đủ giờ để kiểm bữa trưa.`, day: day.day, destinationId: null });
    else if (first !== null && last !== null && first <= 12 * 60 && last >= 13 * 60) {
      if (!lunch) collector.add("MEAL_WINDOW", "VIOLATION", { code: "LUNCH_MISSING", message: `Ngày ${day.day} không có chỗ cho bữa trưa giữa các điểm.`, day: day.day, destinationId: null, hint: `Bớt hoặc rút ngắn một điểm buổi sáng ngày ${day.day} để ăn trưa trước ${clock(policy.lunchWindow.latestStartMinute)}.` });
      else if (lunch.startMinute > policy.lunchWindow.latestStartMinute) collector.add("MEAL_WINDOW", "VIOLATION", { code: "LUNCH_LATE", message: `Ngày ${day.day} ăn trưa lúc ${clock(lunch.startMinute)}, muộn hơn ${clock(policy.lunchWindow.latestStartMinute)}.`, day: day.day, destinationId: null, hint: `Đưa điểm dài nhất buổi sáng ngày ${day.day} sang buổi chiều hoặc bớt một điểm để ăn trưa trước ${clock(policy.lunchWindow.latestStartMinute)}.` });
      else collector.add("MEAL_WINDOW", "PASS");
    }

    // DAILY_DRIVE: total and single-leg driving against the party's thresholds.
    const drive = dayDriveMinutes(result, day.day);
    if (drive === null) collector.add("DAILY_DRIVE", "INSUFFICIENT_DATA", { code: "ROUTE_UNKNOWN", message: `Ngày ${day.day} có chặng chưa được định tuyến nên chưa kiểm được giờ lái.`, day: day.day, destinationId: null });
    else {
      if (drive.total > policy.maxDailyDriveMinutes) collector.add("DAILY_DRIVE", "VIOLATION", { code: "DAILY_DRIVE_TOO_LONG", message: `Ngày ${day.day} lái khoảng ${Math.floor(drive.total / 60)} giờ ${drive.total % 60} phút, quá ngưỡng ${Math.floor(policy.maxDailyDriveMinutes / 60)} giờ ${policy.maxDailyDriveMinutes % 60} phút của đoàn.`, day: day.day, destinationId: null, hint: `Bớt điểm xa nhất của ngày ${day.day} hoặc đổi nơi ngủ để chia quãng đường.` });
      if (drive.longest > policy.maxLegMinutes) collector.add("DAILY_DRIVE", "VIOLATION", { code: "LEG_TOO_LONG", message: `Ngày ${day.day} có chặng liền khoảng ${drive.longest} phút, dài hơn ${policy.maxLegMinutes} phút nên dừng nghỉ.`, day: day.day, destinationId: null, hint: `Chèn một điểm dừng ngắn hoặc khối nghỉ giữa chặng dài nhất ngày ${day.day}.` });
      collector.add("DAILY_DRIVE", "PASS");
    }

    // DAYLIGHT: reach the bed (or home) before that day's sunset minus the party's buffer.
    const arrival = arrivalAtSleepMinute(result, day.day, lunch);
    const anchor = result.journeyPlan?.overnightStays?.find(stay => stay.day === day.day) ?? stops.at(-1)?.destination ?? result.requirement.journey?.origin ?? null;
    const sunset = anchor ? resolveSunset(day.date, anchor, input.sunset) : null;
    if (arrival === null || !sunset) collector.add("DAYLIGHT", "INSUFFICIENT_DATA", { code: "DAYLIGHT_UNKNOWN", message: `Ngày ${day.day} chưa đủ dữ liệu giờ tới chỗ ngủ hoặc giờ mặt trời lặn.`, day: day.day, destinationId: null });
    else if (arrival > sunset.minute - policy.darkBufferMinutes) collector.add("DAYLIGHT", "VIOLATION", { code: "ARRIVE_AFTER_DARK", message: `Ngày ${day.day} tới nơi khoảng ${clock(arrival)}, sau giờ trời tối (${clock(sunset.minute)}, ${sunset.source}).`, day: day.day, destinationId: null, hint: `Bớt điểm cuối ngày ${day.day} hoặc chọn nơi ngủ gần hơn để tới trước ${clock(sunset.minute - policy.darkBufferMinutes)}.` });
    else collector.add("DAYLIGHT", "PASS");
  }
  return collector;
}
