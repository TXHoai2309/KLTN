import "server-only";
import { z } from "zod";
import type { Database } from "@KLTN/db";
import { haversine } from "../trip-planner/planner-geography";
import { lunchAnchorIndex } from "./reference-itinerary-slots";
import type { PlannerDay, PlannerResult } from "../trip-planner/planner-contract";
import { activityAnchors, isLodgingPlace, nearbyActivitySuggestions } from "../tripsage-chat/tripsage-activities";
import { cleanPlaceName, type PlacesSearch } from "../tripsage-chat/tripsage-places";

/**
 * Spec S6 (REF-05): meal and "worth a stop" suggestions for a suggested trip. Google Places is asked once per itinerary
 * version and the result is kept 7 days in `reference_itinerary_suggestion_cache` (one row per itinerary), so page views
 * never call Places while the cache is fresh. Every item is unchecked Google Maps data: shown as "gợi ý, chưa kiểm tra",
 * never a visit, never Validator input. The API key stays inside `PlacesSearch` (server-only).
 */
export const SUGGESTION_CACHE_TTL_MS = 7 * 24 * 60 * 60_000;
/** A failed lookup is not stored; this keeps one instance from asking again on every view while Places is down. */
const FAILURE_RETRY_MS = 10 * 60_000;
const LUNCH_QUERY = "quán ăn nhà hàng";
const LUNCH_RADIUS_KM = 5;
const LUNCH_PER_SLOT = 3;

export const referenceSuggestionItemSchema = z.object({
  /** Day of the suggested itinerary (1-based, travel days not counted). */
  day: z.number().int().min(1).max(14),
  /** `visit-K` (near the K-th stop), `free` (free afternoon), `lunch`, `overnight` (evening near the night's town). */
  slot: z.string().regex(/^(visit-\d{1,2}|free|lunch|overnight)$/u),
  kind: z.enum(["MEAL", "ACTIVITY", "EVENING"]),
  placeId: z.string().min(1).max(100),
  name: z.string().min(1).max(80),
  distanceKm: z.number().min(0).max(50),
}).strict();
export type ReferenceSuggestionItem = z.infer<typeof referenceSuggestionItemSchema>;
const payloadSchema = z.object({ items: z.array(z.unknown()).max(200) });

/** Stored rows are re-read through the schema; a malformed item is dropped, never shown. */
export function readSuggestionPayload(payload: unknown): ReferenceSuggestionItem[] {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.items.flatMap(item => {
    const one = referenceSuggestionItemSchema.safeParse(item);
    return one.success ? [one.data] : [];
  });
}

/** Builds the suggestions for one sample schedule (reference days only, day 1 = first suggested day). */
export async function buildReferenceSuggestions(days: readonly PlannerDay[], places: PlacesSearch, signal?: AbortSignal): Promise<{ items: ReferenceSuggestionItem[]; reachedPlaces: boolean }> {
  const result = { days: [...days], journeyPlan: null } as unknown as PlannerResult;
  const { anchors, stopNames } = activityAnchors(result);
  let reachedPlaces = false;
  const counting: PlacesSearch = async (query, s, near) => {
    const outcome = await places(query, s, near);
    if (outcome.status !== "UNAVAILABLE") reachedPlaces = true;
    return outcome;
  };
  const nearby = await nearbyActivitySuggestions({ places: counting, anchors, stopNames, signal });
  const items: ReferenceSuggestionItem[] = [];
  for (const suggestion of nearby) {
    const match = /^d(\d{1,2})-(visit-\d{1,2}|free|overnight)$/u.exec(suggestion.slotId);
    if (!match || !suggestion.place?.placeId || (suggestion.kind !== "ACTIVITY" && suggestion.kind !== "EVENING")) continue;
    const item = referenceSuggestionItemSchema.safeParse({ day: Number(match[1]), slot: match[2], kind: suggestion.kind, placeId: suggestion.place.placeId, name: suggestion.place.name, distanceKm: suggestion.place.distanceKm });
    if (item.success) items.push(item.data);
  }
  const excluded = new Set(stopNames.map(name => name.toLowerCase()));
  const lunches = await Promise.all(days.map(async day => {
    const index = lunchAnchorIndex(day);
    if (index === null) return [];
    const anchor = day.stops[index]!.destination;
    const outcome = await counting(LUNCH_QUERY, signal, { latitude: anchor.latitude, longitude: anchor.longitude, radiusKm: LUNCH_RADIUS_KM }).catch(() => ({ status: "UNAVAILABLE" as const }));
    if (outcome.status !== "RESULTS") return [];
    return outcome.places
      .map(place => ({ place, name: cleanPlaceName(place.name), distanceKm: Math.round(haversine(anchor, place) * 10) / 10 }))
      .filter(({ place, name, distanceKm }) => name && distanceKm <= LUNCH_RADIUS_KM && !isLodgingPlace(place) && !excluded.has(name.toLowerCase()))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, LUNCH_PER_SLOT)
      .flatMap(({ place, name, distanceKm }) => {
        const item = referenceSuggestionItemSchema.safeParse({ day: day.day, slot: "lunch", kind: "MEAL", placeId: place.placeId, name, distanceKm });
        return item.success ? [item.data] : [];
      });
  }));
  items.push(...lunches.flat());
  return { items, reachedPlaces };
}

