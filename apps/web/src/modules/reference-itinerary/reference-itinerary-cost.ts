import { computeTieredTripCost, MAX_COST_TRAVELERS, type CostPart } from "../tripsage-chat/tripsage-cost";
import { formatAccessLegCostBasis } from "../tripsage-chat/tripsage-access-leg";
import { scaleReferenceAccessLeg, type ReferenceCostBasis } from "./reference-itinerary-extras";

/**
 * Spec S5 + ADR-64 T5: a suggested trip's estimate uses the AI trip's cost function with fixed tiers (no tier picker):
 * everyday meals, a private homestay room for two, the group's own Hà Giang vehicle (no hire), and round-trip coach
 * tickets when `wayToHaGiang === "COACH"`. Client-safe; the save (REF-06) runs the same code.
 */
export const REFERENCE_COST_DEFAULTS = { lodgingTier: "STANDARD", mealTier: "STANDARD", rentalTier: "OWN_VEHICLE" } as const;
export const REFERENCE_COST_DEFAULTS_TEXT = "Mức mặc định: ăn uống phổ thông, ngủ homestay phòng riêng (2 người một phòng), đi xe của đoàn (không tính thuê xe).";
export const DEFAULT_REFERENCE_TRAVELERS = 2;

/** 1–99; anything else (empty, 0, 100, decimals) is not a group size. */
export function parseReferenceTravelers(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\s*\d{1,3}\s*$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(number) && number >= 1 && number <= MAX_COST_TRAVELERS ? number : null;
}

export type ReferenceFuelPrice = { vndPerLiter: number; source: string } | null;

/** The live Petrolimex reading as the estimate's fuel price and its source line (same wording as the AI trip). */
export function toReferenceFuelPrice(price: { vndPerLiter: number; fuelName: string; source: string; asOf: string | null } | null): ReferenceFuelPrice {
  return price ? { vndPerLiter: price.vndPerLiter, source: `${price.fuelName}, ${price.source}${price.asOf ? `, ${price.asOf.split("-").reverse().join("/")}` : ""}` } : null;
}

const formatVndCompact = (amount: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(amount))} đ`;

export function estimateReferenceCost(basis: ReferenceCostBasis, travelers: number, fuel: ReferenceFuelPrice = null): CostPart {
  const accessLeg = basis.coachAccess ? scaleReferenceAccessLeg(basis.coachAccess, travelers) : null;
  let accessLegBasis: string | null = null;
  let accessLegLabel = "Vé xe khách (đi và về)";
  if (accessLeg) {
    const hasFlight = [...accessLeg.outbound, ...accessLeg.return].some(s => s.mode === "FLIGHT");
    const hasTrain = [...accessLeg.outbound, ...accessLeg.return].some(s => s.mode === "TRAIN");
    if (hasFlight) {
      accessLegLabel = "Chặng tiếp cận (máy bay & xe khách)";
      accessLegBasis = formatAccessLegCostBasis(accessLeg);
    } else if (hasTrain) {
      accessLegLabel = "Chặng tiếp cận (tàu hỏa & xe khách)";
      accessLegBasis = formatAccessLegCostBasis(accessLeg);
    } else {
      const missing = (accessLeg.missingPriceSegments?.length ?? 0) > 0;
      const outPrice = accessLeg.outbound[0]?.priceVndPerPerson ?? 0;
      const retPrice = accessLeg.return[0]?.priceVndPerPerson ?? 0;
      accessLegBasis = missing || (outPrice === 0 && retPrice === 0)
        ? "chưa tính"
        : `${travelers} người × 2 lượt × ${formatVndCompact(outPrice || retPrice)}`;
    }
  }

  return computeTieredTripCost({
    transport: basis.transport,
    travelers,
    startDate: basis.startDate,
    durationDays: basis.durationDays,
    tripStartDate: basis.tripStartDate,
    tripEndDate: basis.tripEndDate,
    distanceKm: basis.distanceKm,
    usesLocalRental: false,
    lodgingTier: REFERENCE_COST_DEFAULTS.lodgingTier,
    mealTier: REFERENCE_COST_DEFAULTS.mealTier,
    rentalTier: REFERENCE_COST_DEFAULTS.rentalTier,
    stopTickets: basis.stopTickets,
    ...(accessLeg ? { accessLeg, accessLegLabel, accessLegBasis } : {}),
    ...(fuel ? { fuelVndPerLiter: fuel.vndPerLiter, fuelSource: fuel.source } : {}),
  });
}
