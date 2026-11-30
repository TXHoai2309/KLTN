import { describe, expect, it } from "vitest";
import { savedJourneySchema } from "./journey-saved-contract";
import { missingJourneyFields, tripJourneySchema } from "./trip-origin-contract";
import { COMPLETE_JOURNEY_FIXTURE } from "./trip-origin-fixtures";

describe("ADR-63: desired return clock removed", () => {
  it("still reads saved journeys that carry the retired field, and drops it", () => {
    const legacy = { ...COMPLETE_JOURNEY_FIXTURE, returnDeadlineMinute: 1080 };
    const parsed = tripJourneySchema.parse(legacy);
    expect(parsed).not.toHaveProperty("returnDeadlineMinute");
    expect(parsed.departureMinute).toBe(COMPLETE_JOURNEY_FIXTURE.departureMinute);
    const saved = savedJourneySchema.parse({ revision: "journey-save-v1", journey: legacy, plan: null });
    expect(saved.journey).not.toHaveProperty("returnDeadlineMinute");
  });

  it("still rejects unknown journey fields", () => {
    expect(tripJourneySchema.safeParse({ ...COMPLETE_JOURNEY_FIXTURE, somethingElse: 1 }).success).toBe(false);
  });

  it("no longer asks for a return clock", () => {
    expect(missingJourneyFields({ ...COMPLETE_JOURNEY_FIXTURE })).toEqual([]);
    expect(missingJourneyFields(null)).toEqual(["origin", "departureMinute"]);
  });
});
