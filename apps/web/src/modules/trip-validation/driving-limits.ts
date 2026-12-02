import type { JourneyPlan } from "../trip-origin/journey-route-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { TripValidation, ValidationAdvisory } from "./trip-validation";

/**
 * Owner decision 2026-12-02 (second round): long or night driving is a yellow notice, never a block — travelers from far
 * away need long drives. Hours of driving per day above which the notice appears.
 */
export const DAILY_DRIVING_ADVISE_HOURS: Record<TripRequirementInput["transport"], number> = { CAR: 8, MOTORCYCLE: 8 };
/** Night window 22:00–05:00, in minutes of the day. */
export const NIGHT_START_MINUTE = 22 * 60;
export const NIGHT_END_MINUTE = 5 * 60;

type Leg = JourneyPlan["legs"][number];

const hoursText = (seconds: number) => `${Math.round(seconds / 360) / 10} giờ`;
const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(Math.round(minute) % 60).padStart(2, "0")}`;

/** Deterministic notices over the journey legs; legs without data are skipped (other checks already report them). */
export function drivingAdvisories(transport: TripRequirementInput["transport"], legs: readonly Leg[]): ValidationAdvisory[] {
  const hours = DAILY_DRIVING_ADVISE_HOURS[transport];
  const vehicle = transport === "MOTORCYCLE" ? "xe máy" : "ô tô";
  const advisories: ValidationAdvisory[] = [];
  const byDay = new Map<number, Leg[]>();
  for (const leg of legs) byDay.set(leg.day, [...(byDay.get(leg.day) ?? []), leg]);

  for (const [day, dayLegs] of [...byDay.entries()].sort(([a], [b]) => a - b)) {
    const known = dayLegs.reduce((sum, leg) => sum + (leg.route.durationSeconds ?? 0), 0);
    if (known > hours * 3600) {
      advisories.push({ reasonCode: "DAILY_DRIVING_LONG", dayIndex: day,
        message: `Ngày ${day} lái ${vehicle} khoảng ${hoursText(known)}, quá mức nên đi là ${hours} giờ mỗi ngày. Cân nhắc nghỉ lại dọc đường, bớt điểm hoặc đi xe khách.` });
    }
    for (const leg of dayLegs) {
      if (leg.startMinute === null || leg.route.durationSeconds === null) continue;
      const end = leg.startMinute + leg.route.durationSeconds / 60;
      if (leg.startMinute >= NIGHT_END_MINUTE && end <= NIGHT_START_MINUTE) continue;
      advisories.push({ reasonCode: "NIGHT_DRIVING", dayIndex: day, ...(leg.to.kind === "ATTRACTION" ? { affectedVisitId: leg.to.destinationId } : {}),
        message: `Ngày ${day}: chặng ${clock(leg.startMinute)}–${clock(end)} có lái ${vehicle} trong khung 22:00–05:00, nhất là đường đèo. Cân nhắc khởi hành sau 05:00 hoặc kết thúc trước 22:00.` });
    }
  }
  return advisories;
}

/** Adds the driving notices; groups and `canConfirm` are unchanged. */
export function withDrivingAdvisories(validation: TripValidation, transport: TripRequirementInput["transport"], legs: readonly Leg[]): TripValidation {
  const advisories = drivingAdvisories(transport, legs);
  if (!advisories.length) return validation;
  return { ...validation, advisories: [...(validation.advisories ?? []), ...advisories] };
}
