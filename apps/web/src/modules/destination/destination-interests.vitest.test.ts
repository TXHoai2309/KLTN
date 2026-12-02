import { describe, expect, it } from "vitest";
import {
  categoryFromInterests,
  destinationInterestFilterLabels,
  destinationInterestFromFilter,
  destinationInterestsSchema,
} from "./destination-interests";
import { SELECTABLE_INTEREST_OPTIONS } from "../trip-requirement/trip-requirement-contract";
import { interestScore, type PlannerCandidate } from "../trip-planner/planner-candidates";

describe("destination interests (Explore loại hình)", () => {
  it("offers the five trip-form interests, without photography or food", () => {
    expect(SELECTABLE_INTEREST_OPTIONS.map(o => o.label)).toEqual(["Thiên nhiên", "Văn hóa - lịch sử", "Bản làng dân tộc", "Khám phá", "Thư giãn"]);
  });
  it("accepts several interests, dedupes into canonical order and requires at least one", () => {
    expect(destinationInterestsSchema.parse(["RELAXATION", "NATURE", "NATURE"])).toEqual(["NATURE", "RELAXATION"]);
    expect(destinationInterestsSchema.safeParse([]).success).toBe(false);
    expect(destinationInterestsSchema.safeParse(["FOOD"]).success).toBe(false);
  });
  it("derives the lowercase display category and maps filter labels back", () => {
    expect(categoryFromInterests(["ADVENTURE", "NATURE"])).toBe("thiên nhiên, khám phá");
    expect(destinationInterestFromFilter("văn hóa - lịch sử")).toBe("CULTURE_HISTORY");
    expect(destinationInterestFromFilter("chợ phiên")).toBeNull();
    expect(destinationInterestFilterLabels(["RELAXATION", "NATURE", "RELAXATION"])).toEqual(["Thiên nhiên", "Thư giãn"]);
  });
  it("planner interest ranking still matches every interest in a derived category", () => {
    const candidate = { category: categoryFromInterests(["NATURE", "CULTURE_HISTORY", "ETHNIC_VILLAGES", "ADVENTURE", "RELAXATION"]) } as PlannerCandidate;
    expect(interestScore(candidate, ["NATURE", "CULTURE_HISTORY", "ETHNIC_VILLAGES", "ADVENTURE", "RELAXATION"])).toBe(5);
    expect(interestScore({ category: categoryFromInterests(["NATURE"]) } as PlannerCandidate, ["CULTURE_HISTORY"])).toBe(0);
  });
});
