import type { CompanionType, MobilityConstraint } from "../trip-requirement/trip-requirement-contract";
import type { TripsageTripInfo } from "./tripsage-chat-context";
import { extractPartyProfileSignals } from "./tripsage-relax-signals";
import { extractDesiredExperiences } from "./tripsage-desires";

/** Ticket 02 (ADR-60 §1–2): client-safe helpers around the party profile recorded in `tripInfo`. */

export const YOUNG_CHILD_MAX_AGE = 5;
export const CHILD_AGE_CHIP = "Bé mấy tuổi?";

export const isYoungChild = (child: { age?: number; ageAssumed?: true }) => child.ageAssumed === true || (child.age !== undefined && child.age <= YOUNG_CHILD_MAX_AGE);

/** Traveler count implied by the profile; `travelers` stays the source of truth when both exist. */
export function partySize(info: Pick<TripsageTripInfo, "party" | "travelers">): number | null {
  const party = info.party;
  if (!party) return info.travelers ?? null;
  return party.adults + (party.children?.length ?? 0) + (party.seniors ?? 0);
}

/**
 * Fills profile fields the model did not record from deterministic signals in the traveler's messages. Model-recorded
 * values always win; the "bé" with no age becomes an assumed under-6 child (ADR-60 §2). Returns the same object when nothing changed.
 */
export function mergeProfileSignals(info: TripsageTripInfo, texts: readonly string[]): TripsageTripInfo {
  const s = extractPartyProfileSignals(texts);
  const next: TripsageTripInfo = { ...info };
  let changed = false;
  if (!info.party && (s.children.length > 0 || s.seniors > 0 || s.adults !== null || s.noChildren)) {
    const childCount = s.children.length;
    const adults = s.adults ?? (info.travelers ? Math.max(0, info.travelers - childCount - s.seniors) : Math.max(1, childCount > 0 ? 2 : 1));
    next.party = { adults, ...(childCount > 0 || s.noChildren ? { children: s.children } : {}), ...(s.seniors > 0 ? { seniors: s.seniors } : {}) };
    if (!info.travelers) next.travelers = Math.min(20, Math.max(1, adults + childCount + s.seniors));
    changed = true;
  }
  const flags = new Set<MobilityConstraint>(info.mobilityConstraints ?? []);
  const before = flags.size;
  if (s.motionSickness) flags.add("MOTION_SICKNESS");
  if (flags.size !== before) { next.mobilityConstraints = [...flags]; changed = true; }
  if (!info.roomPlan && (s.rooms !== null || s.familyRoom)) {
    next.roomPlan = { ...(s.rooms !== null ? { rooms: s.rooms } : {}), ...(s.familyRoom ? { familyRoom: true } : {}) };
    changed = true;
  }
  if ((s.budgetCapVnd !== null && info.budget?.capVnd === undefined) || (s.budgetStyle && !info.budget?.style)) {
    next.budget = { ...info.budget, ...(info.budget?.capVnd === undefined && s.budgetCapVnd !== null ? { capVnd: s.budgetCapVnd } : {}), ...(!info.budget?.style && s.budgetStyle ? { style: s.budgetStyle } : {}) };
    changed = true;
  }
  if (!info.desiredExperiences) {
    const desires = extractDesiredExperiences(texts);
    if (desires.length) { next.desiredExperiences = desires; changed = true; }
  }
  return changed ? next : info;
}

/** Mobility flags the planner requirement receives: recorded flags plus what the party implies. */
export function profileMobilityFlags(info: Pick<TripsageTripInfo, "party" | "mobilityConstraints">): MobilityConstraint[] {
  const flags = new Set<MobilityConstraint>(info.mobilityConstraints ?? []);
  if (info.party?.children?.some(isYoungChild)) flags.add("YOUNG_CHILDREN");
  if ((info.party?.seniors ?? 0) > 0) flags.add("SENIORS");
  return [...flags];
}

/** `companions` and `mobilityConstraints` for `tripRequirementInputSchema`; null when the profile says nothing (never invented). */
export function requirementProfileFields(info: TripsageTripInfo): { companions: { type: CompanionType; groupSize: number } | null; mobilityConstraints: { flags: MobilityConstraint[] } | null } {
  const size = Math.max(1, Math.min(20, info.travelers ?? partySize(info) ?? 1));
  const family = (info.party?.children?.length ?? 0) > 0 || (info.party?.seniors ?? 0) > 0;
  const type: CompanionType | null = family && size >= 2 ? "FAMILY" : size === 1 && info.travelers === 1 ? "SOLO" : null;
  const flags = profileMobilityFlags(info);
  return { companions: type ? { type, groupSize: size } : null, mobilityConstraints: flags.length ? { flags } : null };
}

/** Children counted as half a portion and sharing a bed; used by the cost table (ticket 03). */
export function youngChildCount(info: Pick<TripsageTripInfo, "party">): number {
  return info.party?.children?.filter(isYoungChild).length ?? 0;
}

/** One-line statement of the profile assumptions, for the assistant to say aloud (ADR-60 §2). */
export function profileAssumptionNote(info: TripsageTripInfo): string | null {
  return info.party?.children?.some(child => child.ageAssumed) ? "Đang tạm hiểu bé dưới 6 tuổi (khách chưa nói tuổi): nói rõ 1 câu giả định này, nút 'Bé mấy tuổi?' đã hiện để khách sửa." : null;
}
