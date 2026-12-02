import type { JourneyPlan } from "../trip-origin/journey-route-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { TripValidation, ValidationAdvisory, ValidationFinding } from "./trip-validation";

/** Owner-approved 2026-12-02. Hours of driving per day: above `advise` is a notice, above `block` stops Save. */
export const DAILY_DRIVING_LIMITS: Record<TripRequirementInput["transport"], { advise: number; block: number; nightBlocks: boolean }> = {
  MOTORCYCLE: { advise: 6, block: 8, nightBlocks: true },
  CAR: { advise: 8, block: 10, nightBlocks: false },
};
/** Night window 22:00–05:00, in minutes of the day. */
export const NIGHT_START_MINUTE = 22 * 60;
export const NIGHT_END_MINUTE = 5 * 60;

type Leg = JourneyPlan["legs"][number];

/** Violations that no choice or order of stops can remove; the planner still reports them but does not drop stops for them. */
export const UNAVOIDABLE_DRIVING_CODES: ReadonlySet<string> = new Set(["DRIVING_LEG_TOO_LONG", "NIGHT_DEPARTURE"]);

const hoursText = (seconds: number) => `${Math.round(seconds / 360) / 10} giờ`;
const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(Math.round(minute) % 60).padStart(2, "0")}`;
const endpoints = (leg: Leg) => ({
  ...(leg.from.kind === "ATTRACTION" ? { fromVisitId: leg.from.destinationId } : {}),
  ...(leg.to.kind === "ATTRACTION" ? { toVisitId: leg.to.destinationId } : {}),
});

/** Deterministic daily driving checks over the journey legs; no routing calls. */
export function drivingLimitChecks(transport: TripRequirementInput["transport"], legs: readonly Leg[]): { findings: ValidationFinding[]; advisories: ValidationAdvisory[] } {
  const limit = DAILY_DRIVING_LIMITS[transport];
  const vehicle = transport === "MOTORCYCLE" ? "xe máy" : "ô tô";
  const findings: ValidationFinding[] = [];
  const advisories: ValidationAdvisory[] = [];

  const byDay = new Map<number, Leg[]>();
  for (const leg of legs) byDay.set(leg.day, [...(byDay.get(leg.day) ?? []), leg]);

  for (const [day, dayLegs] of [...byDay.entries()].sort(([a], [b]) => a - b)) {
    const known = dayLegs.reduce((sum, leg) => sum + (leg.route.durationSeconds ?? 0), 0);
    const unknown = dayLegs.some(leg => leg.route.durationSeconds === null);
    const longest = dayLegs.reduce<Leg | null>((best, leg) => (leg.route.durationSeconds ?? 0) > (best?.route.durationSeconds ?? 0) ? leg : best, null);
    if (longest?.route.durationSeconds != null && longest.route.durationSeconds > limit.block * 3600) {
      // One drive alone is over the limit: dropping or reordering stops cannot fix it.
      findings.push({ group: "travelTime", status: "VIOLATION", reasonCode: "DRIVING_LEG_TOO_LONG", dayIndex: day, ...endpoints(longest),
        message: `Ngày ${day}: riêng chặng ${longest.kind === "OUTBOUND" ? "đi" : longest.kind === "RETURN" ? "về" : "di chuyển"} đã lái ${vehicle} khoảng ${hoursText(longest.route.durationSeconds)}, vượt giới hạn ${limit.block} giờ mỗi ngày. Hãy nghỉ lại một đêm dọc đường hoặc đi xe khách lên Hà Giang.` });
    } else if (known > limit.block * 3600) {
      findings.push({ group: "travelTime", status: "VIOLATION", reasonCode: "DAILY_DRIVING_LIMIT", dayIndex: day,
        message: `Ngày ${day} lái ${vehicle} khoảng ${hoursText(known)}, vượt giới hạn ${limit.block} giờ mỗi ngày. Hãy thêm ngày, bớt điểm hoặc chuyển điểm sang ngày khác.` });
    } else if (unknown) {
      findings.push({ group: "travelTime", status: "INSUFFICIENT_DATA", reasonCode: "DRIVING_HOURS_UNKNOWN", dayIndex: day,
        message: `Ngày ${day} có chặng chưa có thời gian di chuyển nên chưa kiểm tra được tổng giờ lái.` });
    } else if (known > limit.advise * 3600) {
      advisories.push({ reasonCode: "DAILY_DRIVING_LONG", dayIndex: day,
        message: `Ngày ${day} lái ${vehicle} khoảng ${hoursText(known)}, quá mức nên đi là ${limit.advise} giờ. Cân nhắc bớt điểm hoặc thêm ngày.` });
    }

    for (const leg of dayLegs) {
      if (leg.startMinute === null || leg.route.durationSeconds === null) continue;
      const end = leg.startMinute + leg.route.durationSeconds / 60;
      if (leg.startMinute >= NIGHT_END_MINUTE && end <= NIGHT_START_MINUTE) continue;
      const message = `Ngày ${day}: chặng ${clock(leg.startMinute)}–${clock(end)} có lái ${vehicle} trong khung 22:00–05:00. Hãy khởi hành sau 05:00 hoặc kết thúc trước 22:00.`;
      // Leaving before 05:00 on Day 1 is the traveler's departure clock, which the planner never moves.
      const reasonCode = leg.kind === "OUTBOUND" && leg.startMinute < NIGHT_END_MINUTE ? "NIGHT_DEPARTURE" : "NIGHT_DRIVING";
      if (limit.nightBlocks) findings.push({ group: "travelTime", status: "VIOLATION", reasonCode, message, dayIndex: day, ...endpoints(leg) });
      else advisories.push({ reasonCode, message, dayIndex: day, ...(leg.to.kind === "ATTRACTION" ? { affectedVisitId: leg.to.destinationId } : {}) });
    }
  }
  return { findings, advisories };
}

/** Adds the driving checks to the travel-time group; any violation or missing data keeps the trip unconfirmable. */
export function withDrivingLimits(validation: TripValidation, transport: TripRequirementInput["transport"], legs: readonly Leg[]): TripValidation {
  const { findings, advisories } = drivingLimitChecks(transport, legs);
  if (!findings.length && !advisories.length) return validation;
  const travel = validation.groups.travelTime;
  const status = travel.status === "VIOLATION" || findings.some(finding => finding.status === "VIOLATION") ? "VIOLATION"
    : travel.status === "INSUFFICIENT_DATA" || findings.length ? "INSUFFICIENT_DATA" : travel.status;
  // The planner's journey check already carries these violations (without their day); keep one copy, the one naming its day.
  const ours = new Set(findings.map(finding => finding.message));
  return {
    ...validation,
    groups: { ...validation.groups, travelTime: { status, findings: [...travel.findings.filter(finding => !ours.has(finding.message)), ...findings] } },
    canConfirm: validation.canConfirm && status === "SATISFIED",
    ...(advisories.length || validation.advisories?.length ? { advisories: [...(validation.advisories ?? []), ...advisories] } : {}),
  };
}
