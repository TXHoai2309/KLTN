import type { DestinationDto } from "@/modules/destination/destination-contract";
import { unknownSchedule } from "@/modules/destination/destination-contract";
import type { DestinationV3Input } from "@/modules/destination/destination-v3-contract";
import { canonicalDestinationInterests, type DestinationInterest } from "@/modules/destination/destination-interests";
import type {
  ScheduleRule,
  ScheduleRuleEffect,
  ScheduleRuleKind,
  TimeWindow,
  TimeWindowKind,
} from "@/modules/destination/destination-visit-timing";

/** Editable row shapes: number inputs stay strings until the payload is built. */
export type TimeWindowDraft = { kind: TimeWindowKind; start: string; end: string; months: number[]; reason: string };
export type ScheduleRuleDraft = {
  kind: ScheduleRuleKind; effect: ScheduleRuleEffect; label: string; intervalDays: string; anchorDate: string;
  month: string; day: string; durationDays: string; start: string; end: string; note: string;
};
export const emptyTimeWindow = (): TimeWindowDraft => ({ kind: "BEST", start: "", end: "", months: [], reason: "" });
export const emptyScheduleRule = (): ScheduleRuleDraft => ({
  kind: "EVERY_N_DAYS", effect: "HIGHLIGHT", label: "", intervalDays: "", anchorDate: "", month: "", day: "", durationDays: "1", start: "", end: "", note: "",
});
const timeWindowDraft = (w: TimeWindow): TimeWindowDraft => ({ kind: w.kind, start: w.start, end: w.end, months: [...w.months], reason: w.reason });
const scheduleRuleDraft = (r: ScheduleRule): ScheduleRuleDraft => ({
  kind: r.kind, effect: r.effect, label: r.label, intervalDays: r.intervalDays?.toString() ?? "", anchorDate: r.anchorDate ?? "",
  month: r.month?.toString() ?? "", day: r.day?.toString() ?? "", durationDays: String(r.durationDays), start: r.start ?? "", end: r.end ?? "", note: r.note ?? "",
});
const numberOrNull = (value: string) => (value.trim() ? Number(value) : null);
export const timeWindowPayload = (w: TimeWindowDraft): TimeWindow => ({
  kind: w.kind, start: w.start, end: w.end, months: [...w.months].sort((a, b) => a - b), reason: w.reason.trim(),
});
/** Fields that do not belong to the chosen kind are sent as null, so a kind switch never leaves stale values. */
export const scheduleRulePayload = (r: ScheduleRuleDraft): ScheduleRule => {
  const cycle = r.kind === "EVERY_N_DAYS";
  return {
    kind: r.kind, effect: r.effect, label: r.label,
    intervalDays: cycle ? numberOrNull(r.intervalDays) : null, anchorDate: cycle ? r.anchorDate || null : null,
    month: cycle ? null : numberOrNull(r.month), day: cycle ? null : numberOrNull(r.day),
    durationDays: cycle ? 1 : numberOrNull(r.durationDays) ?? 1,
    start: r.start || null, end: r.end || null, note: r.note.trim() || null,
  };
};
export function destinationDraft(dto?: DestinationDto) {
  return {
    name: dto?.name ?? "",
    description: dto?.description ?? "",
    interests: [...(dto?.interests ?? [])] as DestinationInterest[],
    googleMapsUrl: dto?.profile?.googleMapsUrl ?? "",
    address: dto?.profile?.address ?? "",
    suggestedDurationMinutes:
      dto?.suggestedDurationMinutes == null
        ? ""
        : String(dto.suggestedDurationMinutes),
    minimumDurationMinutes:
      dto?.minimumDurationMinutes == null
        ? ""
        : String(dto.minimumDurationMinutes),
    isOutdoor: dto?.isOutdoor ?? false,
    bestMonths: dto?.bestMonths ?? ([] as number[]),
    isMountainPass: dto?.isMountainPass ?? false,
    bestVisitTime: dto?.profile?.bestVisitTime ?? "",
    visitNotes: dto?.profile?.visitNotes ?? "",
    openingDays: dto?.openingDays ?? unknownSchedule(),
    timeWindows: (dto?.timeWindows ?? []).map(timeWindowDraft),
    scheduleRules: (dto?.scheduleRules ?? []).map(scheduleRuleDraft),
    sources: (dto?.profile?.sources ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      url: s.url ?? "",
    })),
  };
}
export type DestinationDraft = ReturnType<typeof destinationDraft>;
export function destinationDraftPayload(
  draft: DestinationDraft,
  dto?: DestinationDto,
): DestinationV3Input {
  const baseline = destinationDraft(dto);
  const payload: DestinationV3Input = {
    formVersion: "V3",
    ...(dto ? { expectedUpdatedAt: dto.updatedAt } : {}),
  };
  for (const key of [
    "name",
    "description",
    "googleMapsUrl",
  ] as const)
    if (!dto || draft[key] !== baseline[key]) payload[key] = draft[key];
  const interests = canonicalDestinationInterests(draft.interests);
  if (!dto || interests.join(",") !== canonicalDestinationInterests(baseline.interests).join(","))
    payload.interests = interests;
  if (!dto || draft.address !== baseline.address)
    payload.address = draft.address.trim() || null;
  for (const key of [
    "suggestedDurationMinutes",
    "minimumDurationMinutes",
  ] as const)
    if (!dto || draft[key] !== baseline[key])
      payload[key] = draft[key].trim() ? Number(draft[key]) : null;
  if (!dto || draft.isOutdoor !== baseline.isOutdoor)
    payload.isOutdoor = draft.isOutdoor;
  if (!dto || draft.isMountainPass !== baseline.isMountainPass)
    payload.isMountainPass = draft.isMountainPass;
  const months = [...draft.bestMonths].sort((a, b) => a - b);
  if (!dto || months.join(",") !== [...baseline.bestMonths].sort((a, b) => a - b).join(","))
    payload.bestMonths = months;
  for (const key of ["bestVisitTime", "visitNotes"] as const)
    if (draft[key] !== baseline[key]) payload[key] = draft[key].trim() || null;
  if (
    JSON.stringify(draft.openingDays) !== JSON.stringify(baseline.openingDays)
  )
    payload.openingDays = draft.openingDays;
  const timeWindows = draft.timeWindows.map(timeWindowPayload);
  if (JSON.stringify(timeWindows) !== JSON.stringify(baseline.timeWindows.map(timeWindowPayload)))
    payload.timeWindows = timeWindows;
  const scheduleRules = draft.scheduleRules.map(scheduleRulePayload);
  if (JSON.stringify(scheduleRules) !== JSON.stringify(baseline.scheduleRules.map(scheduleRulePayload)))
    payload.scheduleRules = scheduleRules;
  const changes = draft.sources.filter(
    (s) =>
      !s.id ||
      !baseline.sources.some(
        (b) => b.id === s.id && b.title === s.title && b.url === s.url,
      ),
  );
  if (changes.length) payload.sources = changes;
  const removed = baseline.sources.flatMap((s) =>
    s.id && !draft.sources.some((n) => n.id === s.id) ? [s.id] : [],
  );
  if (removed.length) payload.removedSourceIds = removed;
  return payload;
}
