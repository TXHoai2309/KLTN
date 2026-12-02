import { z } from "zod";
import { isValidCalendarDate } from "../trip-requirement/trip-requirement-contract";

export const BUDGET_CATEGORIES = ["transport", "lodging", "food", "activities", "other"] as const;
export const BUDGET_CURRENCIES = ["VND", "USD"] as const;
export const LODGING_KINDS = ["HOTEL", "HOMESTAY", "GUESTHOUSE", "ANY"] as const;
export type LodgingKind = (typeof LODGING_KINDS)[number];

const estimatedAmount = z.number().min(0).max(5e12);
const date = z.string().length(10).refine(isValidCalendarDate);
const airportTime = z.string().max(29)
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/u)
  .refine(value => isValidCalendarDate(value.slice(0, 10)));
const airport = z.string().length(3).regex(/^[A-Z]{3}$/u);
const shortName = z.string().min(1).max(80);
const price = z.strictObject({
  total: z.string().max(32).regex(/^\d+(?:\.\d+)?$/u),
  currency: z.string().length(3).regex(/^[A-Z]{3}$/u),
});

export const budgetPartSchema = z.strictObject({
  currency: z.enum(BUDGET_CURRENCIES),
  total: estimatedAmount,
  perPersonPerDay: estimatedAmount,
  withinCap: z.boolean().nullable(),
  overBy: estimatedAmount.nullable(),
  allocations: z.array(z.strictObject({
    category: z.enum(BUDGET_CATEGORIES),
    amount: estimatedAmount,
    sharePercent: z.number().int().min(0).max(100),
    note: z.string().max(120).optional(),
  })).min(1).max(BUDGET_CATEGORIES.length),
}).refine(
  ({ withinCap, overBy }) => withinCap === null ? overBy === null : withinCap ? overBy === 0 : overBy !== null && overBy > 0,
);

const crawledAirlineFarePartSchema = z.strictObject({
  airline: shortName,
  oneWayVnd: z.number().int().min(100_000).max(50_000_000).nullable(),
  roundTripVnd: z.number().int().min(200_000).max(100_000_000).nullable(),
});

const crawledDailyFloorPartSchema = z.strictObject({
  dayOfMonth: z.number().int().min(1).max(31),
  date: date.optional(),
  baseFareVnd: z.number().int().min(50_000).max(20_000_000),
  airline: z.string().min(1).max(80).nullable().optional(),
});

const crawledSelectedDateFloorPartSchema = z.strictObject({
  date,
  baseFareVnd: z.number().int().min(50_000).max(20_000_000),
  airline: z.string().min(1).max(80).nullable().optional(),
  flightNumber: z.string().min(2).max(24).nullable().optional(),
  monthMinVnd: z.number().int().min(50_000).max(20_000_000).nullable().optional(),
  monthMaxVnd: z.number().int().min(50_000).max(20_000_000).nullable().optional(),
  source: z.enum(["PRE_CRAWLED", "ON_DEMAND_CACHED", "ON_DEMAND_LIVE"]).optional(),
  taxesIncluded: z.literal(false),
});

const crawledFlightFareTableSchema = z.strictObject({
  originAirport: airport,
  destinationAirport: airport,
  originCity: shortName,
  durationMinutes: z.number().int().min(20).max(1_000).nullable().optional(),
  durationText: z.string().min(1).max(80).nullable().optional(),
  dailyFrequency: z.string().min(1).max(120).nullable().optional(),
  earliestDepartWindow: z.string().min(1).max(32).nullable().optional(),
  latestDepartWindow: z.string().min(1).max(32).nullable().optional(),
  airlines: z.array(crawledAirlineFarePartSchema).min(1).max(12),
  dailyFloorsExclTax: z.array(crawledDailyFloorPartSchema).max(31).optional(),
  selectedDepartDateFloor: crawledSelectedDateFloorPartSchema.nullable().optional(),
  selectedReturnDateFloor: crawledSelectedDateFloorPartSchema.nullable().optional(),
  preCrawledMonths: z.array(z.string().regex(/^\d{4}-\d{2}$/u)).max(12).optional(),
  lowestAllInTotalVnd: z.number().int().min(100_000).max(500_000_000).nullable(),
  crawledAt: z.string().min(1).max(32),
  isStale: z.boolean(),
});

