import { describe, expect, it } from "vitest";

import { validateItinerary } from "@/modules/trip-validation/trip-validation";
import type { UncheckedItem } from "@/modules/trip-save/unchecked-checks";
import { manualSaveReadiness } from "./trip-confirmation-section";

const reference = new Date("2026-10-15T00:00:00.000Z");
const visit = { visitId: "day-1-visit-1", dayIndex: 1, order: 1, localDate: "2026-10-20", startMinute: 480, plannedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: [{ dayOfWeek: "TUESDAY" as const, status: "OPEN" as const, intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }] }] };
const satisfied = validateItinerary([visit], [], reference);
const insufficient = validateItinerary([{ ...visit, minimumDurationMinutes: null }], [], reference);
const violation = validateItinerary([{ ...visit, minimumDurationMinutes: 90 }], [], reference);
const unchecked: UncheckedItem[] = [{ check: "OPENING_HOURS", reasonCode: "EXTERNAL_PLACE_UNVERIFIED", placeId: "ext:google:abc" }];

describe("manualSaveReadiness", () => {
  it("allows saving only when every group is satisfied and nothing is unchecked", () => {
    expect(manualSaveReadiness({ validation: satisfied, unchecked: [], acknowledged: false })).toBe(true);
  });
  it("never treats missing data as a pass", () => {
    expect(manualSaveReadiness({ validation: insufficient, unchecked: [], acknowledged: true })).toBe(false);
  });
  it("needs an explicit tick for places outside the catalogue", () => {
    expect(manualSaveReadiness({ validation: insufficient, unchecked, acknowledged: false })).toBe(false);
    expect(manualSaveReadiness({ validation: insufficient, unchecked, acknowledged: true })).toBe(true);
  });
  it("blocks a violation even after the tick", () => {
    expect(manualSaveReadiness({ validation: violation, unchecked, acknowledged: true })).toBe(false);
  });
});
