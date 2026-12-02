import { z } from "zod";
import { cleanDocumentSourceTitle } from "@/lib/traveler-display-clean";
import { formatTripDateRangeShort } from "../../lib/traveler-trip-title";
import { WAY_TO_HA_GIANG, resolveWayToHaGiang, tripJourneySchema, type TripJourney } from "../trip-origin/trip-origin-contract";
import { DAY_WINDOW_EARLIEST_MINUTE, dayWindowOverrideSchema } from "../trip-requirement/trip-requirement-contract";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { ASSUMABLE_FIELDS, type AssumableField } from "../trip-validation/trip-proposal-contract";
import type { AccessLegPart } from "./tripsage-access-leg";
import type { CostPart } from "./tripsage-cost";
import { LODGING_KINDS } from "./tripsage-chat-parts";
import type { TimelineSuggestion } from "./tripsage-timeline";
import {
  INTEREST_VALUES,
  MAX_DURATION_DAYS,
  MIN_DURATION_DAYS,
  PACE_VALUES,
  TRANSPORT_VALUES,
  isValidCalendarDate,
  type TripInterest,
  type TripPace,
} from "../trip-requirement/trip-requirement-contract";

/**
 * Client-safe (pure, no server imports): the structured request context shared by the chat browser client
 * and the chat route. The server never trusts it beyond these strict schemas and re-validates everything it schedules.
 */

export const overnightAreaConstraintSchema = z.object({
  afterDay: z.number().int().min(1).max(13),
  area: z.string().trim().min(2).max(60),
}).strict();
export type OvernightAreaConstraint = z.infer<typeof overnightAreaConstraintSchema>;

const clock = z.number().int().min(0).max(1439);

/** Default departure (07:00) applied when the traveler has not set it (ADR-43). ADR-63 removed the return clock default. */
export const DEFAULT_DEPARTURE_MINUTE = 420;

/** Normalizes capitalization of proper nouns inside reviewed RAG document source titles (C3 / P6). */
export function formatDocumentSourceTitle(rawTitle: string): string {
  return cleanDocumentSourceTitle(rawTitle);
}

/**
 * Trip info the conversation has recorded so far (ADR-42 / ADR-43). Every field is optional: the assistant fills it through
 * `recordTripInfo` as the traveler answers. Confirmed origin coordinates travel separately in `journey`.
 */