export const flightsPartSchema = z.strictObject({
  offers: z.array(z.strictObject({
    price,
    totalDurationMinutes: z.number().int().min(1).max(10_000).optional(),
    itineraries: z.array(z.strictObject({
      connections: z.number().int().min(0).max(7),
      segments: z.array(z.strictObject({
        from: airport,
        to: airport,
        departAt: airportTime,
        arriveAt: airportTime,
        airline: shortName,
        flight: z.string().min(2).max(12).regex(/^[A-Z0-9]{2,3}\d{1,5}[A-Z]?$/u),
      })).min(1).max(8),
    }).refine(({ connections, segments }) => connections === segments.length - 1)).min(1).max(2),
  })).max(5),
  fareTable: crawledFlightFareTableSchema.optional(),
  sourceMode: z.enum(["CRAWLED", "SERPAPI"]).optional(),
  roundTrip: z.boolean().optional(),
  originAirport: airport.optional(),
  departureDate: date.optional(),
  returnDate: date.nullable().optional(),
  adults: z.number().int().min(1).max(20).optional(),
  lookupDate: date.optional(),
  typicalPriceRange: z.strictObject({
    min: z.string().max(32).regex(/^\d+(?:\.\d+)?$/u),
    max: z.string().max(32).regex(/^\d+(?:\.\d+)?$/u),
    currency: z.string().length(3).regex(/^[A-Z]{3}$/u),
  }).nullable().optional(),
}).refine(({ offers, fareTable }) => offers.length > 0 || (fareTable?.airlines.length ?? 0) > 0);

const hotelPrice = z.strictObject({
  total: z.string().max(32).regex(/^\d+(?:\.\d+)?$/u),
  perNight: z.string().max(32).regex(/^\d+(?:\.\d+)?$/u).nullable().optional(),
  currency: z.string().length(3).regex(/^[A-Z]{3}$/u),
});

export const hotelsPartSchema = z.strictObject({
  near: z.string().min(1).max(200),
  nights: z.number().int().min(1).max(14),
  destinationId: z.string().min(1).max(128).optional(),
  kind: z.enum(LODGING_KINDS).optional(),
  adults: z.number().int().min(1).max(20).optional(),
  crawledAt: z.string().min(1).max(32).optional(),
  isStale: z.boolean().optional(),
  radiusExpandedToKm: z.number().int().min(10).max(50).nullable().optional(),
  sourceMode: z.enum(["CRAWLED", "SERPAPI"]).optional(),
  hotels: z.array(z.strictObject({
    name: shortName,
    distanceKm: z.number().min(0).max(20_050).nullable(),
    room: z.string().min(1).max(60).nullable().optional(),
    rating: z.number().min(0).max(5).nullable().optional(),
    reviews: z.number().int().min(0).max(10_000_000).nullable().optional(),
    price: hotelPrice.nullable(),
    checkInDate: date,
    checkOutDate: date,
    phone: z.string().min(1).max(40).nullable().optional(),
    address: z.string().min(1).max(200).nullable().optional(),
    checkInOut: z.string().min(1).max(80).nullable().optional(),
    latitude: z.number().finite().min(-90).max(90).nullable().optional(),
    longitude: z.number().finite().min(-180).max(180).nullable().optional(),
    googleMapsUrl: z.string().url().max(1000).nullable().optional(),
    coordinatesExact: z.boolean().optional(),
  }).refine(hotel => hotel.checkOutDate > hotel.checkInDate)).min(1).max(8),
}).refine(({ hotels }) => {
  const priced = hotels.filter(h => h.price !== null).length;
  const unpriced = hotels.length - priced;
  return priced <= 5 && unpriced <= 3;
});

