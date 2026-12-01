import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerCheck, PlannerDay } from "../trip-planner/planner-contract";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import type { AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import type { JourneyPlan } from "./journey-route-contract";
import {
  SYSTEM_SCHEDULED_DEFAULTS,
  type OriginSelection,
  type WayToHaGiang,
} from "./trip-origin-contract";

export type SystemScheduledSourceDay = {
  dayIndex: number;
  startMinute: number | null;
  endMinute: number | null;
  stops: PlannerCandidate[];
};

export type CoachLegSummary = {
  homeLabel: string;
  hubLabel: string;
  isSampleHaNoi: boolean;
  outbound: {
    departDate: string;
    departMinute: number;
    arriveDate: string;
    arriveMinute: number;
    durationMinutes: number;
    distanceKm?: number | null;
    isEstimate: true;
  };
  return: {
    arrivalAtHubMinute: number | null;
    departDate: string | null;
    departMinute: number | null;
    arriveDate: string | null;
    arriveMinute: number | null;
    durationMinutes: number;
    distanceKm?: number | null;
    nextMorning: boolean;
    departNextDay?: boolean;
    spillsPastMidnight?: boolean;
    spillsPast2Am?: boolean;
    lateReturnAdvisory?: string | null;
    label: string | null;
    isEstimate: true;
  };
  multiModal?: {
    kind: "FLIGHT_COACH" | "TRAIN_COACH";
    hubCity: string;
    airportCode?: string;
    airportName?: string;
    flightVerifiedStatus?: "AVAILABLE" | "NO_RESULTS" | "UNAVAILABLE";
    flightNote?: string | null;
  };
  accessLeg: AccessLegPart;
};

export type OwnVehicleLegSummary = {
  homeLabel: string;
  outboundTravelDayAdded: boolean;
  returnTravelDayAdded: boolean;
  outboundDurationMinutes: number | null;
  returnDurationMinutes: number | null;
};

export type SystemPlannerWarning = {
  code: string;
  day: number | null;
  destinationId: string | null;
  message: string;
};

export type SystemScheduledPlanResult = {
  wayToHaGiang: WayToHaGiang;
  homeOrigin: OriginSelection;
  requirement: TripRequirementInput;
  days: PlannerDay[];
  checks: PlannerCheck[];
  stopStatuses: Map<string, PlannerDay["stops"][number]["validationStatus"]>;
  journeyPlan: JourneyPlan;
  travelOnlyDays: readonly number[];
  warnings: SystemPlannerWarning[];
  dayOffset: number;
  coach: CoachLegSummary | null;
  ownVehicle: OwnVehicleLegSummary | null;
};

export function minuteToHHMM(minute: number): string {
  const normalized = ((Math.round(minute) % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

function ceilToStep(minute: number, step: number): number {
  return Math.ceil(minute / step) * step;
}

export type ReturnCoachSelection = {
  departMinute: number | null;
  nextMorning: boolean;
  departNextDay: boolean;
  spillsPastMidnight: boolean;
  spillsPast2Am: boolean;
  label: string | null;
  lateReturnAdvisory: string | null;
};

/**
 * ADR-66 §2 flexible return coach selector from TP Hà Giang hub:
 * - Standard evening window 19:00–22:00 with 60-min buffer after hub arrival.
 * - If hub arrival + buffer exceeds 22:00 (even spilling past midnight or past 02:00),
 *   NEVER silently adds +1 day / hotel night (`nextMorning: false`). Keeps return attached
 *   to Day N and emits a clear non-blocking `lateReturnAdvisory` so the traveler can keep
 *   all stops or ask to trim Day N to return earlier.
 */
export function selectReturnCoachDeparture(arrivalAtHubMinute: number | null): ReturnCoachSelection {
  if (arrivalAtHubMinute == null || !Number.isFinite(arrivalAtHubMinute) || arrivalAtHubMinute < 0) {
    return {
      departMinute: null,
      nextMorning: false,
      departNextDay: false,
      spillsPastMidnight: false,
      spillsPast2Am: false,
      label: null,
      lateReturnAdvisory: null,
    };
  }
  const ready = Math.max(0, Math.round(arrivalAtHubMinute)) + SYSTEM_SCHEDULED_DEFAULTS.coachReturnBufferMinutes;
  if (ready <= SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowEndMinute) {
    const slot = Math.max(
      SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowStartMinute,
      ceilToStep(ready, SYSTEM_SCHEDULED_DEFAULTS.coachReturnSlotStepMinutes),
    );
    const clamped = Math.min(SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowEndMinute, slot);
    return {
      departMinute: clamped,
      nextMorning: false,
      departNextDay: false,
      spillsPastMidnight: false,
      spillsPast2Am: false,
      label: `Tối ${minuteToHHMM(clamped)}`,
      lateReturnAdvisory: null,
    };
  }
  const slot = ceilToStep(ready, SYSTEM_SCHEDULED_DEFAULTS.coachReturnSlotStepMinutes);
  if (slot < 1440) {
    const clockText = minuteToHHMM(slot);
    return {
      departMinute: slot,
      nextMorning: false,
      departNextDay: false,
      spillsPastMidnight: false,
      spillsPast2Am: false,
      label: `Đêm muộn ${clockText}`,
      lateReturnAdvisory: `Chuyến xe về dự kiến rời TP Hà Giang khá muộn (khoảng ${clockText}) để giữ đủ điểm ngày cuối; bạn nhớ xác nhận trước với nhà xe hoặc nhắn mình nếu muốn bớt điểm để về sớm hơn.`,
    };
  }
  const departMinute = slot % 1440;
  const clockText = minuteToHHMM(departMinute);
  const spillsPast2Am = slot > 1440 + 120;
  return {
    departMinute,
    nextMorning: false,
    departNextDay: true,
    spillsPastMidnight: true,
    spillsPast2Am,
    label: `Rạng sáng hôm sau (${clockText})`,
    lateReturnAdvisory: spillsPast2Am
      ? `Lịch ngày cuối dự kiến lấn khá muộn sang khoảng ${clockText} rạng sáng hôm sau — dễ mệt và ít chuyến xe đêm. Mình vẫn xếp giữ đủ điểm theo yêu cầu; bạn có muốn mình bớt hoặc đổi nhẹ lịch ngày cuối để về sớm hơn không?`
      : `Lịch ngày cuối dự kiến lấn sang khoảng ${clockText} rạng sáng hôm sau mới lên xe về (giờ xe dự kiến). Bạn vẫn có thể giữ lịch này; nhớ xác nhận giờ nhà xe hoặc nhắn mình nếu muốn rút gọn để về sớm hơn.`,
  };
}
