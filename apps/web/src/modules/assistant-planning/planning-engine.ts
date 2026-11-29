import { randomUUID } from "node:crypto";
import { assistantMetric } from "../../server/assistant-turn-metrics";
import { AppError } from "../../server/http/app-error";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { assertTripRequirementClear } from "../trip-requirement/trip-clarification-server";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { plannerRoutePairs, schedulePlannerDays, visitDuration, openingFor, MAX_STOPS_PER_DAY } from "../trip-planner/planner-engine";
import { resolvePlannerRoutes, type RouteProvider } from "../trip-planner/planner-routes";
import { validatePlannerDays } from "../trip-planner/planner-validator";
import { plannerResultSchema, type PlannerResult, type TravelLeg } from "../trip-planner/planner-contract";
import { arrangeOvernightAreas, unmetOvernightAreas, type UnmetOvernight } from "./planning-trip-structure";
import { planningSelectionSchema, type PlanningSelection, type PlanningNeeds, type PlanningGenerated, type PlanningEdit } from "./planning-contract";
import { journeyDrivingWarnings, optimizeJourneyForWeather, planJourney, type JourneyBalancePreferences } from "../trip-origin/journey-planner";
import type { ForecastOptions } from "../trip-weather/forecast";
import { optimizeScheduleForWeather, WEATHER_PREFERENCE_WARNING } from "../trip-planner/planner-weather-preference";

export function isUsablePlanningCandidate(candidate: PlannerCandidate) {
  const duration = visitDuration(candidate);
  return candidate.visibility === "VISIBLE" && Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude) && Math.abs(candidate.latitude) <= 90 && Math.abs(candidate.longitude) <= 180 && duration !== null && duration <= 600;
}

function isUsableExternalCandidate(candidate: PlannerCandidate) {
  const duration = visitDuration(candidate);
  return candidate.external === true && candidate.visibility === "EXTERNAL" && Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude) && Math.abs(candidate.latitude) <= 90 && Math.abs(candidate.longitude) <= 180 && duration !== null && duration <= 600;
}

export function assertPlanningSelection(raw: unknown, needs: PlanningNeeds, candidates: readonly PlannerCandidate[], now = new Date()): PlannerCandidate[][] {
  const requirement = assertTripRequirementClear(needs.requirement, now);
  const selection = planningSelectionSchema.safeParse(raw);
  if (!selection.success) throw new AppError("INVALID_AI_PLAN", "AI chưa tạo được cấu trúc hành trình hợp lệ. Hãy thử lại.", 502);
  const ids = selection.data.days.flat();
  // External places are only ever present when the chat tool merged them from this turn's searchPlaces result.
  const eligible = new Map(candidates.filter(c => isUsablePlanningCandidate(c) || isUsableExternalCandidate(c)).map(c => [c.id, c]));
  // Name the exact problem so the proposer can fix it in one try (the Validator has not run yet; this is input checking).
  const named = (id: string) => candidates.find(c => c.id === id)?.name ?? id;
  const dayOf = (id: string) => selection.data.days.flatMap((day, index) => day.includes(id) ? [index + 1] : []);
  const repeated = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  const unknown = ids.filter(id => !eligible.has(id));
  const problems = [
    ...(selection.data.days.length !== requirement.durationDays ? [`Cần đúng ${requirement.durationDays} ngày, đề xuất có ${selection.data.days.length} ngày.`] : []),
    ...(ids.length > 28 ? [`Tối đa 28 điểm, đề xuất có ${ids.length}.`] : []),
    ...(!ids.length && eligible.size > 0 ? ["Đề xuất chưa có điểm nào."] : []),
    ...repeated.map(id => `Điểm "${named(id)}" bị lặp ở ngày ${dayOf(id).join(" và ")}; mỗi điểm chỉ dùng một lần.`),
    ...unknown.slice(0, 5).map(id => `Id "${id}" không có trong danh sách listDestinations (hoặc thiếu tọa độ/thời lượng); chỉ dùng id từ danh sách.`),
  ];
  if (problems.length) throw new AppError("INVALID_AI_PLAN", `Lựa chọn điểm chưa hợp lệ (chưa tới bộ kiểm tra): ${problems.join(" ")}`, 422);
  if (needs.requiredDestinationIds.some(id => !ids.includes(id))) throw new AppError("MANDATORY_DESTINATION_MISSING", "Đề xuất chưa đáp ứng điểm bắt buộc. Hãy điều chỉnh nhu cầu hoặc tạo lại.", 422);
  if (ids.some(id => needs.excludedDestinationIds?.includes(id))) throw new AppError("EXCLUDED_DESTINATION", "Đề xuất còn chứa điểm bạn đã yêu cầu bỏ. Vui lòng tạo lại.", 422);
  // ADR-55: no stop-count pace; time and the Validator bound a day. This only bounds the payload.
  if (selection.data.days.some(day => day.length > MAX_STOPS_PER_DAY)) throw new AppError("PACE_LIMIT", `Mỗi ngày tối đa ${MAX_STOPS_PER_DAY} điểm; hãy bớt điểm hoặc thêm ngày.`, 422);
  return selection.data.days.map(day => day.map(id => eligible.get(id)!));
}

