import { describe, expect, it } from "vitest";
import { applyExtractionToForm } from "../preference-extraction/apply-extraction";
import type { ExtractionResult } from "../preference-extraction/preference-extraction-contract";
import { readTripCreationDraft } from "./trip-creation-draft";
import type { TripRequirementFormFields } from "./trip-requirement-form-logic";

// ADR-59: /trips/new stops collecting mobility constraints, through the AI fill and saved drafts.
const empty: TripRequirementFormFields = {
  startDate: "", durationDays: "3", transport: "CAR", companionType: "", companionGroupSize: "",
  interests: [], pace: "", mobilityFlags: [], mobilityNote: "",
};
const filled = { ...empty, mobilityFlags: ["SENIORS"], mobilityNote: "đi lại khó" };

describe("mobility constraints are no longer collected by the trip form", () => {
  it("does not fill them from a natural-language description", () => {
    const missing = { status: "MISSING" };
    const result = { fields: {
      startDate: missing, durationDays: missing, transport: missing, companions: missing, interests: missing, pace: missing,
      mobilityConstraints: { status: "EXTRACTED", value: { flags: ["SENIORS"], note: "đi lại khó" }, sourceText: "đi cùng người già" },
    } } as unknown as ExtractionResult;
    const applied = applyExtractionToForm(empty, result);
    expect(applied.fields.mobilityFlags).toEqual([]);
    expect(applied.fields.mobilityNote).toBe("");
    expect(applied.suggestions).toEqual({});
  });

  it("drops them from a draft saved before the change", () => {
    const stored = JSON.stringify({
      version: 1, fields: filled, journey: null, activeTab: "planner", updatedAt: 1_000,
      planner: { requirement: { durationDays: 3, transport: "CAR", mobilityConstraints: { flags: ["SENIORS"], note: null } } },
    });
    const draft = readTripCreationDraft("u1", { getItem: () => stored, removeItem: () => {} }, 2_000);
    expect(draft?.fields.mobilityFlags).toEqual([]);
    expect(draft?.fields.mobilityNote).toBe("");
    expect(draft?.planner?.requirement.mobilityConstraints).toBeNull();
  });
});
