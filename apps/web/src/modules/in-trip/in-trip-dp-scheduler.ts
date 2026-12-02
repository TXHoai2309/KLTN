import type { EditCandidate, EditCandidateVisit } from "../trip-edit/edit-candidate";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import { tripRequirementInputSchema, type TripTransport } from "../trip-requirement/trip-requirement-contract";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import {
  toScheduleRuleDto,
  toTimeWindowDto,
  type ScheduleRuleInput,
  type TimeWindowInput,
} from "../destination/destination-schedule-resolver";
import { solveSingleDayDp } from "../trip-planner/hybrid-optimizer/single-day-dp";
import type { InTripLocation } from "./in-trip-location";
import type { MandatoryEndpoint } from "./mandatory-endpoint";

export type InTripDpDestinationMeta = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  suggestedDurationMinutes?: number | null;
  isOutdoor?: boolean;
  isMountainPass?: boolean;
  openingDays?: { dayOfWeek: string; status: string; intervals: { opensAtMinute: number; closesAtMinute: number }[] }[];
  timeWindows?: readonly TimeWindowInput[];
  scheduleRules?: readonly ScheduleRuleInput[];
};

export type InTripDpDropOption = {
  dropVisitIds: string[];
  dropDestinationNames: string[];
  keptVisitIds: string[];
  estimatedEndpointArrivalMinute: number;
  estimatedEndpointArrivalClock: string;
};

export type InTripDpOutcome = {
  candidate: EditCandidate;
  applied: boolean;
  dpDropOptions: InTripDpDropOption[];
};

function addCalendarDays(isoDate: string, offsetDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + offsetDays));
  return dt.toISOString().slice(0, 10);
}

function vietnamMinuteOf(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find(p => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find(p => p.type === "minute")?.value ?? 0);
  return Math.max(0, Math.min(1439, hour * 60 + minute));
}

