import type { Database, Prisma } from "@KLTN/db";
import { visibleDestinationWhere, isDestinationEligibleForNewItinerary, findEligibleDestinationIds } from "../destination/destination-eligibility";
import {
  destinationScheduleRulesSelect,
  destinationTimeWindowsSelect,
  scheduleRuleFromRow,
  timeWindowFromRow,
  type ScheduleRule,
  type TimeWindow,
} from "../destination/destination-visit-timing";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { destinationMediaWhere, isDestinationMediaUsable } from "../destination/destination-media-eligibility";
import { richContentText } from "../culture/culture-rich-content";
import type { TripInterest } from "../trip-requirement/trip-requirement-contract";
import type { z } from "zod";
import type { plannerDestinationSchema } from "./planner-contract";
import { EXTERNAL_PLACE_ID_PREFIX } from "./external-place-id";
import { EXTERNAL_PLACE_DEFAULT_STAY_MINUTES } from "./planner-external-stay";

export type PlannerCandidate = z.infer<typeof plannerDestinationSchema> & {
  visibility: string; revision: string; suggestedDurationMinutes: number | null; minimumDurationMinutes: number | null;
  /** Canonical Explore destination interests (`Destination.interests`); fallback to `category` when omitted. */
  interests?: TripInterest[];
  /** Explicit traveler-chosen duration override (ADR-48/ADR-51): set only when the traveler stated how long to stay. */
  userChosenDuration?: true;
  isOutdoor?: boolean;
  /** Mountain pass / dangerous road stretch (ADR-67 / spec Q11); optimizer avoids post-sunset transit. */
  isMountainPass?: boolean;
  /** Peak seasonal months (1–12); empty or omitted means no seasonal preference. */
  bestMonths?: number[];
  /** Optional ticket price string from catalog Destination (Point 5); never passed to Validator. */
  ticketPrice?: string | null;
  /** Editorial "best time to visit" and visit notes (L3); advisory text for the chat, never passed to the Validator. */
  bestVisitTime?: string;
  visitNotes?: string;
  /** ADR-71 structured soft visit windows (`BEST` / `AVOID` scoped by month) and special schedule rules (`ONLY_OPEN` / `HIGHLIGHT`). */
  timeWindows?: TimeWindow[];
  scheduleRules?: ScheduleRule[];
  openingDays: { dayOfWeek: string; status: string; intervals: { opensAtMinute: number; closesAtMinute: number }[] }[];
};
export const MAX_CANDIDATES = 64;
export { EXTERNAL_PLACE_ID_PREFIX };
/** Google place ids are url-safe; the whole prefixed id must fit the 128-character destination id of the planner contract. */
export const isSchedulablePlaceId = (placeId: string) => /^[A-Za-z0-9_-]{1,100}$/.test(placeId);
export const isExternalPlannerCandidate = (candidate: Pick<PlannerCandidate, "external">) => candidate.external === true;
/**
 * An external place as a scheduler candidate. Name and coordinates come from the server-side `searchPlaces` result of the
 * current turn only. It carries no hours and no minimum stay (unknown, never invented); the stay is the suggested default.
 */