export type BudgetPart = z.infer<typeof budgetPartSchema>;
export type FlightsPart = z.infer<typeof flightsPartSchema>;
export type HotelsPart = z.infer<typeof hotelsPartSchema>;

const resultPartSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("data-budget"), id: z.literal("budget"), data: budgetPartSchema }),
  z.strictObject({ type: z.literal("data-flights"), id: z.string().regex(/^flights-[1-9]\d{0,3}$/u), data: flightsPartSchema }),
  z.strictObject({ type: z.literal("data-hotels"), id: z.string().regex(/^hotels-[1-9]\d{0,3}$/u), data: hotelsPartSchema }),
]);

export function readTripsageResultPart(part: unknown) {
  const parsed = resultPartSchema.safeParse(part);
  return parsed.success ? parsed.data : null;
}

/** Slim D19 / BR-4: real-time transient progress emitted by planning tools; never stored in persisted messages. */
export const PLAN_PROGRESS_STEPS = ["SELECT", "VALIDATE", "LODGING", "COSTS"] as const;
export type PlanProgressStep = (typeof PLAN_PROGRESS_STEPS)[number];

export const PLAN_PROGRESS_STATES = ["running", "done", "error"] as const;
export type PlanProgressState = (typeof PLAN_PROGRESS_STATES)[number];

export const PLAN_PROGRESS_LABELS: Record<PlanProgressStep, string> = {
  SELECT: "Chọn điểm đến",
  VALIDATE: "Kiểm tra lịch",
  LODGING: "Tìm chỗ nghỉ",
  COSTS: "Tính chi phí",
};

export const planProgressPartSchema = z.strictObject({
  step: z.enum(PLAN_PROGRESS_STEPS),
  state: z.enum(PLAN_PROGRESS_STATES),
  detail: z.string().trim().min(1).max(120).optional(),
});
export type PlanProgressPart = z.infer<typeof planProgressPartSchema>;

export type PlanProgressRowState = "pending" | PlanProgressState;

export type PlanProgressRow = {
  state: PlanProgressRowState;
  detail?: string;
};

export type PlanProgressSnapshot = {
  steps: Record<PlanProgressStep, PlanProgressRow>;
  transitionCount: number;
};

export function createEmptyPlanProgress(): PlanProgressSnapshot {
  return {
    steps: {
      SELECT: { state: "pending" },
      VALIDATE: { state: "pending" },
      LODGING: { state: "pending" },
      COSTS: { state: "pending" },
    },
    transitionCount: 0,
  };
}

/** Applies a real server-emitted `data-plan-progress` event without inventing steps or fake percentages (BR-4). */
export function applyPlanProgress(
  current: PlanProgressSnapshot | null,
  part: PlanProgressPart,
): PlanProgressSnapshot {
  const base = current ?? createEmptyPlanProgress();
  const prev = base.steps[part.step];
  const nextRow: PlanProgressRow = part.detail ? { state: part.state, detail: part.detail } : { state: part.state };
  const changed = prev.state !== nextRow.state || prev.detail !== nextRow.detail;
  if (current && !changed) return current;
  return {
    steps: {
      ...base.steps,
      [part.step]: nextRow,
    },
    transitionCount: changed ? base.transitionCount + 1 : base.transitionCount,
  };
}

export function hasPlanProgressErrors(snapshot: PlanProgressSnapshot | null): boolean {
  if (!snapshot) return false;
  return PLAN_PROGRESS_STEPS.some(step => snapshot.steps[step].state === "error");
}

/**
 * Point 7: inline save-action display part attached when the traveler asks to save the itinerary.
 * Never saves automatically — renders the exact same confirmed "Lưu chuyến" button as the plan panel.
 */
export const saveActionPartSchema = z.strictObject({
  eligible: z.boolean(),
  reason: z.string().trim().min(1).max(200).optional(),
});
export type SaveActionPart = z.infer<typeof saveActionPartSchema>;