function parseClockMinute(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatClockMinute(minute: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minute)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function toPlannerCandidate(visit: EditCandidateVisit, meta: InTripDpDestinationMeta): PlannerCandidate {
  return {
    id: visit.visitId, // key by visitId inside single-day DP so duplicate destinationIds across visits stay distinct
    name: meta.name,
    description: "",
    area: "Hà Giang",
    address: null,
    category: "",
    latitude: meta.latitude,
    longitude: meta.longitude,
    image: null,
    visibility: "VISIBLE",
    revision: "in-trip-dp",
    suggestedDurationMinutes: visit.plannedDurationMinutes,
    minimumDurationMinutes: visit.plannedDurationMinutes,
    ...(meta.isOutdoor ? { isOutdoor: true } : {}),
    ...(meta.isMountainPass ? { isMountainPass: true } : {}),
    ...(meta.timeWindows?.length ? { timeWindows: meta.timeWindows.map(toTimeWindowDto) } : {}),
    ...(meta.scheduleRules?.length ? { scheduleRules: meta.scheduleRules.map(toScheduleRuleDto) } : {}),
    openingDays: meta.openingDays ?? [],
  };
}

/**
 * ADR-67 (Q1, Q3, Q9): Deterministically reschedules remaining non-elapsed visits on the current trip day
 * using Stage 1 Exact Time-Windowed Bitmask DP from the traveler's live `location` at server clock `now`.
 *
 * Invariants:
 * - Elapsed visits (`completedVisitIds`) are NEVER modified or reordered.
 * - Visits explicitly targeted by `CHANGE_TIME` (`pinnedVisitIds`) keep their exact requested `startMinute`.
 * - If `mandatoryEndpoint` is set, it is pinned last with arrival `<= deadline`.
 * - When all remaining visits cannot meet `deadline`, ZERO visits are auto-deleted; instead up to 3 maximal
 *   feasible `DP drop options` are read directly from the DP table for the traveler to pick.
 */
export function rescheduleInTripTodayWithDp(input: {
  candidate: EditCandidate;
  transport: TripTransport;
  now: Date;
  location: InTripLocation;
  completedVisitIds: ReadonlySet<string>;
  pinnedVisitIds: ReadonlySet<string>;
  mandatoryEndpoint: MandatoryEndpoint | null;
  destinationById: ReadonlyMap<string, InTripDpDestinationMeta>;
}): InTripDpOutcome {
  const todayIso = vietnamDateOf(input.now);
  const todayIdx = input.candidate.startDate
    ? input.candidate.days.findIndex(day => addCalendarDays(input.candidate.startDate!, day.dayIndex - 1) === todayIso)
    : -1;
  if (todayIdx < 0) return { candidate: input.candidate, applied: false, dpDropOptions: [] };

  const today = input.candidate.days[todayIdx]!;
  const completedVisits = today.visits.filter(v => input.completedVisitIds.has(v.visitId));
  const remainingVisits = today.visits.filter(v => !input.completedVisitIds.has(v.visitId));
  if (remainingVisits.length === 0 || remainingVisits.length > 8) {
    return { candidate: input.candidate, applied: false, dpDropOptions: [] };
  }

  // Require valid coordinates for every remaining visit; skip gracefully in lightweight mock tests lacking coordinates.
  const dpCandidates: PlannerCandidate[] = [];
  for (const visit of remainingVisits) {
    const meta = input.destinationById.get(visit.destinationId);
    if (!meta || !Number.isFinite(meta.latitude) || !Number.isFinite(meta.longitude)) {
      return { candidate: input.candidate, applied: false, dpDropOptions: [] };
    }
    dpCandidates.push(toPlannerCandidate(visit, meta));
  }

  // If every single remaining visit was explicitly pinned by CHANGE_TIME and there is no mandatoryEndpoint, preserve exact clocks.
  if (remainingVisits.every(v => input.pinnedVisitIds.has(v.visitId)) && !input.mandatoryEndpoint) {
    return { candidate: input.candidate, applied: false, dpDropOptions: [] };
  }

  const nowMinute = vietnamMinuteOf(input.now);
  const endpointDeadline = input.mandatoryEndpoint ? parseClockMinute(input.mandatoryEndpoint.deadline) : null;
  const maxExistingEnd = Math.max(1080, ...remainingVisits.map(v => v.startMinute + v.plannedDurationMinutes));
  const effectiveDeadline = endpointDeadline ?? Math.min(1380, Math.max(1080, maxExistingEnd));
  const windowStart = Math.max(300, Math.min(nowMinute, 480));
  const windowEnd = Math.max(windowStart + 60, Math.min(1260, Math.max(1080, effectiveDeadline)));

  const requirement = tripRequirementInputSchema.parse({
    startDate: todayIso,
    durationDays: 1,
    transport: input.transport,
    pace: "PACKED",
    interests: [],
    dayRhythm: {
      lunchMinutes: 60,
      dayEndMinute: 1080,
      days: [{ day: 1, startMinute: windowStart, endMinute: windowEnd }],
    },
  });

  const pinnedArrivalMinutes = new Map<string, number>();
  for (const visit of remainingVisits) {
    if (input.pinnedVisitIds.has(visit.visitId)) {
      pinnedArrivalMinutes.set(visit.visitId, visit.startMinute);
    }
  }

  const fixedLastStopId = input.mandatoryEndpoint
    ? ([...remainingVisits].reverse().find(v => v.destinationId === input.mandatoryEndpoint!.destinationId)?.visitId ?? null)
    : null;

  const dp = solveSingleDayDp({
    stops: dpCandidates,
    dayIndex: 0,
    date: todayIso,
    requirement,
    dayStart: {
      startPoint: { latitude: input.location.latitude, longitude: input.location.longitude },
      startMinute: nowMinute,
    },
    fixedLastStopId,
    pinnedArrivalMinutes,
    deadlineMinute: effectiveDeadline,
    deadlineMode: fixedLastStopId ? "ARRIVAL_AT_LAST" : "DEPARTURE",
    includeScenicBuffer: false,
    includeLunch: false,
    roundArrivalTo5Min: true,
    collectFeasibleSubsets: Boolean(fixedLastStopId),
  });

  const visitById = new Map(remainingVisits.map(v => [v.visitId, v]));

  if (dp.feasible && dp.timings.length === remainingVisits.length) {
    const rescheduledRemaining: EditCandidateVisit[] = dp.timings.map((timing, idx) => {
      const orig = visitById.get(timing.destinationId)!;
      return {
        ...orig,
        order: completedVisits.length + idx + 1,
        startMinute: timing.arrivalMinute,
      };
    });
    const nextDays = input.candidate.days.map((day, idx) =>
      idx === todayIdx ? { ...day, visits: [...completedVisits, ...rescheduledRemaining] } : day,
    );
    return {
      candidate: { ...input.candidate, days: nextDays },
      applied: true,
      dpDropOptions: [],
    };
  }

  // Q9: Infeasible for full remaining set — NEVER auto-delete visits; return maximal DP drop options instead.
  const dpDropOptions: InTripDpDropOption[] = (dp.bestFeasibleSubsets ?? [])
    .filter(opt => opt.droppedIds.length > 0)
    .slice(0, 3)
    .map(opt => {
      const endpointTiming = fixedLastStopId
        ? opt.timings.find(t => t.destinationId === fixedLastStopId)
        : opt.timings.at(-1);
      const arrival = endpointTiming?.arrivalMinute ?? opt.lastArrivalMinute;
      return {
        dropVisitIds: opt.droppedIds,
        dropDestinationNames: opt.droppedIds.map(vId => {
          const visit = visitById.get(vId);
          const meta = visit ? input.destinationById.get(visit.destinationId) : undefined;
          return meta?.name ?? vId;
        }),
        keptVisitIds: opt.keptIds,
        estimatedEndpointArrivalMinute: arrival,
        estimatedEndpointArrivalClock: formatClockMinute(arrival),
      };
    });

  return {
    candidate: input.candidate,
    applied: false,
    dpDropOptions,
  };
}