export function externalPlannerCandidate(place: { placeId: string; name: string; latitude: number; longitude: number }): PlannerCandidate {
  return { id: `${EXTERNAL_PLACE_ID_PREFIX}${place.placeId}`, name: place.name, description: "", area: "Hà Giang", category: "Ngoài danh mục", address: null,
    latitude: place.latitude, longitude: place.longitude, image: null, external: true, visibility: "EXTERNAL", revision: "external",
    suggestedDurationMinutes: EXTERNAL_PLACE_DEFAULT_STAY_MINUTES, minimumDurationMinutes: null, openingDays: [] };
}
export type PlannerCandidateInventory = { candidates: PlannerCandidate[]; publicRowCount: number; invalidCoordinateCount: number; excludedCount: number };
const select = {
  id: true, name: true, description: true, shortDescription: true, area: true, category: true, interests: true, address: true, googleMapsUrl: true,
  latitude: true, longitude: true, visibility: true, updatedAt: true, contentRevision: true,
  suggestedDurationMinutes: true, minimumDurationMinutes: true, isOutdoor: true, isMountainPass: true, bestMonths: true, ticketPrice: true, bestVisitTime: true, visitNotes: true,
  media: { where: destinationMediaWhere, take: 20, orderBy: [{ isCover: "desc" as const }, { position: "asc" as const }, { id: "asc" as const }], select: { url: true, alt: true, author: true, sourceUrl: true, websiteRights: true, storageReference: true } },
  openingDays: { orderBy: { dayOfWeek: "asc" as const }, select: { dayOfWeek: true, status: true, intervals: { orderBy: { opensAtMinute: "asc" as const }, select: { opensAtMinute: true, closesAtMinute: true } } } },
  timeWindows: destinationTimeWindowsSelect,
  scheduleRules: destinationScheduleRulesSelect,
} satisfies Prisma.DestinationSelect;
export async function retrievePlannerCandidates(database: Pick<Database, "destination">, ids?: readonly string[], excludedIds: readonly string[] = []): Promise<PlannerCandidate[]> {
  return (await retrievePlannerCandidateInventory(database, ids, excludedIds)).candidates;
}
export async function retrievePlannerCandidateInventory(database: Pick<Database, "destination">, ids?: readonly string[], excludedIds: readonly string[] = []): Promise<PlannerCandidateInventory> {
  const rows = await database.destination.findMany({ where: { ...visibleDestinationWhere, ...(ids ? { id: { in: [...ids] } } : {}) }, select, orderBy: { id: "asc" }, take: MAX_CANDIDATES });
  const publicRows = rows.filter(isDestinationEligibleForNewItinerary);
  const coordinateValid = (row: typeof rows[number]) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude) && Math.abs(row.latitude) <= 90 && Math.abs(row.longitude) <= 180;
  const candidates = publicRows.filter(row => !excludedIds.includes(row.id) && coordinateValid(row)).map(row => {
    const image = row.media.find(m => isDestinationMediaUsable(m, row.id));
    const verifiedUrl = row.googleMapsUrl && publicHttpsUrl.safeParse(row.googleMapsUrl).success ? row.googleMapsUrl : undefined;
    return { id: row.id, name: row.name, description: richContentText(row.shortDescription || row.description).slice(0, 1000), area: row.area, category: row.category,
      ...(row.interests?.length ? { interests: row.interests } : {}),
      address: row.address, latitude: row.latitude, longitude: row.longitude, ...(verifiedUrl ? { googleMapsUrl: verifiedUrl } : {}),
      image: image ? { url: image.url, alt: image.alt, author: image.author, sourceUrl: image.sourceUrl && publicHttpsUrl.safeParse(image.sourceUrl).success ? image.sourceUrl : null } : null,
      visibility: row.visibility, revision: `${row.contentRevision}:${row.updatedAt.toISOString()}`, suggestedDurationMinutes: row.suggestedDurationMinutes,
      minimumDurationMinutes: row.minimumDurationMinutes, isOutdoor: row.isOutdoor,
      ...(row.isMountainPass ? { isMountainPass: true } : {}),
      ...(row.bestMonths?.length ? { bestMonths: row.bestMonths } : {}),
      ...(row.ticketPrice != null ? { ticketPrice: row.ticketPrice } : {}),
      ...(row.bestVisitTime?.trim() ? { bestVisitTime: row.bestVisitTime.trim() } : {}), ...(row.visitNotes?.trim() ? { visitNotes: row.visitNotes.trim() } : {}),
      ...(row.timeWindows?.length ? { timeWindows: row.timeWindows.map(timeWindowFromRow) } : {}),
      ...(row.scheduleRules?.length ? { scheduleRules: row.scheduleRules.map(scheduleRuleFromRow) } : {}),
      openingDays: row.openingDays };
  });
  return { candidates, publicRowCount: publicRows.length, invalidCoordinateCount: publicRows.filter(row => !excludedIds.includes(row.id) && !coordinateValid(row)).length,
    excludedCount: publicRows.filter(row => excludedIds.includes(row.id)).length };
}
export function candidateSnapshot(candidate: PlannerCandidate) { return JSON.stringify(candidate); }
export async function recheckPlannerCandidates(database: Pick<Database, "destination">, candidates: readonly PlannerCandidate[], excludedIds: readonly string[] = []): Promise<boolean> {
  // External places are never stored, so there is nothing in the database to re-read for them.
  const ids = candidates.filter(candidate => !isExternalPlannerCandidate(candidate)).map(candidate => candidate.id);
  if (!ids.length) return true;
  if ((await findEligibleDestinationIds(ids, database)).length !== ids.length) return false;
  const current = new Map((await retrievePlannerCandidates(database, ids, excludedIds)).map(candidate => [candidate.id, candidateSnapshot(candidate)]));
  return candidates.every(candidate => isExternalPlannerCandidate(candidate) || current.get(candidate.id) === candidateSnapshot(candidate));
}
const normalized = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
// Ranking heuristic only, not an approved taxonomy mapping or a factual suitability claim.
const terms: Record<TripInterest, string[]> = {
  NATURE: ["thien nhien", "nui", "deo", "thac", "hang", "canh quan"], CULTURE_HISTORY: ["van hoa", "lich su", "di tich", "dinh", "pho co"],
  ETHNIC_VILLAGES: ["ban lang", "cong dong", "dan toc"], PHOTOGRAPHY: ["ngam canh", "check-in", "chup anh"],
  FOOD: ["am thuc", "cho", "mon an"], ADVENTURE: ["kham pha", "trekking", "mao hiem"], RELAXATION: ["thu gian", "nghi duong"],
};
// shortcut: a name list instead of an Admin "featured" field; add the field when Admin must manage it.
const FEATURED_NAMES = ["lung cu", "quan ba", "dinh thu ho vuong", "pho co dong van", "ma pi leng", "nho que", "tham ma", "lo lo chai", "pa vi", "du gia", "sung la"];
export const isFeaturedDestination = (candidate: { name: string }) => { const name = normalized(candidate.name); return FEATURED_NAMES.some(item => name.includes(item)); };
/** Returns the subset of `interests` matched by `candidate`, reading canonical `candidate.interests` first with legacy `category` fallback. */
export function matchedCandidateInterests(
  candidate: Pick<PlannerCandidate, "category" | "interests">,
  interests: readonly TripInterest[],
): TripInterest[] {
  if (!interests.length) return [];
  const hasCanonical = Boolean(candidate.interests && candidate.interests.length > 0);
  const canonicalSet = hasCanonical ? new Set<TripInterest>(candidate.interests!) : null;
  const text = normalized(candidate.category || "");
  return interests.filter(interest => {
    if (canonicalSet?.has(interest)) return true;
    // Canonical DestinationInterest covers the 5 Explore tags; fall back to `category` when canonical list is absent
    // or for legacy interest values not stored in DestinationInterest (PHOTOGRAPHY / FOOD).
    if (!hasCanonical || interest === "PHOTOGRAPHY" || interest === "FOOD") {
      return terms[interest].some(term => text.includes(term));
    }
    return false;
  });
}
export function interestScore(candidate: Pick<PlannerCandidate, "category" | "interests">, interests: readonly TripInterest[]) {
  return matchedCandidateInterests(candidate, interests).length;
}