export const tripInfoSchema = z.object({
  transport: z.enum(TRANSPORT_VALUES).optional(),
  durationDays: z.number().int().min(MIN_DURATION_DAYS).max(MAX_DURATION_DAYS).optional(),
  startDate: z.string().refine(isValidCalendarDate).optional(),
  /** D7: whole-trip departure & return dates including transit days (YYYY-MM-DD). Sightseeing stays within [tripStartDate, tripEndDate]. */
  tripStartDate: z.string().refine(isValidCalendarDate).optional(),
  tripEndDate: z.string().refine(isValidCalendarDate).optional(),
  interests: z.array(z.enum(INTEREST_VALUES)).min(1).max(INTEREST_VALUES.length).optional(),
  pace: z.enum(PACE_VALUES).optional(),
  travelers: z.number().int().min(1).max(99).optional(),
  /** Day rhythm (ADR-42 §3): lunch 60-120 min, latest visit end 15:00-18:00 (minutes of the day). */
  lunchMinutes: z.number().int().min(60).max(120).optional(),
  dayEndMinute: z.number().int().min(900).max(1080).optional(),
  /** Earliest Day 1 visit when the traveler wants to rest after arriving (e.g. "chiều mới đi"), 05:00-19:00. */
  firstDayStartMinute: z.number().int().min(DAY_WINDOW_EARLIEST_MINUTE).max(1140).optional(),
  /** ADR-62: per-day visit windows the traveler asked for (e.g. Day 2 from 05:00 to watch clouds), 05:00-21:00. */
  dayWindows: z.array(dayWindowOverrideSchema).max(30).optional(),
  /**
   * ADR-65: Day 1 departure clock the traveler stated (coach: the coach leaves home; own vehicle: leaving the origin).
   * Unset means the system schedules it (ADR-64). Without `wayToHaGiang` it is read as a legacy clock (old conversations).
   */
  departureMinute: clock.optional(),
  /** Retired by ADR-63. Accepted only so saved conversations still parse; never read or recorded. */
  returnDeadlineMinute: clock.optional(),
  /** ADR-64: "COACH" (default, sleeper coach to TP Hà Giang) or "OWN_VEHICLE" (self-drive from origin). */
  wayToHaGiang: z.enum(WAY_TO_HA_GIANG).optional(),
  /**
   * ADR-61/ADR-65: return clock the traveler stated (coach: the coach home leaves TP Hà Giang; own vehicle: the drive home
   * starts on a travel-only final day). Unset means the system schedules it.
   */
  returnDepartureMinute: clock.optional(),
  /** Required stops (ADR-43 §2, Glossary: Required stop): up to 4 destination IDs from `listDestinations`. */
  mustIncludeDestinationIds: z.array(z.string().trim().min(1).max(128)).max(4).optional(),
  /** Where the traveler lives (free text city name, ticket 04); never coordinates. */
  homeCity: z.string().trim().min(1).max(80).optional(),
  /** First-cluster fields filled as server assumptions in an Assumed draft (ADR-44). Cleared as the traveler confirms or changes them. */
  assumedFields: z.array(z.enum(ASSUMABLE_FIELDS)).max(ASSUMABLE_FIELDS.length).optional(),
  /** Set to true when the traveler declines the post-itinerary meal-suggestions offer so the assistant will not ask again (Ticket 12). */
  mealSuggestionsDeclined: z.boolean().optional(),
  /** Preferred lodging kind for reference price lookups (SerpApi D1); recorded once when the traveler answers. */
  lodgingKind: z.enum(LODGING_KINDS).optional(),
  /** Set to true when the traveler declines flying to Hà Nội so searchFlights is never called for this trip (SerpApi D7). */
  flightDeclined: z.boolean().optional(),
  /** Traveler-stated overnight area constraints (Point 1: e.g. "tối ngày 2 nghỉ ở Đồng Văn"), persisted across edit turns unless cleared. */
  overnightAreas: z.array(overnightAreaConstraintSchema).max(13).optional(),
}).strict();
export type TripsageTripInfo = z.infer<typeof tripInfoSchema>;
export type { AssumableField };

/** Second-cluster defaults the server applies without asking (ADR-42 §5, ADR-64 removes clock defaults). */
export const TRIP_INFO_DEFAULTS: {
  interests: TripInterest[];
  pace: TripPace;
  travelers: number;
} = {
  interests: ["NATURE", "ADVENTURE"],
  pace: "PACKED", // owner decision 2026-11-22 (ADR-46): afternoons are used by default; the traveler can still ask for a calmer pace
  travelers: 2,
};
export type DefaultedField = keyof typeof TRIP_INFO_DEFAULTS;

export function withTripInfoDefaults(info: TripsageTripInfo) {
  const defaulted = (Object.keys(TRIP_INFO_DEFAULTS) as DefaultedField[]).filter(key => info[key] === undefined);
  return { info: { ...TRIP_INFO_DEFAULTS, ...info }, defaulted };
}

/** Merges ADR-64 `wayToHaGiang` into a journey while keeping legacy user clocks readable for old conversations. */
export function resolveEffectiveJourney(journey: TripJourney | null | undefined, tripInfo: TripsageTripInfo | null | undefined): TripJourney | null {
  if (!journey) return null;
  const wayToHaGiang = tripInfo?.wayToHaGiang ?? journey.wayToHaGiang;
  const legacyDeparture = tripInfo?.departureMinute ?? journey.departureMinute ?? null;
  const hasExplicitLegacyClock = wayToHaGiang === undefined && legacyDeparture !== null;
  return {
    ...journey,
    ...(wayToHaGiang !== undefined ? { wayToHaGiang } : {}),
    departureMinute: legacyDeparture,
    returnDepartureMinute: hasExplicitLegacyClock
      ? (journey.returnDepartureMinute ?? legacyDeparture)
      : journey.returnDepartureMinute,
  };
}

