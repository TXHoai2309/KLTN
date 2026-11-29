/**
 * Seasonal sunset table for Hà Giang (≈22.8°N, 105°E, UTC+7), used when no live weather sunset is available.
 * Source: NOAA solar calculator values rounded to 5 minutes at mid-month; an estimate, labelled as such wherever shown.
 */
export const SEASONAL_SUNSET_SOURCE = "bảng theo mùa (ước tính, vĩ độ Hà Giang)" as const;

/** Sunset minute of the day, index 0 = January. */
const SUNSET_BY_MONTH = [1055, 1075, 1088, 1098, 1110, 1122, 1123, 1110, 1083, 1058, 1038, 1036] as const;

/** Sunset for a YYYY-MM-DD date from the seasonal table, or null for a malformed date (never guessed). */
export function seasonalSunsetMinute(dateIso: string | null | undefined): number | null {
  const match = /^\d{4}-(\d{2})-\d{2}$/.exec(dateIso ?? "");
  if (!match) return null;
  const month = Number(match[1]);
  return month >= 1 && month <= 12 ? SUNSET_BY_MONTH[month - 1]! : null;
}

/** Seasonal sunrise for Hà Giang (same source and rounding as the sunset table), index 0 = January. */
const SUNRISE_BY_MONTH = [410, 400, 380, 355, 335, 325, 330, 345, 355, 365, 380, 400] as const;
export function seasonalSunriseMinute(dateIso: string | null | undefined): number | null {
  const match = /^\d{4}-(\d{2})-\d{2}$/.exec(dateIso ?? "");
  if (!match) return null;
  const month = Number(match[1]);
  return month >= 1 && month <= 12 ? SUNRISE_BY_MONTH[month - 1]! : null;
}
