import type { EditCandidate } from "@/modules/trip-edit/edit-candidate";
import type { PlannerResult, PlannerStop, TravelLeg } from "@/modules/trip-planner/planner-contract";

type PlannerDestination = PlannerStop["destination"];
import type { PreviewLegMetric } from "@/modules/trip-edit/trip-edit-service";
import type { DraftPreviewLeg } from "@/modules/trip-save/trip-save-contract";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import type { TripValidation, ValidationAdvisory, ValidationFinding } from "@/modules/trip-validation/trip-validation";

/** Stable ids for the editable copy; they stay with a visit when it moves. */
export function proposalToCandidate(proposal: TripProposal): EditCandidate {
  return {
    startDate: proposal.startDate,
    durationDays: proposal.durationDays,
    transport: proposal.transport,
    journey: proposal.journey ?? null,
    days: proposal.days.map(day => ({
      dayIndex: day.dayIndex,
      visits: day.visits.map(visit => ({
        visitId: `v${day.dayIndex}-${visit.order}`,
        destinationId: visit.destinationId,
        startMinute: visit.startMinute,
        plannedDurationMinutes: visit.plannedDurationMinutes,
        order: visit.order,
      })),
    })),
  };
}

/**
 * Back to the Save contract. A duration the traveler typed (`userDurationIds`) or one the base already marked keeps
 * `userChosenDuration`, so the server checks it as the traveler's own choice; everything else is checked strictly.
 */
export function candidateToProposal(candidate: EditCandidate, base: TripProposal, userDurationIds: ReadonlySet<string>): TripProposal {
  const baseChosen = new Set(base.days.flatMap(day => day.visits.filter(visit => visit.userChosenDuration).map(visit => `v${day.dayIndex}-${visit.order}`)));
  const { journey: _journey, days: _days, ...rest } = base;
  return {
    ...rest,
    startDate: candidate.startDate,
    durationDays: candidate.durationDays,
    transport: candidate.transport,
    ...(candidate.journey !== undefined ? { journey: candidate.journey } : base.journey !== undefined ? { journey: base.journey } : {}),
    days: candidate.days.map(day => ({
      dayIndex: day.dayIndex,
      visits: day.visits.map(visit => ({
        destinationId: visit.destinationId,
        startMinute: visit.startMinute,
        plannedDurationMinutes: visit.plannedDurationMinutes,
        order: visit.order,
        ...(userDurationIds.has(visit.visitId) || baseChosen.has(visit.visitId) ? { userChosenDuration: true as const } : {}),
      })),
    })),
  };
}

/** Transfers between two places of the same day, keyed by visit ids, for `autoFixItinerarySchedule`. */
export function legMetricsFor(candidate: EditCandidate, legs: readonly DraftPreviewLeg[]): PreviewLegMetric[] {
  const metrics: PreviewLegMetric[] = [];
  for (const day of candidate.days) {
    for (let index = 1; index < day.visits.length; index++) {
      const from = day.visits[index - 1]!, to = day.visits[index]!;
      const leg = legs.find(item => item.kind === "TRANSFER" && item.day === day.dayIndex && item.fromDestinationId === from.destinationId && item.toDestinationId === to.destinationId);
      if (!leg) continue;
      metrics.push({ dayIndex: day.dayIndex, fromVisitId: from.visitId, toVisitId: to.visitId, status: leg.durationSeconds === null ? "INSUFFICIENT_DATA" : "VERIFIED", durationSeconds: leg.durationSeconds, distanceMeters: leg.distanceMeters });
    }
  }
  return metrics;
}

export function drivingTotals(legs: readonly DraftPreviewLeg[]): { distanceKm: number; drivingMinutes: number; complete: boolean } {
  return {
    distanceKm: Math.round(legs.reduce((sum, leg) => sum + (leg.distanceMeters ?? 0), 0) / 1000),
    drivingMinutes: Math.round(legs.reduce((sum, leg) => sum + (leg.durationSeconds ?? 0), 0) / 60),
    complete: legs.length > 0 && legs.every(leg => leg.durationSeconds !== null && leg.distanceMeters !== null),
  };
}