/** A change to these fields makes the previous itinerary obsolete, so it is no longer sent as the current one. */
export function changesItinerary(previous: TripsageTripInfo | null, next: TripsageTripInfo): boolean {
  if (!previous) return false;
  if ((["transport", "durationDays", "startDate"] as const).some(key => previous[key] !== undefined && previous[key] !== next[key])) return true;
  if (resolveWayToHaGiang({ wayToHaGiang: previous.wayToHaGiang }, "COACH") !== resolveWayToHaGiang({ wayToHaGiang: next.wayToHaGiang }, "COACH")) return true;
  if ((previous.mustIncludeDestinationIds ?? []).join(",") !== (next.mustIncludeDestinationIds ?? []).join(",")) return true;
  const overnightKey = (items?: readonly { afterDay: number; area: string }[]) =>
    (items ?? []).map(item => `${item.afterDay}:${item.area}`).join("|");
  if (overnightKey(previous.overnightAreas) !== overnightKey(next.overnightAreas)) return true;
  if ((previous.firstDayStartMinute ?? null) !== (next.firstDayStartMinute ?? null)) return true;
  const dayWinKey = (items?: readonly { day: number; startMinute?: number; endMinute?: number }[]) =>
    (items ?? []).map(item => `${item.day}:${item.startMinute ?? ""}-${item.endMinute ?? ""}`).join("|");
  if (dayWinKey(previous.dayWindows) !== dayWinKey(next.dayWindows)) return true;
  if ((previous.returnDepartureMinute ?? null) !== (next.returnDepartureMinute ?? null)) return true;
  return (previous.departureMinute ?? null) !== (next.departureMinute ?? null);
}

const minute = z.number().int().min(0).max(1440).nullable();
/** Compact summary of the latest itinerary: no coordinates, no checks, no routes. */
export const tripsageItinerarySummarySchema = z.object({
  days: z.array(z.object({
    day: z.number().int().min(1).max(MAX_DURATION_DAYS),
    stops: z.array(z.object({ id: z.string().min(1).max(320), name: z.string().min(1).max(200), arrivalMinute: minute, departureMinute: minute }).strict()).max(8),
    /** Per-day routed metrics carried across turns so follow-up 5W1H explanations stay grounded (display-only). */
    distanceKm: z.number().min(0).max(5_000).nullable().optional(),
    drivingMinutes: z.number().int().min(0).max(3_000).nullable().optional(),
    restMinutes: z.number().int().min(0).max(1_000).nullable().optional(),
  }).strict()).max(MAX_DURATION_DAYS),
  /** Routed distance of the whole trip, for the fuel estimate only (never a validation input). */
  distanceKm: z.number().min(0).max(10_000).nullable().optional(),
}).strict();
export type TripsageItinerarySummary = z.infer<typeof tripsageItinerarySummarySchema>;

export function itineraryDistanceKm(result: PlannerResult): number | null {
  const meters = result.journeyPlan?.totals.distanceMeters ?? (result.days.every(day => typeof day.distanceMeters === "number") ? result.days.reduce((sum, day) => sum + day.distanceMeters!, 0) : null);
  return meters === null ? null : Math.round(meters / 100) / 10;
}

export function summarizeItinerary(result: PlannerResult): TripsageItinerarySummary {
  const legs = result.journeyPlan?.legs ?? [];
  return {
    distanceKm: itineraryDistanceKm(result),
    days: result.days.map(day => {
      const dayLegs = legs.filter(leg => leg.day === day.day);
      const restMinutes = dayLegs.length > 0 ? dayLegs.reduce((sum, leg) => sum + (leg.restMinutes ?? 0), 0) : null;
      const distanceKm = typeof day.distanceMeters === "number" ? Math.round((day.distanceMeters / 1000) * 10) / 10 : null;
      const drivingMinutes = typeof day.travelSeconds === "number" ? Math.ceil(day.travelSeconds / 60) : null;
      return {
        day: day.day,
        stops: day.stops.map(stop => ({ id: stop.destination.id, name: stop.destination.name, arrivalMinute: stop.arrivalMinute, departureMinute: stop.departureMinute })),
        ...(distanceKm !== null ? { distanceKm } : {}),
        ...(drivingMinutes !== null ? { drivingMinutes } : {}),
        ...(restMinutes !== null ? { restMinutes } : {}),
      };
    }),
  };
}