export type ReferenceSuggestionDependencies = {
  database: Pick<Database, "referenceItinerarySuggestionCache">;
  places: PlacesSearch;
  now?: () => Date;
};
export type ReferenceSuggestions = { items: ReferenceSuggestionItem[]; fetchedAt: string | null };

const failedAt = new Map<string, number>();
const inflight = new Map<string, Promise<ReferenceSuggestions>>();

/**
 * Cached suggestions for this itinerary version; builds them once when missing or older than 7 days.
 * Any failure returns no suggestions: the page still shows the itinerary (acceptance).
 */
export async function getReferenceSuggestions(itinerary: { id: string; updatedAt: string }, sampleDays: readonly PlannerDay[] | null, deps: ReferenceSuggestionDependencies): Promise<ReferenceSuggestions> {
  const now = (deps.now ?? (() => new Date()))();
  const key = `${itinerary.id}:${itinerary.updatedAt}`;
  try {
    const row = await deps.database.referenceItinerarySuggestionCache.findUnique({ where: { itineraryId: itinerary.id }, select: { version: true, payload: true, fetchedAt: true } });
    if (row && row.version === itinerary.updatedAt && now.getTime() - row.fetchedAt.getTime() < SUGGESTION_CACHE_TTL_MS)
      return { items: readSuggestionPayload(row.payload), fetchedAt: row.fetchedAt.toISOString() };
    const stale = row && row.version === itinerary.updatedAt ? { items: readSuggestionPayload(row.payload), fetchedAt: row.fetchedAt.toISOString() } : { items: [], fetchedAt: null };
    if (!sampleDays?.length || now.getTime() - (failedAt.get(key) ?? -Infinity) < FAILURE_RETRY_MS) return stale;
    const running = inflight.get(key);
    if (running) return running;
    const work = (async () => {
      const built = await buildReferenceSuggestions(sampleDays, deps.places);
      if (!built.reachedPlaces) { failedAt.set(key, now.getTime()); return stale; }
      const fetchedAt = new Date(now.getTime());
      const payload = JSON.parse(JSON.stringify({ items: built.items }));
      await deps.database.referenceItinerarySuggestionCache.upsert({
        where: { itineraryId: itinerary.id },
        create: { itineraryId: itinerary.id, version: itinerary.updatedAt, payload, fetchedAt },
        update: { version: itinerary.updatedAt, payload, fetchedAt },
      });
      failedAt.delete(key);
      return { items: built.items, fetchedAt: fetchedAt.toISOString() };
    })().finally(() => inflight.delete(key));
    inflight.set(key, work);
    return await work;
  } catch {
    failedAt.set(key, now.getTime());
    return { items: [], fetchedAt: null };
  }
}

/** Only these suggestions are used when a trip is saved (REF-06): the server's own cache, never the browser's list. */
export async function readCachedReferenceSuggestions(itinerary: { id: string; updatedAt: string }, database: Pick<Database, "referenceItinerarySuggestionCache">): Promise<ReferenceSuggestionItem[]> {
  const row = await database.referenceItinerarySuggestionCache.findUnique({ where: { itineraryId: itinerary.id }, select: { version: true, payload: true } }).catch(() => null);
  return row && row.version === itinerary.updatedAt ? readSuggestionPayload(row.payload) : [];
}
