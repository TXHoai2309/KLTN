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
    isEstimate: true;
  };
  return: {
    arrivalAtHubMinute: number | null;
    departDate: string | null;
    departMinute: number | null;
    arriveDate: string | null;
    arriveMinute: number | null;
    durationMinutes: number;
    nextMorning: boolean;
    label: string | null;
    isEstimate: true;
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

/**
 * Selects the return coach from TP Hà Giang hub given the verified driving arrival minute:
 * - Evening coach window 19:00–22:00 with a 60-minute buffer after arriving at the hub.
 * - If arrival + buffer > 22:00 (still before midnight), schedules 07:00 the next morning (+1 night in TP Hà Giang).
 */
export function selectReturnCoachDeparture(arrivalAtHubMinute: number | null): {
  departMinute: number | null;
  nextMorning: boolean;
  label: string | null;
} {
  if (arrivalAtHubMinute == null || !Number.isFinite(arrivalAtHubMinute) || arrivalAtHubMinute >= 1440) {
    return { departMinute: null, nextMorning: false, label: null };
  }
  const ready = Math.max(0, Math.round(arrivalAtHubMinute)) + SYSTEM_SCHEDULED_DEFAULTS.coachReturnBufferMinutes;
  if (ready <= SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowEndMinute) {
    const slot = Math.max(
      SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowStartMinute,
      ceilToStep(ready, SYSTEM_SCHEDULED_DEFAULTS.coachReturnSlotStepMinutes),
    );
    const clamped = Math.min(SYSTEM_SCHEDULED_DEFAULTS.coachReturnWindowEndMinute, slot);
    return { departMinute: clamped, nextMorning: false, label: `Tối ${minuteToHHMM(clamped)}` };
  }
  const morning = SYSTEM_SCHEDULED_DEFAULTS.coachReturnNextMorningDepartMinute;
  return { departMinute: morning, nextMorning: true, label: `Sáng hôm sau (${minuteToHHMM(morning)})` };
}