/** Data parts the planning chat streams besides the itinerary. The browser renders only schema-valid parts. */
export const tripInfoPartSchema = z.object({ tripInfo: tripInfoSchema }).strict();
export const quickRepliesPartSchema = z.object({ replies: z.array(z.string().trim().min(1).max(40)).min(1).max(4) }).strict();
export const originCandidateDisplaySchema = z.object({ candidateId: z.string().min(1).max(64), label: z.string().trim().min(1).max(300) }).strict();
export type OriginCandidateDisplay = z.infer<typeof originCandidateDisplaySchema>;
export const originCandidatesPartSchema = z.object({
  candidates: z.array(originCandidateDisplaySchema).min(1).max(3),
  token: z.string().min(1).max(8_192),
}).strict();
export type OriginCandidatesPart = z.infer<typeof originCandidatesPartSchema>;
export const journeyPartSchema = z.object({ journey: tripJourneySchema }).strict();
export type JourneyPart = z.infer<typeof journeyPartSchema>;

const safeDocumentTitle = z.string().trim().min(1).max(160)
  .refine(value => !/https?:\/\/|\/api\/|blob\.vercel-storage\.com|\b(?:file|data|javascript):/iu.test(value));
export const sourceItemSchema = z.union([
  z.object({ domain: z.string().min(3).max(253).regex(/^[a-z0-9.-]+$/u) }).strict(),
  z.object({ kind: z.literal("DOCUMENT"), title: safeDocumentTitle }).strict(),
]);
export const sourcesPartSchema = z.object({ sources: z.array(sourceItemSchema).min(1).max(12) }).strict();
export type ChatSourceItem = z.infer<typeof sourceItemSchema>;
export type SourcesPart = z.infer<typeof sourcesPartSchema>;

const MAX_CLIENT_HISTORY_MESSAGES = 40;

/**
 * Strips bulky non-text UI/tool/data parts (such as full `data-itinerary` geometries) before POSTing `messages`
 * to `/api/ai/chat`, because the server only reads text parts from `messages` and receives structured state
 * separately via `journey`, `tripInfo`, `currentItinerary` and `accessLeg`.
 */