/**
 * Extracts a soft preferred visit window (minutes since midnight) from editorial `bestVisitTime` prose.
 * Used purely as a soft scoring bonus in itinerary optimization; never alters Validator opening-hour checks.
 */
export function parseBestVisitWindow(bestVisitTime?: string | null): { startMinute: number; endMinute: number } | null {
  if (!bestVisitTime?.trim()) return null;
  const text = normalized(bestVisitTime);
  const range = /(\d{1,2})\s*(?:h|:|gio)\s*(\d{0,2})\s*(?:-|–|—|den|toi)\s*(\d{1,2})\s*(?:h|:|gio)?\s*(\d{0,2})/u.exec(text);
  if (range) {
    const sh = Number(range[1]), sm = range[2] ? Number(range[2]) : 0;
    const eh = Number(range[3]), em = range[4] ? Number(range[4]) : 0;
    if (sh >= 4 && sh <= 22 && eh >= 5 && eh <= 23 && sm < 60 && em < 60) {
      const startMinute = sh * 60 + sm;
      const endMinute = eh * 60 + em;
      if (startMinute < endMinute) return { startMinute, endMinute };
    }
  }
  if (/binh minh|san may|sang som|tu 5h|5 gio|5h/u.test(text)) return { startMinute: 300, endMinute: 510 };
  if (/hoang hon|chieu muon|cuoi chieu/u.test(text)) return { startMinute: 900, endMinute: 1080 };
  if (/buoi sang|sang\b/u.test(text)) return { startMinute: 450, endMinute: 690 };
  if (/buoi chieu|chieu\b/u.test(text)) return { startMinute: 810, endMinute: 1050 };
  return null;
}
