import { z } from "zod";
import {
  SELECTABLE_INTEREST_OPTIONS,
  SELECTABLE_INTEREST_VALUES,
  type SelectableTripInterest,
} from "../trip-requirement/trip-requirement-contract";

/**
 * Destination "loại hình" taxonomy (2026-12-02): the five trip-form interests, many per destination.
 * `interests` is the source of truth; `category` is the derived display label kept for existing readers.
 */
export const DESTINATION_INTEREST_VALUES = SELECTABLE_INTEREST_VALUES;
export type DestinationInterest = SelectableTripInterest;
export const DESTINATION_INTEREST_OPTIONS = SELECTABLE_INTEREST_OPTIONS;

const labelOf = (value: DestinationInterest) =>
  DESTINATION_INTEREST_OPTIONS.find((option) => option.value === value)!.label;

export const destinationInterestsSchema = z
  .array(z.enum(DESTINATION_INTEREST_VALUES), { error: "Loại hình không hợp lệ." })
  .min(1, "Chọn ít nhất một loại hình.")
  .max(DESTINATION_INTEREST_VALUES.length)
  .transform(canonicalDestinationInterests);

export function canonicalDestinationInterests(values: readonly DestinationInterest[]): DestinationInterest[] {
  const chosen = new Set(values);
  return DESTINATION_INTEREST_VALUES.filter((value) => chosen.has(value));
}

/** Lowercase like the old taxonomy column, e.g. "thiên nhiên, khám phá". */
export function categoryFromInterests(values: readonly DestinationInterest[]): string {
  return canonicalDestinationInterests(values)
    .map((value) => labelOf(value).toLocaleLowerCase("vi-VN"))
    .join(", ");
}

/** Explore filter options, in canonical order, limited to interests some destination has. */
export function destinationInterestFilterLabels(present: Iterable<DestinationInterest>): string[] {
  return canonicalDestinationInterests([...present]).map(labelOf);
}

/** Explore `category` URL value (a label, already lowercased by the query parser) → interest. */
export function destinationInterestFromFilter(value: string): DestinationInterest | null {
  const needle = value.normalize("NFC").trim().toLocaleLowerCase("vi-VN");
  return (
    DESTINATION_INTEREST_OPTIONS.find(
      (option) => option.label.toLocaleLowerCase("vi-VN") === needle || option.value.toLowerCase() === needle,
    )?.value ?? null
  );
}