export function compactChatMessagesForRequest(messages: readonly unknown[]): unknown[] {
  const compacted: unknown[] = [];
  for (const item of messages) {
    if (!item || typeof item !== "object" || !Array.isArray((item as { parts?: unknown }).parts)) {
      compacted.push(item);
      continue;
    }
    const record = item as { id?: unknown; role?: unknown; parts: unknown[] };
    const keptParts: unknown[] = [];
    let hasText = false;
    for (const part of record.parts) {
      if (!part || typeof part !== "object") continue;
      const obj = part as Record<string, unknown>;
      if (obj.type === "text" && typeof obj.text === "string") {
        hasText = true;
        keptParts.push({ type: "text", text: obj.text });
      } else if (record.role === "assistant" && obj.type === "data-hotels" && obj.data && typeof obj.data === "object") {
        const data = obj.data as Record<string, unknown>;
        const firstHotel = Array.isArray(data.hotels) && data.hotels[0] && typeof data.hotels[0] === "object"
          ? (data.hotels[0] as Record<string, unknown>)
          : null;
        if (typeof data.near === "string" && typeof firstHotel?.checkInDate === "string" && typeof firstHotel?.checkOutDate === "string") {
          keptParts.push({
            type: "data-hotels-ref",
            ...(typeof data.destinationId === "string" ? { destinationId: data.destinationId } : {}),
            near: data.near,
            checkInDate: firstHotel.checkInDate,
            checkOutDate: firstHotel.checkOutDate,
            ...(typeof data.kind === "string" ? { kind: data.kind } : {}),
            ...(typeof data.adults === "number" ? { adults: data.adults } : {}),
          });
        }
      } else if (record.role === "assistant" && obj.type === "data-hotels-ref") {
        keptParts.push(obj);
      } else if (record.role === "assistant" && obj.type === "data-flights" && obj.data && typeof obj.data === "object") {
        const data = obj.data as Record<string, unknown>;
        const firstOffer = Array.isArray(data.offers) && data.offers[0] && typeof data.offers[0] === "object"
          ? (data.offers[0] as Record<string, unknown>)
          : null;
        const firstPrice = firstOffer?.price && typeof firstOffer.price === "object"
          ? (firstOffer.price as Record<string, unknown>)
          : null;
        if (typeof data.departureDate === "string") {
          keptParts.push({
            type: "data-flights-ref",
            ...(typeof data.originAirport === "string" ? { originAirport: data.originAirport } : {}),
            departureDate: data.departureDate,
            ...(typeof data.returnDate === "string" ? { returnDate: data.returnDate } : {}),
            ...(typeof data.adults === "number" ? { adults: data.adults } : {}),
            ...(typeof data.roundTrip === "boolean" ? { roundTrip: data.roundTrip } : {}),
            ...(typeof firstPrice?.total === "string" ? { cheapestTotal: firstPrice.total } : {}),
            ...(typeof firstPrice?.currency === "string" ? { currency: firstPrice.currency } : {}),
            ...(typeof data.lookupDate === "string" ? { lookupDate: data.lookupDate } : {}),
          });
        }
      } else if (record.role === "assistant" && obj.type === "data-flights-ref") {
        keptParts.push(obj);
      }
    }
    if (record.role === "assistant" && !hasText && keptParts.length === 0) continue;
    compacted.push({
      ...(typeof record.id === "string" ? { id: record.id } : {}),
      role: record.role,
      parts: keptParts,
    });
  }
  return compacted.length > MAX_CLIENT_HISTORY_MESSAGES
    ? compacted.slice(-MAX_CLIENT_HISTORY_MESSAGES)
    : compacted;
}

export function addCalendarDaysIso(iso: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + delta)).toISOString().slice(0, 10);
}

