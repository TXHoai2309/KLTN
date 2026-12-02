import { z } from "zod";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { accessLegPartSchema } from "../tripsage-chat/tripsage-access-leg";
import { COST_CATEGORIES, LODGING_TIERS, MEAL_TIERS, type LodgingTier, type MealTier } from "../tripsage-chat/tripsage-cost";

/**
 * Client-safe contract of the shared trip cost estimate (Bước 3, 2026-12-02): `/trips/new` form, planner and saved-trip editor.
 * Deterministic, no AI. Every amount is an estimate with its source; a missing price is `null`, never 0.
 */
export const costPlanDaySchema = z.object({
  day: z.number().int().min(1).max(30),
  /** Road km of the day from the server-checked legs; null when not known yet. */
  distanceKm: z.number().finite().min(0).max(5000).nullable(),
  destinationIds: z.array(z.string().min(1).max(64)).max(20),
}).strict();
export type CostPlanDay = z.infer<typeof costPlanDaySchema>;

export const tripCostRequestSchema = z.object({
  requirement: tripRequirementInputSchema,
  lodgingTier: z.enum(LODGING_TIERS).default("HOMESTAY"),
  mealTier: z.enum(MEAL_TIERS).default("STANDARD"),
  /** Absent on the form: a low–high range before any itinerary exists. */
  plan: z.object({
    days: z.array(costPlanDaySchema).min(1).max(30),
    accessLeg: accessLegPartSchema.nullable().default(null),
  }).strict().optional(),
}).strict();
export type TripCostRequest = z.input<typeof tripCostRequestSchema>;
export type ParsedTripCostRequest = z.output<typeof tripCostRequestSchema>;

export type CostVehicle = "OWN" | "RENT_HA_GIANG" | "RENT_HA_NOI";

export type CostItem = {
  id: string;
  /** Day of the trip; null for a whole-trip item (form range). */
  day: number | null;
  category: (typeof COST_CATEGORIES)[number];
  label: string;
  /** Group total in VND; null = "chưa có dữ liệu" (not counted, listed in `missing`). */
  amountVnd: number | null;
  basis: string;
  source: string;
  /** ISO date/time the price was read, or the date of the reference table. */
  fetchedAt: string | null;
  /** For a missing live price: the reference-table figure, shown as a hint and never added to the total. */
  referenceVnd?: number;
};

export type CostSaving = {
  id: string;
  label: string;
  savesVnd: number;
  tradeOff: string;
  apply: { lodgingTier?: LodgingTier; mealTier?: MealTier };
};

export type TripCostEstimate = {
  mode: "FORM" | "PLAN";
  travelers: number;
  vehicle: CostVehicle;
  lodgingTier: LodgingTier;
  mealTier: MealTier;
  items: CostItem[];
  /** Sum of the priced items only. */
  totalVnd: number;
  /** Form only: cheapest and most comfortable tiers, priced items only. */
  range: { lowVnd: number; highVnd: number } | null;
  missing: string[];
  savings: CostSaving[];
  computedAt: string;
};

export type BudgetVerdict = { status: "WITHIN" | "OVER" | "UNKNOWN"; overByVnd: number | null };

/** A total that still lacks items is never "within budget"; it can already be over. */
export function compareBudget(estimate: Pick<TripCostEstimate, "totalVnd" | "range" | "missing">, budgetVnd: number | null): BudgetVerdict | null {
  if (budgetVnd === null || !Number.isFinite(budgetVnd) || budgetVnd <= 0) return null;
  const low = estimate.range?.lowVnd ?? estimate.totalVnd;
  const high = estimate.range?.highVnd ?? estimate.totalVnd;
  if (low > budgetVnd) return { status: "OVER", overByVnd: low - budgetVnd };
  if (high <= budgetVnd && estimate.missing.length === 0) return { status: "WITHIN", overByVnd: 0 };
  return { status: "UNKNOWN", overByVnd: null };
}
