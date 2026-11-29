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

const addDays = (iso: string, delta: number) => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
};
const shortDate = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

export type AccessClock = { date: string; minute: number };

/**
 * Ticket 07 (ADR-59 §4) ACCESS_LEG_FIT: the plan must start after the bus arrives plus vehicle pickup, end before the
 * return bus minus a buffer, and every night between arrival and departure needs a planned bed. Unknown clocks: INSUFFICIENT_DATA.
 */
export function validateAccessLegFit(input: {
  result: PlannerResult;
  arrival: AccessClock | null;
  departure: AccessClock | null;
  pickupMinutes: number;
  bufferMinutes: number;
}, collector = redLineCollector()) {
  const { result, arrival, departure } = input;
  const days = result.days.filter(day => day.date);
  if (!arrival || !departure || days.length !== result.days.length) {
    collector.add("ACCESS_LEG_FIT", "INSUFFICIENT_DATA", { code: "ACCESS_CLOCK_UNKNOWN", message: "Chưa có đủ ngày giờ của chặng xe khách hoặc ngày của lịch để đối chiếu.", day: null, destinationId: null });
    return collector;
  }
  const first = days[0]!;
  const last = days.at(-1)!;
  const firstStart = first.stops[0]?.arrivalMinute ?? result.journeyPlan?.legs.find(leg => leg.day === first.day && leg.kind === "OUTBOUND")?.startMinute ?? null;
  const ready = arrival.minute + input.pickupMinutes;
  if (first.date! < arrival.date || (first.date === arrival.date && firstStart !== null && firstStart < ready)) {
    collector.add("ACCESS_LEG_FIT", "VIOLATION", { code: "STARTS_BEFORE_ARRIVAL", message: `Ngày ${first.day} bắt đầu ${firstStart === null ? "" : `lúc ${clock(firstStart)} `}trong khi xe khách tới ${shortDate(arrival.date)} lúc ${clock(arrival.minute)} (nhận xe xong khoảng ${clock(ready)}).`, day: first.day, destinationId: null, hint: `Cho ngày ${first.day} bắt đầu từ ${clock(ready)}: bớt điểm buổi sáng hoặc dời sang ngày sau.` });
  }
  const lastEnd = result.journeyPlan?.legs.find(leg => leg.day === last.day && leg.kind === "RETURN")?.endMinute ?? last.stops.at(-1)?.departureMinute ?? null;
  const deadline = departure.minute - input.bufferMinutes;
  if (last.date! > departure.date || (last.date === departure.date && lastEnd !== null && lastEnd > deadline)) {
    collector.add("ACCESS_LEG_FIT", "VIOLATION", { code: "ENDS_AFTER_DEPARTURE", message: `Ngày ${last.day} kết thúc ${lastEnd === null ? "" : `khoảng ${clock(lastEnd)} `}trong khi xe về chạy ${shortDate(departure.date)} lúc ${clock(departure.minute)}.`, day: last.day, destinationId: null, hint: `Kết thúc ngày ${last.day} trước ${clock(deadline)}: bớt điểm cuối hoặc dời lên ngày trước.` });
  }
  // Every night from the arrival date to the night before the return bus leaves needs a planned bed in the itinerary.
  const planned = new Set(days.slice(0, -1).map(day => day.date!));
  for (let night = arrival.date; night < departure.date; night = addDays(night, 1)) {
    if (!planned.has(night)) collector.add("ACCESS_LEG_FIT", "VIOLATION", { code: "NIGHT_NOT_PLANNED", message: `Đêm ${shortDate(night)} nằm giữa giờ xe tới và giờ xe về nhưng chưa có trong lịch, nên chưa có chỗ ngủ.`, day: null, destinationId: null, hint: `Đưa ngày ${shortDate(night)} vào lịch (ngày đến hoặc ngày về có hoạt động và nơi ngủ).` });
  }
  collector.add("ACCESS_LEG_FIT", "PASS");
  return collector;
}