export function calendarDayDiff(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

function isOvernightBusDirection(
  segments: readonly { mode: string; departTime?: string; durationMinutes: number }[],
  direction: "outbound" | "return",
): boolean {
  if (segments.length !== 1 || segments[0]!.mode !== "SLEEPER_BUS") return false;
  const seg = segments[0]!;
  const m = seg.departTime ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(seg.departTime.trim()) : null;
  if (m) {
    const dep = Number(m[1]) * 60 + Number(m[2]);
    return dep >= 19 * 60 || dep < 5 * 60 || dep + seg.durationMinutes >= 24 * 60;
  }
  return direction === "return";
}

export function resolveWholeTripDates(input: {
  tripInfo?: TripsageTripInfo | null;
  sightseeingStartDate?: string | null;
  sightseeingEndDate?: string | null;
  durationDays?: number | null;
  accessLeg?: Pick<AccessLegPart, "outbound" | "return" | "outboundMinutes" | "returnMinutes"> | null;
}): {
  tripStartDate: string | null;
  tripEndDate: string | null;
  sightseeingStartDate: string | null;
  sightseeingEndDate: string | null;
  hasPreTravelDay: boolean;
  hasPostTravelDay: boolean;
} {
  const sightseeingStartDate = input.sightseeingStartDate ?? input.tripInfo?.startDate ?? null;
  const days = input.durationDays ?? input.tripInfo?.durationDays ?? null;
  const sightseeingEndDate =
    input.sightseeingEndDate
    ?? (sightseeingStartDate && days ? addCalendarDaysIso(sightseeingStartDate, Math.max(0, days - 1)) : sightseeingStartDate);

  const outboundNightBusOnly = input.accessLeg ? isOvernightBusDirection(input.accessLeg.outbound, "outbound") : false;
  const returnNightBusOnly = input.accessLeg ? isOvernightBusDirection(input.accessLeg.return, "return") : false;

  const explicitStart = input.tripInfo?.tripStartDate ?? null;
  const explicitEnd = input.tripInfo?.tripEndDate ?? null;
  if (explicitStart && explicitEnd && explicitEnd >= explicitStart) {
    const preDiff = sightseeingStartDate ? calendarDayDiff(explicitStart, sightseeingStartDate) : 0;
    const postDiff = sightseeingEndDate ? calendarDayDiff(sightseeingEndDate, explicitEnd) : 0;
    const hasPreTravelDay = Boolean(sightseeingStartDate && explicitStart < sightseeingStartDate && !(outboundNightBusOnly && preDiff === 1));
    const hasPostTravelDay = Boolean(sightseeingEndDate && explicitEnd > sightseeingEndDate && !(returnNightBusOnly && postDiff === 1));
    return {
      tripStartDate: hasPreTravelDay ? explicitStart : (sightseeingStartDate ?? explicitStart),
      tripEndDate: hasPostTravelDay ? explicitEnd : (sightseeingEndDate ?? explicitEnd),
      sightseeingStartDate,
      sightseeingEndDate,
      hasPreTravelDay,
      hasPostTravelDay,
    };
  }

  if (input.accessLeg && (input.accessLeg.outbound.length > 0 || input.accessLeg.return.length > 0) && sightseeingStartDate && sightseeingEndDate) {
    const outMins =
      input.accessLeg.outboundMinutes > 0
        ? input.accessLeg.outboundMinutes
        : input.accessLeg.outbound.reduce((sum, s) => sum + s.durationMinutes, 0);
    const retMins =
      input.accessLeg.returnMinutes > 0
        ? input.accessLeg.returnMinutes
        : input.accessLeg.return.reduce((sum, s) => sum + s.durationMinutes, 0);
    const hasPreTravelDay = !outboundNightBusOnly && (outMins >= 300 || input.accessLeg.outbound.length >= 2);
    const hasPostTravelDay = !returnNightBusOnly && (retMins >= 300 || input.accessLeg.return.length >= 2);
    return {
      tripStartDate: explicitStart ?? (hasPreTravelDay ? addCalendarDaysIso(sightseeingStartDate, -1) : sightseeingStartDate),
      tripEndDate: explicitEnd ?? (hasPostTravelDay ? addCalendarDaysIso(sightseeingEndDate, 1) : sightseeingEndDate),
      sightseeingStartDate,
      sightseeingEndDate,
      hasPreTravelDay,
      hasPostTravelDay,
    };
  }

  return {
    tripStartDate: explicitStart ?? sightseeingStartDate,
    tripEndDate: explicitEnd ?? sightseeingEndDate,
    sightseeingStartDate,
    sightseeingEndDate,
    hasPreTravelDay: false,
    hasPostTravelDay: false,
  };
}

export function formatTravelSplitLabel(input: {
  tripStartDate?: string | null;
  tripEndDate?: string | null;
  sightseeingStartDate?: string | null;
  sightseeingEndDate?: string | null;
}): string | null {
  const { tripStartDate, tripEndDate, sightseeingStartDate, sightseeingEndDate } = input;
  if (!tripStartDate || !tripEndDate || !sightseeingStartDate || !sightseeingEndDate) return null;
  const hasPre = tripStartDate < sightseeingStartDate;
  const hasPost = tripEndDate > sightseeingEndDate;
  if (!hasPre && !hasPost) return null;
  const sightseeingRange = formatTripDateRangeShort(sightseeingStartDate, sightseeingEndDate);
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tripStartDate);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tripEndDate);
  if (!s || !e) return null;
  let travelText: string;
  if (hasPre && hasPost) {
    travelText = s[1] === e[1] && s[2] === e[2]
      ? `Di chuyển ${Number(s[3])} và ${Number(e[3])}/${Number(e[2])}`
      : `Di chuyển ${Number(s[3])}/${Number(s[2])} và ${Number(e[3])}/${Number(e[2])}`;
  } else if (hasPre) {
    travelText = `Di chuyển ${Number(s[3])}/${Number(s[2])}`;
  } else {
    travelText = `Di chuyển ${Number(e[3])}/${Number(e[2])}`;
  }
  return `Tham quan ${sightseeingRange} · ${travelText}`;
}

