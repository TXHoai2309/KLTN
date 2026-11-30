import { describe, expect, it } from "vitest";
import { destinationInputSchema, unknownSchedule } from "./destination-contract";
import { destinationV3PatchSchema } from "./destination-v3-contract";
import { formatBestMonths } from "./public-destination-contract";

// Reference itineraries spec Q9/Q11 (ticket 03): best months and the mountain-pass flag.
const base = { name: "Đèo Mã Pì Lèng", description: "Đèo", area: "Đồng Văn", category: "thiên nhiên", latitude: 23.24, longitude: 105.41, suggestedDurationMinutes: 30, minimumDurationMinutes: 15, openingDays: unknownSchedule() };

describe("destination best months and mountain pass", () => {
  it("defaults to no months and not a pass", () => {
    expect(destinationInputSchema.parse(base)).toMatchObject({ bestMonths: [], isMountainPass: false });
  });
  it("sorts months and rejects out-of-range or repeated months", () => {
    expect(destinationInputSchema.parse({ ...base, bestMonths: [12, 10, 11] }).bestMonths).toEqual([10, 11, 12]);
    expect(destinationInputSchema.safeParse({ ...base, bestMonths: [0] }).success).toBe(false);
    expect(destinationInputSchema.safeParse({ ...base, bestMonths: [13] }).success).toBe(false);
    expect(destinationInputSchema.safeParse({ ...base, bestMonths: [10, 10] }).success).toBe(false);
    expect(destinationV3PatchSchema.safeParse({ formVersion: "V3", bestMonths: [1.5] }).success).toBe(false);
    expect(destinationV3PatchSchema.parse({ formVersion: "V3", bestMonths: [3, 1], isMountainPass: true })).toMatchObject({ bestMonths: [1, 3], isMountainPass: true });
  });
  it("formats month runs for travelers, wrapping the year end", () => {
    expect(formatBestMonths([])).toBeNull();
    expect(formatBestMonths(undefined)).toBeNull();
    expect(formatBestMonths([10, 11, 12])).toBe("tháng 10–12");
    expect(formatBestMonths([1, 2, 3, 10, 11])).toBe("tháng 1–3, 10–11");
    expect(formatBestMonths([12, 1, 2])).toBe("tháng 12–2");
    expect(formatBestMonths([5])).toBe("tháng 5");
    expect(formatBestMonths([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBe("quanh năm");
  });
});
