import { computeSunTimes } from "../trip-weather/sun-times";
import { planningAdvisories, type PlanningAdvisory } from "../trip-weather/trip-weather-service";
import { buildPreSunriseDepartureWarnings, type PreSunriseDepartureWarning } from "../trip-edit/saved-trip-advisory";
import { parseTicketPriceVnd, type CostPart } from "../tripsage-chat/tripsage-cost";
import { MAX_PINNED_ITEMS, type PinnedItem } from "../trip-save/trip-pin-contract";
import { buildAccessLeg, type AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import type { NearbySuggestionSaveItem } from "../trip-save/trip-save-contract";
import type { ReferenceSuggestionItem } from "./reference-itinerary-suggestions";
import type { ReferenceItineraryDto } from "./reference-itinerary-contract";
import type { ReferencePlan } from "./reference-itinerary-plan";

/** A sunrise/sunset note for an outdoor stop scheduled in the dark (spec S7). Never part of the checks. */
export type ReferenceSunNote = { kind: "BEFORE_SUNRISE" | "AFTER_SUNSET"; day: number; destinationId: string; atMinute: number; sunMinute: number };
export type ReferenceAdvisories = {
  /** Q9/Q11: out-of-season and mountain pass after dark, from the same function as a saved trip. */
  planning: PlanningAdvisory[];
  /** Sunrise and sunset at each sightseeing day's first stop (local, no provider). */
  sunTimes: { day: number; sunriseMinute: number | null; sunsetMinute: number | null }[];
  sun: ReferenceSunNote[];
  /** ADR-64 T3 / S11: departure before dawn warning when own-vehicle or hub leg leaves before sunrise. */
  preSunriseDepartures?: PreSunriseDepartureWarning[];
};

type Facts = ReferenceItineraryDto["days"][number]["stops"][number]["facts"];
const factsById = (dto: ReferenceItineraryDto) => new Map<string, Facts>(dto.days.flatMap(day => day.stops.map(stop => [stop.destinationId, stop.facts] as const)));

/** Spec S7 + ADR-64: season, mountain-pass, sun and pre-sunrise notes for scheduled dates. Notes only; never block a plan. */
export function referenceAdvisories(dto: ReferenceItineraryDto, plan: Pick<ReferencePlan, "days"> & Partial<Pick<ReferencePlan, "requirement">>): ReferenceAdvisories {
  const facts = factsById(dto);
  const rows = new Map([...facts].map(([id, item]) => [id, { id, ...item }] as const));
  const planning = planningAdvisories(plan.days.map(day => ({
    day: day.day, date: day.date,
    stops: day.stops.map(stop => ({ destinationId: stop.destination.id, arrivalMinute: stop.arrivalMinute, departureMinute: stop.departureMinute })),
  })), rows);
  const sunTimes: ReferenceAdvisories["sunTimes"] = [];
  const sun: ReferenceSunNote[] = [];
  for (const day of plan.days) {
    if (!day.date || day.stops.length === 0) continue;
    const first = facts.get(day.stops[0]!.destination.id);
    if (!first) continue;
    const times = computeSunTimes(first.latitude, first.longitude, day.date);
    sunTimes.push({ day: day.day, sunriseMinute: times.sunriseMinute, sunsetMinute: times.sunsetMinute });
    for (const stop of day.stops) {
      const place = facts.get(stop.destination.id);
      if (!place?.isOutdoor) continue;
      const local = computeSunTimes(place.latitude, place.longitude, day.date);
      if (local.sunriseMinute !== null && stop.arrivalMinute !== null && stop.arrivalMinute < local.sunriseMinute)
        sun.push({ kind: "BEFORE_SUNRISE", day: day.day, destinationId: stop.destination.id, atMinute: stop.arrivalMinute, sunMinute: local.sunriseMinute });
      if (local.sunsetMinute !== null && stop.departureMinute !== null && stop.departureMinute > local.sunsetMinute)
        sun.push({ kind: "AFTER_SUNSET", day: day.day, destinationId: stop.destination.id, atMinute: stop.departureMinute, sunMinute: local.sunsetMinute });
    }
  }
  const preSunriseDepartures = plan.requirement?.startDate && plan.requirement.journey
    ? buildPreSunriseDepartureWarnings({
        candidate: {
          startDate: plan.requirement.startDate,
          durationDays: plan.requirement.durationDays,
          transport: plan.requirement.transport,
          journey: plan.requirement.journey,
          days: plan.days.map(day => ({
            dayIndex: day.day,
            visits: day.stops.map((stop, idx) => ({
              visitId: `ref-v-${day.day}-${idx + 1}`,
              destinationId: stop.destination.id,
              startMinute: stop.arrivalMinute ?? 480,
              plannedDurationMinutes: stop.visitDurationMinutes,
              order: idx + 1,
            })),
          })),
        },
        catalogById: new Map([...facts].map(([id, f]) => [id, { id, name: id, latitude: f.latitude, longitude: f.longitude, area: "", isOutdoor: f.isOutdoor, suggestedDurationMinutes: null }])),
      })
    : [];
  return {
    planning,
    sunTimes,
    sun,
    ...(preSunriseDepartures.length > 0 ? { preSunriseDepartures } : {}),
  };
}

/** Spec S5 + ADR-64 T5: inputs of the shared cost function that depend on the schedule, not on the group size. */
export type ReferenceCostBasis = {
  transport: "MOTORCYCLE" | "CAR";
  /** First sightseeing day; travel days before it are counted through `tripStartDate`. */
  startDate: string | null;
  durationDays: number;
  tripStartDate: string | null;
  tripEndDate: string | null;
  /** Routed distance inside Hà Giang (for coach) or whole origin-loop-origin trip (for own vehicle); null when unknown. */
  distanceKm: number | null;
  stopTickets: { name: string; perPersonVnd: number }[];
  /** ADR-64: when traveling by coach, carry the estimated coach corridor so group cost counts round-trip tickets or marks missing. */
  coachAccess?: AccessLegPart | null;
};

export function referenceCostBasis(
  dto: ReferenceItineraryDto,
  plan: Pick<ReferencePlan, "days" | "journeyPlan" | "requirement" | "coach">,
): ReferenceCostBasis {
  const meters = plan.journeyPlan?.totals.distanceMeters
    ?? (plan.days.length && plan.days.every(day => typeof day.distanceMeters === "number") ? plan.days.reduce((sum, day) => sum + day.distanceMeters!, 0) : null);
  const sightseeing = plan.days.filter(day => day.journeyDayKind !== "OUTBOUND_ONLY" && day.journeyDayKind !== "RETURN_ONLY");
  const seen = new Set<string>();
  const stopTickets = dto.days.flatMap(day => day.stops).flatMap(stop => {
    if (seen.has(stop.destinationId)) return [];
    seen.add(stop.destinationId);
    const perPersonVnd = parseTicketPriceVnd(stop.facts.ticketPrice);
    return perPersonVnd && perPersonVnd > 0 ? [{ name: stop.name, perPersonVnd }] : [];
  });
  const coach = plan.coach ?? null;
  // Night on the outbound sleeper bus before Day 1 is NOT a lodging night or extra meal day; only next-morning return extends tripEndDate.
  const tripStartDate = coach ? (sightseeing[0]?.date ?? plan.requirement.startDate ?? null) : (plan.days[0]?.date ?? null);
  const tripEndDate = coach
    ? (coach.return.nextMorning && coach.return.departDate ? coach.return.departDate : (sightseeing.at(-1)?.date ?? plan.days.at(-1)?.date ?? null))
    : (plan.days.at(-1)?.date ?? null);
  return {
    transport: plan.requirement.transport,
    startDate: sightseeing[0]?.date ?? plan.requirement.startDate ?? null,
    durationDays: dto.durationDays,
    tripStartDate,
    tripEndDate,
    distanceKm: meters === null ? null : Math.round(meters / 100) / 10,
    stopTickets,
    ...(coach ? { coachAccess: coach.accessLeg } : {}),
  };
}

/** Scales access leg total cleanly to any requested group size while preserving looked-up flight prices & metadata. */
export function scaleReferenceAccessLeg(leg: AccessLegPart, travelers: number): AccessLegPart {
  if (leg.travelers === travelers) return leg;
  return buildAccessLeg(
    {
      hubId: "HA_GIANG_CITY",
      outbound: leg.outbound.map(({ priceSource: _ps, priceLookupDate: _pd, ...seg }) => seg),
      return: leg.return.map(({ priceSource: _ps, priceLookupDate: _pd, ...seg }) => seg),
    },
    leg.homeCity,
    travelers,
    null,
    leg,
    { lateReturnAdvisory: leg.lateReturnAdvisory ?? null },
  );
}

/**
 * REF-06 (S8) + ADR-64: what a saved suggested trip carries, in the AI trip's own shapes. The cost becomes the `COST` pin
 * (ADR-47/58), optional coach leg becomes an owner-only `ACCESS` pin (ADR-42/47), lunch places become `MEAL` pins on `dN-lunch`,
 * places worth a stop and evening places become nearby suggestions. Lodging is never chosen.
 */
export function referenceSaveExtras(input: {
  cost: CostPart;
  suggestions: readonly ReferenceSuggestionItem[];
  dayOffset: number;
  tripDays: number;
  accessLeg?: AccessLegPart | null;
}): { pinnedItems: PinnedItem[]; nearbySuggestions: NearbySuggestionSaveItem[] } {
  const inTrip = (item: ReferenceSuggestionItem) => item.day + input.dayOffset >= 1 && item.day + input.dayOffset <= input.tripDays;
  const fixedPins: PinnedItem[] = [
    { kind: "COST", cost: input.cost },
    ...(input.accessLeg ? [{ kind: "ACCESS" as const, leg: input.accessLeg }] : []),
  ];
  const meals: PinnedItem[] = input.suggestions.filter(item => item.kind === "MEAL" && item.slot === "lunch" && inTrip(item))
    .slice(0, Math.max(0, MAX_PINNED_ITEMS - fixedPins.length))
    .map(item => ({ kind: "MEAL", placeId: item.placeId, name: item.name, slotId: `d${item.day + input.dayOffset}-lunch`, distanceKm: item.distanceKm }));
  const nearbySuggestions = input.suggestions.flatMap((item): NearbySuggestionSaveItem[] =>
    item.kind === "MEAL" || !inTrip(item) ? [] : [{ slotId: `d${item.day + input.dayOffset}-${item.slot}`, kind: item.kind, placeId: item.placeId, name: item.name, distanceKm: item.distanceKm }]).slice(0, 120);
  return { pinnedItems: [...fixedPins, ...meals], nearbySuggestions };
}
