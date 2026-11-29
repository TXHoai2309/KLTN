import type { MobilityConstraint, TripPace, TripRequirementInput, TripTransport } from "../trip-requirement/trip-requirement-contract";
import { seasonalSunsetMinute, SEASONAL_SUNSET_SOURCE } from "./planner-daylight";

/**
 * Ticket 06 (ADR-60 §3): scheduling policy derived from the party profile. Pure. Only an adults-only party with no
 * constraint gets the dense default; children, seniors and motion sickness lower every threshold.
 */
export type PartyProfile = { youngChildren: boolean; seniors: boolean; motionSickness: boolean };

export type PlanningPolicy = {
  pace: TripPace;
  /** Lunch must start in [earliestStartMinute, latestStartMinute] on a day whose activities span noon. */
  lunchWindow: { earliestStartMinute: number; latestStartMinute: number };
  maxDailyDriveMinutes: number;
  maxLegMinutes: number;
  /** Minutes before sunset by which the party must reach the place it sleeps. */
  darkBufferMinutes: number;
  /** Experience tags the party should avoid (destination tags, ticket 12). */
  avoidTags: string[];
  preferMultiNightStays: boolean;
};

export function profileFromFlags(flags: readonly MobilityConstraint[] | null | undefined): PartyProfile {
  const set = new Set(flags ?? []);
  return { youngChildren: set.has("YOUNG_CHILDREN"), seniors: set.has("SENIORS"), motionSickness: set.has("MOTION_SICKNESS") };
}

export const profileFromRequirement = (requirement: Pick<TripRequirementInput, "mobilityConstraints">) => profileFromFlags(requirement.mobilityConstraints?.flags);

export function derivePlanningPolicy(profile: PartyProfile, transport: TripTransport): PlanningPolicy {
  const gentle = profile.youngChildren || profile.seniors;
  const base = transport === "MOTORCYCLE" ? 300 : 360;
  return {
    pace: gentle ? "RELAXED" : profile.motionSickness ? "MODERATE" : "PACKED",
    lunchWindow: { earliestStartMinute: 11 * 60, latestStartMinute: gentle ? 13 * 60 : 13 * 60 + 30 },
    maxDailyDriveMinutes: profile.seniors || profile.motionSickness ? 240 : profile.youngChildren ? 270 : base,
    maxLegMinutes: profile.motionSickness ? 75 : gentle ? 120 : 180,
    darkBufferMinutes: gentle ? 30 : 0,
    avoidTags: [...(gentle ? ["HIKE_STEEP"] : []), ...(profile.seniors ? ["LONG_STAIRS"] : [])],
    preferMultiNightStays: gentle,
  };
}

export type SunsetLookup = (date: string, point: { latitude: number; longitude: number }) => { minute: number; source: string } | null;

/** Sunset from the sun-times service when given, else the seasonal table (labelled); null when neither knows the date. */
export function resolveSunset(date: string | null, point: { latitude: number; longitude: number }, live?: SunsetLookup): { minute: number; source: string } | null {
  if (!date) return null;
  const computed = live?.(date, point) ?? null;
  if (computed) return computed;
  const seasonal = seasonalSunsetMinute(date);
  return seasonal === null ? null : { minute: seasonal, source: SEASONAL_SUNSET_SOURCE };
}