export async function scheduleSelection(needs: PlanningNeeds, selection: PlanningSelection, candidates: readonly PlannerCandidate[], routes: RouteProvider, now: Date, scope?: { current: PlannerResult; affectedDays: readonly number[] }, forecast?: ForecastOptions, options?: { allowBoundaryRepartition?: boolean; journeyPreferences?: JourneyBalancePreferences; keepOrder?: boolean }): Promise<PlannerResult> {
  const requirement = assertTripRequirementClear(needs.requirement, now);
  const selected = assertPlanningSelection(selection, needs, candidates, now);
  const allowedDayIndices = scope ? scope.affectedDays.map(d => d - 1) : undefined;
  const allowBoundaryRepartition = options?.allowBoundaryRepartition ?? !scope;
  const journeyPreferences = options?.journeyPreferences;
  if (requirement.journey) {
    // A scoped edit retains requested day membership. Whole-brief generation may
    // try the bounded boundary-day partitions, through the same form scheduler.
    const journey = await planJourney(requirement, selected, routes, 10_000, allowBoundaryRepartition, undefined, false, journeyPreferences);
    let { checks, stopStatuses } = validatePlannerDays(requirement, journey.days, selected.flat(), journey.travelOnlyDays);
    const travel = checks.find(check => check.key === "TRAVEL_TIME")!;
    if (journey.check.status === "VIOLATION" || travel.status === "PASS") travel.status = journey.check.status;
    travel.issues.push(...journey.check.issues);
    let days = journey.days;
    let journeyPlan = journey.journeyPlan;
    let journeyAdvisories = journey.warnings ?? [];
    let weatherAdjusted = false;
    // ADR-59: the chat designer's order is kept; the weather re-order only runs for other flows.
    const jOpt = options?.keepOrder ? { adjusted: false as const } : await optimizeJourneyForWeather({
      requirement,
      baselineJourney: journey,
      selectedByDay: selected,
      provider: routes,
      timeoutMs: 10_000,
      allowBoundaryRepartition,
      forecast,
      allowedDayIndices,
      journeyPreferences,
    });
    if (jOpt.adjusted) {
      weatherAdjusted = true;
      days = jOpt.days;
      checks = jOpt.checks;
      stopStatuses = jOpt.stopStatuses;
      journeyPlan = jOpt.journeyPlan;
      journeyAdvisories = jOpt.warnings ?? [];
    }
    for (const day of days) for (const stop of day.stops) stop.validationStatus = stopStatuses.get(stop.destination.id) ?? "PASS";
    const allPass = checks.every(check => check.status === "PASS");
    const warnings: PlannerResult["warnings"] = [{ code: "PRELIMINARY_ONLY", message: "Đề xuất sơ bộ; chưa lưu chính thức.", day: null, destinationId: null }, { code: "LODGING_LEGS_NOT_INCLUDED", message: "Mốc định tuyến là điểm tham quan, không phải nơi nghỉ. Chưa tính chặng ra/vào nơi nghỉ.", day: null, destinationId: null }, ...journeyDrivingWarnings(requirement, days), ...journeyAdvisories];
    if (weatherAdjusted) warnings.push(WEATHER_PREFERENCE_WARNING);
    return plannerResultSchema.parse({ proposalId: randomUUID(), phase: "PRELIMINARY_PROPOSAL", requirement, timezone: "Asia/Ho_Chi_Minh", days,
      journeyPlan, checks, status: checks.some(check => check.status === "VIOLATION") ? "NO_FEASIBLE_ITINERARY" : allPass ? "PROPOSAL_READY" : "INSUFFICIENT_DATA",
      eligibleForFinalConfirmation: allPass && requirement.startDate !== null,
      warnings,
      reasonCodes: [...new Set(checks.flatMap(check => check.issues.map(issue => issue.code)))].slice(0, 30) });
  }
  const pairs = plannerRoutePairs(selected, requirement.transport);
  const evidence = new Map<string, TravelLeg>();
  const scheduleDays = new Set(scope?.affectedDays ?? selected.map((_, i) => i + 1));
  const requests = pairs.filter(pair => {
    if (!scope) return true;
    const day = selected.findIndex(stops => stops.some(stop => stop.id === pair.to.id)) + 1;
    const prior = scope.current.days.flatMap(d => d.stops).find(stop => stop.destination.id === pair.to.id)?.inbound;
    if (!scheduleDays.has(day) && prior?.fromDestinationId === pair.from.id && prior.toDestinationId === pair.to.id) { evidence.set(pair.to.id, prior); return false; }
    scheduleDays.add(day);
    return true;
  });
  // A removed predecessor can turn a former cross-day first stop into the very
  // first stop. Its old inbound leg must disappear, not survive as stale evidence.
  if (scope) for (const [i, stops] of selected.entries()) {
    const first = stops[0];
    if (first && !pairs.some(pair => pair.to.id === first.id) && scope.current.days[i]?.stops[0]?.inbound) scheduleDays.add(i + 1);
  }
  for (const [id, leg] of await resolvePlannerRoutes(requests, routes, 10_000)) evidence.set(id, leg);
  const legCache = new Map<string, TravelLeg>();
  for (const leg of evidence.values()) legCache.set(`${leg.fromDestinationId}->${leg.toDestinationId}`, leg);
  const scheduled = schedulePlannerDays(requirement, selected.map((stops, i) => scheduleDays.has(i + 1) ? stops : []), evidence);
  let days = scheduled.map((day, i) => scope && !scheduleDays.has(i + 1) ? structuredClone(scope.current.days[i]!) : day);
  let { checks, stopStatuses } = validatePlannerDays(requirement, days, selected.flat());
  let weatherAdjusted = false;
  const weatherOpt = await optimizeScheduleForWeather({
    requirement,
    baselineDays: selected,
    baseline: { scheduled: days, checks, stopStatuses, totalTravelSeconds: days.reduce((s, d) => s + (d.travelSeconds ?? 0), 0) },
    forecast,
    allowedDayIndices,
    scheduleAndValidate: async candidateDays => {
      const candPairs = plannerRoutePairs(candidateDays, requirement.transport);
      const missingPairs = candPairs.filter(p => !legCache.has(`${p.from.id}->${p.to.id}`));
      if (missingPairs.length) {
        for (const leg of (await resolvePlannerRoutes(missingPairs, routes, 10_000)).values()) {
          legCache.set(`${leg.fromDestinationId}->${leg.toDestinationId}`, leg);
        }
      }
      const candEvidence = new Map<string, TravelLeg>();
      for (const p of candPairs) {
        const leg = legCache.get(`${p.from.id}->${p.to.id}`);
        if (leg) candEvidence.set(p.to.id, leg);
      }
      const candScheduled = schedulePlannerDays(requirement, candidateDays.map((stops, i) => (scope && !scheduleDays.has(i + 1) ? [] : stops)), candEvidence);
      const candDays = candScheduled.map((day, i) => (scope && !scheduleDays.has(i + 1) ? structuredClone(scope.current.days[i]!) : day));
      const candValidated = validatePlannerDays(requirement, candDays, candidateDays.flat());
      return {
        scheduled: candDays,
        checks: candValidated.checks,
        stopStatuses: candValidated.stopStatuses,
        totalTravelSeconds: candDays.reduce((s, d) => s + (d.travelSeconds ?? 0), 0),
      };
    },
  });
  if (weatherOpt.adjusted) {
    weatherAdjusted = true;
    days = weatherOpt.evaluated.scheduled;
    checks = weatherOpt.evaluated.checks;
    stopStatuses = weatherOpt.evaluated.stopStatuses;
  }
  for (const day of days) for (const stop of day.stops) stop.validationStatus = stopStatuses.get(stop.destination.id) ?? "INSUFFICIENT_DATA";
  const allPass = checks.every(check => check.status === "PASS");
  // Neither a date nor visit-only checks certify the origin round trip.
  const eligibleForFinalConfirmation = false;
  const warnings: PlannerResult["warnings"] = [
    { code: "PRELIMINARY_ONLY", message: "Đề xuất chưa được lưu. Khung lập kế hoạch 08:00–18:00 không phải giờ mở cửa.", day: null, destinationId: null },
    { code: "ORIGIN_AND_LODGING_UNKNOWN", message: "Chưa tính chặng từ nơi xuất phát, chỗ nghỉ và nơi kết thúc. Chuyển ngày tính từ điểm cuối ngày trước.", day: null, destinationId: null },
    { code: "ROUTE_ESTIMATE", message: "Thời gian di chuyển là ước tính theo mạng đường; cần kiểm tra thời tiết và điều kiện đường thực tế.", day: null, destinationId: null },
  ];
  if (weatherAdjusted) warnings.push(WEATHER_PREFERENCE_WARNING);
  return plannerResultSchema.parse({
    proposalId: randomUUID(), phase: "PRELIMINARY_PROPOSAL", requirement, timezone: "Asia/Ho_Chi_Minh", days, checks,
    status: checks.some(c => c.status === "VIOLATION") ? "NO_FEASIBLE_ITINERARY" : allPass ? "PROPOSAL_READY" : "INSUFFICIENT_DATA",
    eligibleForFinalConfirmation,
    warnings,
    reasonCodes: [...new Set(checks.flatMap(c => c.issues.map(i => i.code)))].slice(0, 30),
  });
}