/** Findings and advisories that name this place (Validator visit ids are destination ids). */
export function findingsForVisit(validation: TripValidation, destinationId: string): (ValidationFinding | (ValidationAdvisory & { status: "ADVISORY" }))[] {
  const findings = Object.values(validation.groups).flatMap(group => group.findings)
    .filter(finding => finding.affectedVisitId === destinationId || finding.toVisitId === destinationId || finding.visitIds?.includes(destinationId));
  const advisories = (validation.advisories ?? []).filter(item => item.affectedVisitId === destinationId).map(item => ({ ...item, status: "ADVISORY" as const }));
  return [...findings, ...advisories];
}

/** Day-level findings and advisories (daily driving hours, night driving) of one day. */
export function findingsForDay(validation: TripValidation, dayIndex: number): (ValidationFinding | (ValidationAdvisory & { status: "ADVISORY" }))[] {
  const findings = Object.values(validation.groups).flatMap(group => group.findings).filter(finding => finding.dayIndex === dayIndex);
  const advisories = (validation.advisories ?? []).filter(item => item.dayIndex === dayIndex).map(item => ({ ...item, status: "ADVISORY" as const }));
  return [...findings, ...advisories];
}

/** Why "Lưu thay đổi" cannot update the plan above yet; null when it can. */
export function draftApplyBlocked(validation: TripValidation | null): string | null {
  if (!validation) return "Đang kiểm tra lại bản sửa…";
  const errors = Object.values(validation.groups).flatMap(group => group.findings).filter(finding => finding.status === "VIOLATION").length;
  return errors ? `Chưa cập nhật được: còn ${errors} lỗi (đánh dấu đỏ). Sửa xong rồi bấm “Lưu thay đổi”.` : null;
}

/**
 * The edited draft drawn as a planner result, for the timeline and map above the editor only: display, never Validator or
 * Save input. A leg the planner already routed between the same two places keeps its route; others come from the preview,
 * and a preview leg without data stays INSUFFICIENT_DATA. Checks and warnings stay the planner's.
 */
