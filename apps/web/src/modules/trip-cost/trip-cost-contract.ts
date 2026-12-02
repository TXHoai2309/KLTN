import { z } from "zod";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { accessLegPartSchema } from "../tripsage-chat/tripsage-access-leg";
import { COST_CATEGORIES, LODGING_TIERS, MEAL_TIERS, type LodgingTier, type MealTier } from "../tripsage-chat/tripsage-cost";

/**
 * Client-safe contract of the shared trip cost estimate (Bước 3, 2026-12-02): planner and saved-trip editor; the form only
 * asks for the budget.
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
  lodgingTier: z.enum(LODGING_TIERS).default("STANDARD"),
  mealTier: z.enum(MEAL_TIERS).default("STANDARD"),
  plan: z.object({
    days: z.array(costPlanDaySchema).min(1).max(30),
    accessLeg: accessLegPartSchema.nullable().default(null),
    /** Homestays the traveler chose in the planner; a priced one replaces the area's typical price for that night. */
    chosenLodgings: z.array(z.object({ nightIndex: z.number().int().min(1).max(29), placeId: z.string().min(1).max(200) }).strict()).max(29).default([]),
  }).strict(),
}).strict();
export type TripCostRequest = z.input<typeof tripCostRequestSchema>;
export type ParsedTripCostRequest = z.output<typeof tripCostRequestSchema>;

export type CostVehicle = "OWN" | "RENT_HA_GIANG" | "RENT_HA_NOI";

export type CostItem = {
  id: string;
  /** Day of the trip. */
  day: number | null;
  category: (typeof COST_CATEGORIES)[number];
  label: string;
  /** Group total in VND; null = "chưa có dữ liệu" (not counted, listed in `missing`). */
  amountVnd: number | null;
  basis: string;
  source: string;
  /** ISO date/time the price was read, or the date of the reference table. */
  fetchedAt: string | null;
};

export type CostSaving = {
  id: string;
  label: string;
  savesVnd: number;
  tradeOff: string;
  apply: { lodgingTier?: LodgingTier; mealTier?: MealTier };
};

export type TripCostEstimate = {
  travelers: number;
  vehicle: CostVehicle;
  lodgingTier: LodgingTier;
  mealTier: MealTier;
  items: CostItem[];
  /** Sum of the priced items only. */
  totalVnd: number;
  missing: string[];
  savings: CostSaving[];
  computedAt: string;
};

export type BudgetVerdict = { status: "WITHIN" | "OVER" | "UNKNOWN"; overByVnd: number | null };

/** A total that still lacks items is never "within budget"; it can already be over. */
export function compareBudget(estimate: Pick<TripCostEstimate, "totalVnd" | "missing">, budgetVnd: number | null): BudgetVerdict | null {
  if (budgetVnd === null || !Number.isFinite(budgetVnd) || budgetVnd <= 0) return null;
  if (estimate.totalVnd > budgetVnd) return { status: "OVER", overByVnd: estimate.totalVnd - budgetVnd };
  if (estimate.missing.length === 0) return { status: "WITHIN", overByVnd: 0 };
  return { status: "UNKNOWN", overByVnd: null };
}

export const MIN_BUDGET_VND = 100_000;
export const MAX_BUDGET_VND = 1_000_000_000;

/**
 * The form's "Ngân sách dự kiến" (whole group, VND). Empty is "no budget". Dots, commas, spaces and "đ" are separators;
 * "tr"/"triệu" means millions (e.g. "5tr", "5,5 triệu"). Anything else is rejected with a message, never guessed.
 */
export function parseBudgetVnd(raw: string): { ok: true; value: number | null } | { ok: false; message: string } {
  const text = raw.normalize("NFC").trim().toLowerCase();
  if (!text) return { ok: true, value: null };
  const millions = text.match(/^(\d+(?:[.,]\d+)?)\s*(?:tr|triệu)$/u);
  const value = millions ? Math.round(Number(millions[1]!.replace(",", ".")) * 1_000_000)
    : /^[\d.,\s]+(?:đ|d|vnd|vnđ)?$/u.test(text) ? Number(text.replace(/[^\d]/gu, "")) : Number.NaN;
  if (!Number.isInteger(value)) return { ok: false, message: "Ngân sách phải là số tiền (VND), ví dụ 5.000.000 hoặc 5tr." };
  if (value < MIN_BUDGET_VND) return { ok: false, message: "Ngân sách tối thiểu 100.000đ cho cả nhóm." };
  if (value > MAX_BUDGET_VND) return { ok: false, message: "Ngân sách tối đa 1.000.000.000đ." };
  return { ok: true, value };
}