export type PlanningGenerator = (input: { requirement: TripRequirementInput; needs: PlanningNeeds; candidates: readonly PlannerCandidate[]; previous: PlanningSelection | null; instruction: string; feedback: PlannerResult["checks"] }) => Promise<PlanningSelection>;
export function applyPlanningEdit(previous: PlanningSelection, edit: PlanningEdit): PlanningSelection {
  const next = structuredClone(previous);
  const day = next.days[edit.day - 1];
  if (!day) throw new AppError("EDIT_TARGET_MISSING", "Ngày cần sửa không còn trong hành trình. Hãy chọn lại.", 422);
  if (edit.kind === "REPLAN_DAY") return next;
  if (edit.kind === "ADD") {
    if (!edit.destinationId || next.days.flat().includes(edit.destinationId)) throw new AppError("EDIT_TARGET_MISSING", "Điểm cần thêm không hợp lệ hoặc đã có trong hành trình.", 422);
    day.push(edit.destinationId);
  } else {
    const index = day.indexOf(edit.targetId ?? "");
    if (index < 0) throw new AppError("EDIT_TARGET_MISSING", "Điểm cần sửa không còn trong ngày đã chọn.", 422);
    if (edit.kind === "REMOVE") day.splice(index, 1);
    else {
      if (!edit.destinationId || next.days.flat().includes(edit.destinationId)) throw new AppError("EDIT_TARGET_MISSING", "Điểm thay thế không hợp lệ hoặc đã có trong hành trình.", 422);
      day.splice(index, 1, edit.destinationId);
    }
  }
  return planningSelectionSchema.parse(next);
}
export function assertEditScope(selection: PlanningSelection, previous: PlanningSelection, edit: PlanningEdit) {
  if (selection.days.length !== previous.days.length || selection.days.some((day, i) => i !== edit.day - 1 && JSON.stringify(day) !== JSON.stringify(previous.days[i]))) throw new AppError("EDIT_SCOPE_CHANGED", "Phương án mới đổi cả ngày ngoài yêu cầu. Mình chưa áp dụng; hãy thử phương án khác.", 422);
  if (edit.kind === "REPLAN_DAY" && JSON.stringify(selection.days[edit.day - 1]) === JSON.stringify(previous.days[edit.day - 1])) throw new AppError("NO_ALTERNATIVE_FOUND", "Mình chưa tìm được phương án khác cho ngày này trong nhu cầu hiện tại. Bạn có thể đổi sở thích hoặc điểm bắt buộc.", 422);
}
export async function generatePlanningProposal(input: { needs: PlanningNeeds; candidates: readonly PlannerCandidate[]; previous: PlanningSelection | null; instruction: string; edit?: PlanningEdit; routes: RouteProvider; generate: PlanningGenerator; now: Date; recheck: (selected: readonly PlannerCandidate[]) => Promise<boolean> }): Promise<PlanningGenerated> {
  assistantMetric("planning");
  const requirement = assertTripRequirementClear(input.needs.requirement, input.now);
  const eligibleCandidates = input.candidates.filter(c => isUsablePlanningCandidate(c) && !input.needs.excludedDestinationIds?.includes(c.id));
  if (input.edit && !input.previous) throw new AppError("EDIT_TARGET_MISSING", "Cần tạo lại hành trình trước khi sửa điểm.", 422);
  if (input.needs.requiredDestinationIds.some(id => !eligibleCandidates.some(c => c.id === id))) throw new AppError("MANDATORY_DESTINATION_DATA_MISSING", "Điểm bắt buộc chưa có đủ dữ liệu lập lịch. Cần bổ sung dữ liệu hoặc bạn chủ động đổi yêu cầu.", 422);
  const attempts: PlanningGenerated["attempts"] = [];
  let previous = input.previous;
  let result: PlannerResult | undefined;
  let selection: PlanningSelection | undefined;
  let repairError: string | null = null;
  // Overnight area is a preference enforced after selection, never a Validator rule.
  const overnightAreas = input.edit ? [] : input.needs.tripStructure?.overnightAreas ?? [];
  let overnightUnmet: UnmetOvernight[] = [];
  // Live: the model often over-packs a day on the first try (prompt says up to 4, default pace allows 3). One corrective retry, not a loop.
  let selectionNote = "";
  const eligibleById = new Map(eligibleCandidates.map(c => [c.id, c]));
  // Live: showing the model the night preference made it over-pack a day (PACE_LIMIT). Code applies it instead.
  const { tripStructure: _appliedByCode, ...modelNeeds } = input.needs;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const candidate = input.edit && input.edit.kind !== "REPLAN_DAY" ? applyPlanningEdit(input.previous!, input.edit) : eligibleCandidates.length ? await input.generate({ requirement, needs: modelNeeds, candidates: eligibleCandidates, previous, instruction: [input.instruction, selectionNote].filter(Boolean).join(" "), feedback: result?.checks ?? [] }) : { days: Array.from({ length: requirement.durationDays }, () => [] as string[]) };
      if (input.edit) assertEditScope(candidate, input.previous!, input.edit);
      // Not steered through the prompt (live: "end day 1 in X" made the model over-pack a day, PACE_LIMIT).
      // Code guarantees the night area whenever a selected stop belongs to that area.
      const arranged = overnightAreas.length ? { days: arrangeOvernightAreas(candidate.days, overnightAreas, eligibleById) } : candidate;
      const next = await scheduleSelection(input.needs, arranged, eligibleCandidates, input.routes, input.now);
      result = next;
      selection = { days: next.days.map(day => day.stops.map(stop => stop.destination.id)) };
      previous = selection;
    } catch (error) {
      if (!result && !input.edit && attempt === 0 && error instanceof AppError && (error.code === "PACE_LIMIT" || error.code === "INVALID_AI_PLAN")) {
        selectionNote = error.code === "PACE_LIMIT"
          ? `Lần trước có ngày quá ${MAX_STOPS_PER_DAY} điểm.`
          : `Lần trước cấu trúc chưa hợp lệ: đúng ${requirement.durationDays} ngày, không lặp điểm, chỉ dùng ID trong danh sách.`;
        continue;
      }
      if (!result) throw error;
      repairError = "Chưa thể hoàn tất lần điều chỉnh. Giữ lại đề xuất trước; bạn có thể chỉnh nhu cầu rồi thử lại.";
      break;
    }
    attempts.push({ status: result.status, checks: result.checks.map(({ key, status }) => ({ key, status })) });
    // Unknown clocks caused by an overloaded schedule can be repaired. Missing
    // source evidence (hours/minimum/routes/accessibility) must never be guessed.
    const missingEvidence = result.requirement.startDate === null || !!result.requirement.mobilityConstraints || result.checks.some(c => ["TRAVEL_TIME", "MINIMUM_DURATION"].includes(c.key) && c.status === "INSUFFICIENT_DATA") || result.days.some(day => day.stops.some(stop => {
      const candidate = input.candidates.find(c => c.id === stop.destination.id)!;
      const hours = openingFor(candidate, day.date);
      return !hours || hours.status === "UNKNOWN" || (hours.status === "OPEN" && !hours.intervals.length);
    }));
    overnightUnmet = overnightAreas.length ? unmetOvernightAreas(overnightAreas, selection!.days.map(day => day.flatMap(id => eligibleById.get(id) ?? []))) : [];
    const repairViolation = result.checks.some(c => c.status === "VIOLATION") && !missingEvidence && !(input.edit && input.edit.kind !== "REPLAN_DAY");
    if (!repairViolation) break;
  }
  if (!result || !selection) throw new AppError("PLANNER_UNAVAILABLE", "Chưa tạo được đề xuất. Vui lòng thử lại.", 503);
  const selectedIds = new Set(selection.days.flat());
  if (!await input.recheck(input.candidates.filter(c => selectedIds.has(c.id)))) throw new AppError("PLANNER_DATA_CHANGED", "Dữ liệu điểm đến đã thay đổi. Vui lòng tạo lại.", 409);
  return { proposal: result, selection, attempts, repairError, ...(overnightUnmet.length ? { overnightUnmet } : {}) };
}