export function draftToDisplay(result: PlannerResult, draft: TripProposal, legs: readonly DraftPreviewLeg[], validation: TripValidation, added: ReadonlyMap<string, PlannerDestination>): PlannerResult {
  const known = new Map(result.days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop] as const)));
  const statusOf = (id: string) => {
    const statuses = findingsForVisit(validation, id).map(finding => finding.status);
    return statuses.includes("VIOLATION") ? "VIOLATION" as const : statuses.includes("INSUFFICIENT_DATA") ? "INSUFFICIENT_DATA" as const : "PASS" as const;
  };
  const inboundOf = (day: number, from: string, to: string): TravelLeg => {
    const old = known.get(to)?.inbound;
    if (old?.fromDestinationId === from) return old;
    const leg = legs.find(item => item.kind === "TRANSFER" && item.day === day && item.fromDestinationId === from && item.toDestinationId === to);
    return leg?.durationSeconds != null && leg.distanceMeters != null
      ? { fromDestinationId: from, toDestinationId: to, status: "VERIFIED", reason: null, durationSeconds: leg.durationSeconds, distanceMeters: leg.distanceMeters, provider: null }
      : { fromDestinationId: from, toDestinationId: to, status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", durationSeconds: null, distanceMeters: null, provider: null };
  };
  const days = result.days.map(day => {
    const visits = draft.days.find(item => item.dayIndex === day.day)?.visits ?? [];
    const stops = visits.flatMap((visit, index) => {
      const destination = known.get(visit.destinationId)?.destination ?? added.get(visit.destinationId);
      if (!destination) return [];
      const previous = visits[index - 1];
      return [{
        order: index + 1, destination,
        arrivalMinute: visit.startMinute, departureMinute: visit.startMinute + visit.plannedDurationMinutes, visitDurationMinutes: visit.plannedDurationMinutes,
        ...(visit.userChosenDuration ? { userChosenDuration: true as const } : {}),
        scheduleState: "PLANNED" as const,
        inbound: previous ? inboundOf(day.day, previous.destinationId, visit.destinationId) : null,
        validationStatus: statusOf(visit.destinationId),
      }];
    });
    const dayLegs = stops.flatMap(stop => stop.inbound ? [stop.inbound] : []);
    const complete = dayLegs.every(leg => leg.durationSeconds !== null && leg.distanceMeters !== null);
    const kind = day.journeyDayKind === "VISITS" || day.journeyDayKind === "EMPTY" ? { journeyDayKind: stops.length ? "VISITS" as const : "EMPTY" as const } : {};
    return {
      ...day, ...kind, stops,
      distanceMeters: complete ? dayLegs.reduce((sum, leg) => sum + leg.distanceMeters!, 0) : null,
      travelSeconds: complete ? dayLegs.reduce((sum, leg) => sum + leg.durationSeconds!, 0) : null,
    };
  });
  const journey = result.requirement.journey && draft.journey
    ? { journey: { ...result.requirement.journey, departureMinute: draft.journey.departureMinute, returnDepartureMinute: draft.journey.returnDepartureMinute } }
    : {};
  // The outbound / return clocks follow the edited departure; their routes stay the planner's.
  const journeyPlan = result.journeyPlan && {
    ...result.journeyPlan,
    legs: result.journeyPlan.legs.map(leg => {
      if (leg.kind === "TRANSFER") return leg;
      const checked = legs.find(item => item.kind === leg.kind && item.day === leg.day);
      return checked?.startMinute != null && checked.endMinute != null ? { ...leg, startMinute: checked.startMinute, endMinute: checked.endMinute } : leg;
    }),
  };
  return { ...result, requirement: { ...result.requirement, ...journey }, days, ...(journeyPlan ? { journeyPlan } : {}) };
}

const SUGGESTIONS: [RegExp, string][] = [
  [/TRAVEL_TIME|ROUTE_SHORT|TRANSFER_TOO_SHORT/,"Lùi giờ bắt đầu điểm này hoặc bớt thời lượng điểm trước để đủ thời gian di chuyển."],
  [/OPENING|CLOSED/, "Đổi giờ vào trong giờ mở cửa hoặc chuyển điểm sang ngày khác."],
  [/MINIMUM_DURATION|VISIT_TOO_SHORT|DURATION/, "Tăng thời lượng dừng ở điểm này."],
  [/NO_TIME_SLOT/, "Rút thời lượng dừng hoặc bắt đầu sớm hơn để kết thúc trong khung tham quan của ngày."],
  [/OVERLAP|SCHEDULE_CONFLICT/, "Lùi giờ bắt đầu để không trùng với điểm trước."],
  [/DRIVING_LEG_TOO_LONG/, "Nghỉ lại một đêm dọc đường hoặc đi xe khách lên Hà Giang."],
  [/DAILY_DRIVING/, "Thêm ngày, bớt điểm hoặc chuyển điểm sang ngày khác."],
  [/NIGHT_DRIVING|NIGHT_DEPARTURE|OVERNIGHT/, "Khởi hành sau 05:00 hoặc về trước 22:00."],
  [/ROUTE_UNAVAILABLE|ROUTE_UNKNOWN|DRIVING_HOURS_UNKNOWN/, "Chưa lấy được đường đi; thử lại hoặc đổi điểm gần đó."],
];

export function fixSuggestion(reasonCode: string): string | null {
  return SUGGESTIONS.find(([pattern]) => pattern.test(reasonCode))?.[1] ?? null;
}