/** Ticket 07 OVERNIGHT_FIT: each night is anchored to a lodging town near the day's last stop, with a routed check-in leg. */
export function validateOvernightFit(input: { result: PlannerResult; maxDistanceKm?: number; lodgingTowns: ReadonlySet<string>; wantedTowns?: ReadonlyMap<number, string> }, collector = redLineCollector()) {
  const { result } = input;
  const maxKm = input.maxDistanceKm ?? 15;
  for (const day of result.days.slice(0, -1)) {
    if (!day.stops.length) continue;
    const stay = result.journeyPlan?.overnightStays?.find(item => item.day === day.day);
    const lastStop = day.stops.at(-1)!;
    if (!stay) { collector.add("OVERNIGHT_FIT", "INSUFFICIENT_DATA", { code: "LODGING_UNKNOWN", message: `Đêm ngày ${day.day} chưa được neo vào thị trấn có chỗ ở.`, day: day.day, destinationId: lastStop.destination.id }); continue; }
    if (!input.lodgingTowns.has(stay.area)) collector.add("OVERNIGHT_FIT", "VIOLATION", { code: "NO_LODGING_TOWN", message: `Đêm ngày ${day.day} ở ${stay.area}, chưa phải thị trấn có chỗ ở quen thuộc.`, day: day.day, destinationId: lastStop.destination.id, hint: `Kết thúc ngày ${day.day} gần một thị trấn có chỗ ở.` });
    const wanted = input.wantedTowns?.get(day.day);
    // Ticket 09: the town the design chose for the night must be where the day actually ends.
    if (wanted && wanted.normalize("NFC").toLocaleLowerCase("vi") !== stay.area.normalize("NFC").toLocaleLowerCase("vi")) collector.add("OVERNIGHT_FIT", "VIOLATION", { code: "OVERNIGHT_TOWN_MISMATCH", message: `Ngày ${day.day} định ngủ ở ${wanted} nhưng điểm cuối ngày gần ${stay.area} hơn.`, day: day.day, destinationId: lastStop.destination.id, hint: `Kết thúc ngày ${day.day} bằng một điểm gần ${wanted}, hoặc đổi nơi ngủ sang ${stay.area}.` });
    if (stay.distanceFromLastStopKm > maxKm) collector.add("OVERNIGHT_FIT", "VIOLATION", { code: "LODGING_FAR", message: `Ngày ${day.day} kết thúc ở ${lastStop.destination.name} nhưng chỗ ngủ ở ${stay.area}, cách khoảng ${Math.round(stay.distanceFromLastStopKm)} km.`, day: day.day, destinationId: lastStop.destination.id, hint: `Đổi điểm cuối ngày ${day.day} cho gần ${stay.area}, hoặc chọn nơi ngủ gần ${lastStop.destination.name}.` });
    if (stay.distanceFromLastStopKm > 1 && stay.checkinRoute?.status !== "VERIFIED") collector.add("OVERNIGHT_FIT", "INSUFFICIENT_DATA", { code: "CHECKIN_ROUTE_UNKNOWN", message: `Quãng từ ${lastStop.destination.name} về chỗ ngủ ngày ${day.day} chưa được định tuyến.`, day: day.day, destinationId: lastStop.destination.id });
    collector.add("OVERNIGHT_FIT", "PASS");
  }
  return collector;
}

export type TravelMinutes = (fromId: string, toId: string) => number | null;

/** Order cost of an open path; null when a pair has no cached road time. */
function pathMinutes(ids: readonly string[], travel: TravelMinutes): number | null {
  let total = 0;
  for (let i = 1; i < ids.length; i++) {
    const minutes = travel(ids[i - 1]!, ids[i]!);
    if (minutes === null) return null;
    total += minutes;
  }
  return total;
}

/** 2-opt over an open path; index 0 is fixed, and the last index too when `fixedEnd`. */
export function bestOpenPath(ids: readonly string[], travel: TravelMinutes, fixedEnd = false): string[] | null {
  let best = [...ids];
  let bestCost = pathMinutes(best, travel);
  if (bestCost === null) return null;
  const lastMovable = fixedEnd ? best.length - 2 : best.length - 1;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < lastMovable; i++) {
      for (let j = i + 1; j <= lastMovable; j++) {
        const candidate = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const cost = pathMinutes(candidate, travel);
        if (cost !== null && cost < bestCost - 0.5) { best = candidate; bestCost = cost; improved = true; }
      }
    }
  }
  return best;
}

/**
 * Ticket 07 BACKTRACK on real road minutes (DestinationTravelTime), never straight lines. A day starts at the previous day's
 * last stop (day 1: its first stop); the last day and traveler-locked overnight days keep their last stop. Excess over the
 * 2-opt order above max(20 min, 25 %) is a violation, with the better order as the repair hint.
 */
export function validateBacktrack(input: { result: PlannerResult; travel: TravelMinutes | null; lockedEndDays?: ReadonlySet<number> }, collector = redLineCollector()) {
  const { result } = input;
  if (!input.travel) {
    collector.add("BACKTRACK", "INSUFFICIENT_DATA", { code: "ROAD_TIMES_UNKNOWN", message: "Chưa có thời gian đường thật giữa các điểm để kiểm đi ngược đường.", day: null, destinationId: null });
    return collector;
  }
  const travel = input.travel;
  const names = new Map(result.days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop.destination.name] as const)));
  result.days.forEach((day, index) => {
    const ids = day.stops.map(stop => stop.destination.id);
    const previousLast = index > 0 ? result.days[index - 1]!.stops.at(-1)?.destination.id : undefined;
    const path = previousLast ? [previousLast, ...ids] : ids;
    if (path.length < 3) return;
    const fixedEnd = index === result.days.length - 1 || Boolean(input.lockedEndDays?.has(day.day));
    const given = pathMinutes(path, travel);
    const better = bestOpenPath(path, travel, fixedEnd);
    if (given === null || !better) { collector.add("BACKTRACK", "INSUFFICIENT_DATA", { code: "ROAD_TIMES_UNKNOWN", message: `Ngày ${day.day} có cặp điểm chưa có thời gian đường thật.`, day: day.day, destinationId: null }); return; }
    const bestCost = pathMinutes(better, travel)!;
    const excess = given - bestCost;
    if (excess > Math.max(20, bestCost * 0.25)) {
      const order = better.slice(previousLast ? 1 : 0);
      collector.add("BACKTRACK", "VIOLATION", { code: "BACKTRACK", message: `Ngày ${day.day} đi vòng ngược đường, mất thêm khoảng ${Math.round(excess)} phút so với thứ tự hợp lý.`, day: day.day, destinationId: null, hint: `Thứ tự gợi ý ngày ${day.day}: ${order.map(id => names.get(id) ?? id).join(" → ")} (bớt khoảng ${Math.round(excess)} phút).`, order });
    }
  });
  collector.add("BACKTRACK", "PASS");
  return collector;
}