export function buildTripsageChatBody(input: {
  messages: unknown[];
  journey: TripJourney | null;
  tripInfo: TripsageTripInfo | null;
  itinerary: TripsageItinerarySummary | null;
  suggestions?: readonly TimelineSuggestion[];
  accessLeg?: AccessLegPart | null;
  cost?: CostPart | null;
  originCandidatesToken?: string | null;
  conversationId?: string | null;
  formHandoff?: boolean;
}) {
  return {
    messages: compactChatMessagesForRequest(input.messages),
    journey: input.journey,
    tripInfo: input.tripInfo,
    currentItinerary: input.itinerary,
    ...(input.suggestions?.length ? { suggestions: input.suggestions.slice(0, 60) } : {}),
    accessLeg: input.accessLeg ?? null,
    ...(input.cost ? { cost: input.cost } : {}),
    originCandidatesToken: input.originCandidatesToken ?? null,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.formHandoff ? { formHandoff: true } : {}),
  };
}

const OUT_OF_SCOPE_TOURIST_DESTINATIONS_RE =
  // \b is ASCII-only in JS, so accented names (Đà Lạt, Ba Bể, Y Tý) need Unicode-aware boundaries.
  /(?<![\p{L}\p{N}])(?:sa\s*pa|m[oộ]c\s+ch[aâ]u|đ[aà]\s+l[aạ]t|ph[uú]\s+qu[oố]c|ninh\s+b[iì]nh|tr[aà]ng\s+an|h[aạ]\s+long|c[aá]t\s+b[aà]|h[oộ]i\s+an|nha\s+trang|m[uù]\s+cang\s+ch[aả]i|t[aà]\s+x[uù]a|y\s+t[yý]|cao\s+b[aằ]ng|b[aả]n\s+gi[oố]c|ba\s+b[eể]|mai\s+ch[aâ]u|p[uù]\s+lu[oô]ng|fansipan|l[aà]o\s+cai)(?![\p{L}\p{N}])/iu;

/** D7 (B11): true when a quick-reply chip assumes an existing itinerary (e.g. "Bỏ … khỏi lịch", "Giữ Cột cờ…") before any plan exists. */
export function isItineraryActionChipWithoutPlan(reply: string): boolean {
  const trimmed = reply.trim();
  if (!trimmed) return false;
  if (
    /(?:kh[oỏ]i\s+l[iị]ch|trong\s+l[iị]ch|b[oớ]t\s+đi[eể]m|đ[oổ]i\s+đi[eể]m\s+trong\s+l[iị]ch|x[oó]a\s+đi[eể]m|remove\s+from\s+(?:the\s+)?itinerary|keep\s+in\s+(?:the\s+)?itinerary)/iu.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (
    /^gi[uữ]\s+/iu.test(trimmed)
    && !/^gi[uữ]\s+(?:nguy[eê]n|b[aả]n\s+nh[aá]p|xe|tuy[eế]n|ch[aặ]ng|l[iị]ch|\d+\s+ng[aà]y)/iu.test(trimmed)
  ) {
    return true;
  }
  return false;
}

/** D7 (B12): true when a quick-reply chip promotes a destination outside Hà Giang (e.g. "Ưu tiên nhẹ nhàng ở Sa Pa"). */
export function isOutOfScopeDestinationChip(reply: string): boolean {
  const trimmed = reply.trim();
  if (!trimmed || !OUT_OF_SCOPE_TOURIST_DESTINATIONS_RE.test(trimmed)) return false;
  if (/^(?:t[uừ]|xu[aấ]t\s+ph[aá]t\s+t[uừ]|kh[oở]i\s+h[aà]nh\s+t[uừ]|đi\s+(?:t[aà]u|xe|m[aá]y\s+bay)\s+t[uừ])/iu.test(trimmed)) {
    return false;
  }
  return true;
}
