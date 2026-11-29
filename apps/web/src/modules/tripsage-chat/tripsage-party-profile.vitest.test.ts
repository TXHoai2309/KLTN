import { describe, expect, it } from "vitest";
import { extractPartyProfileSignals } from "./tripsage-relax-signals";
import { mergeProfileSignals, requirementProfileFields } from "./tripsage-party-profile";
import { TRIP_INFO_DEFAULTS, tripInfoSchema } from "./tripsage-chat-context";
import { chatSavePlan, withoutMobilityDataGap } from "./tripsage-chat-save";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

describe("party profile extraction (ticket 02, ADR-60 §1–2)", () => {
  it("reads a child age, an assumed young child and seniors", () => {
    expect(extractPartyProfileSignals(["2 vợ chồng và bé 4 tuổi"])).toMatchObject({ children: [{ age: 4 }], adults: 2, seniors: 0 });
    expect(extractPartyProfileSignals(["đi cùng con nhỏ"]).children).toEqual([{ ageAssumed: true }]);
    expect(extractPartyProfileSignals(["đưa bố mẹ già đi chơi"]).seniors).toBe(2);
    expect(extractPartyProfileSignals(["bố mẹ mình đã 70 tuổi, mẹ hay say xe"])).toMatchObject({ seniors: 2, motionSickness: true });
  });

  it("handles negation and non-child words", () => {
    const none = extractPartyProfileSignals(["nhóm 4 người lớn, không có trẻ em"]);
    expect(none.noChildren).toBe(true);
    expect(none.children).toEqual([]);
    expect(none.adults).toBe(4);
    expect(extractPartyProfileSignals(["đi với bạn bè, thích bể bơi"]).children).toEqual([]);
    expect(extractPartyProfileSignals(["hai bố mẹ và bé"]).seniors).toBe(0);
    expect(extractPartyProfileSignals(["Đi ngày 1 tháng sau"]).children).toEqual([]);
    expect(extractPartyProfileSignals(["có bé 8 tháng"]).children).toEqual([{ age: 0 }]);
  });

  it("reads rooms, budget cap and spending style", () => {
    expect(extractPartyProfileSignals(["nhà anh ở 1 phòng thôi"]).rooms).toBe(1);
    expect(extractPartyProfileSignals(["tối đa 10tr nhé"]).budgetCapVnd).toBe(10_000_000);
    expect(extractPartyProfileSignals(["ngân sách khoảng 10 triệu"]).budgetCapVnd).toBe(10_000_000);
    expect(extractPartyProfileSignals(["đi tiết kiệm thôi"]).budgetStyle).toBe("SAVING");
  });

  it("fills only what the model did not record and parses strictly", () => {
    const merged = mergeProfileSignals({ travelers: 3 }, ["2 vợ chồng và bé, 1 phòng, tối đa 10 triệu, tiết kiệm"]);
    expect(merged).toMatchObject({ party: { adults: 2, children: [{ ageAssumed: true }] }, roomPlan: { rooms: 1 }, budget: { capVnd: 10_000_000, style: "SAVING" } });
    expect(tripInfoSchema.safeParse(merged).success).toBe(true);
    const recorded = { travelers: 3, party: { adults: 2, children: [{ age: 7 }] } };
    expect(mergeProfileSignals(recorded, ["bé 4 tuổi"]).party).toEqual(recorded.party);
    expect(tripInfoSchema.safeParse({ party: { adults: 2, kids: 1 } }).success).toBe(false);
  });

  it("maps the profile to requirement companions and mobility flags", () => {
    expect(requirementProfileFields({ travelers: 3, party: { adults: 2, children: [{ age: 4 }] } })).toEqual({
      companions: { type: "FAMILY", groupSize: 3 }, mobilityConstraints: { flags: ["YOUNG_CHILDREN"] },
    });
    expect(requirementProfileFields({ travelers: 4, party: { adults: 2, seniors: 2 }, mobilityConstraints: ["MOTION_SICKNESS"] }).mobilityConstraints?.flags.sort()).toEqual(["MOTION_SICKNESS", "SENIORS"]);
    expect(requirementProfileFields({ travelers: 2 })).toEqual({ companions: null, mobilityConstraints: null });
  });

  it("no longer defaults to ADVENTURE", () => {
    expect(TRIP_INFO_DEFAULTS.interests).not.toContain("ADVENTURE");
  });
});

describe("06a4bbcf requirement carries the party (ticket 02)", () => {
  // ADR-62: the party stays in the chat (chips, advice, cost) but is not sent to the Validator, so a family trip can be saved.
  it("keeps the party in the chat without sending mobility flags to the planner requirement", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.plan!.requirement.mobilityConstraints ?? null).toBeNull();
    expect(run.tripInfo.party).toMatchObject({ adults: 2, children: [{ age: 4 }] });
    expect(run.tripInfo.roomPlan).toEqual({ rooms: 1 });
    expect(run.plan!.checks.find(c => c.key === "MOBILITY")?.status).toBe("PASS");
  });

  it("a MOBILITY data gap alone does not take away Save, a MOBILITY violation does", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const allOtherPass = { ...run.plan!, checks: run.plan!.checks.map(c => (c.key === "MOBILITY" ? { ...c, status: "INSUFFICIENT_DATA" as const, issues: [{ code: "ACCESSIBILITY_UNKNOWN", message: "x", day: null, destinationId: null }] } : { ...c, status: "PASS" as const, issues: [] })), status: "INSUFFICIENT_DATA" as const, eligibleForFinalConfirmation: false };
    expect(chatSavePlan(allOtherPass)).not.toBeNull();
    expect(withoutMobilityDataGap(allOtherPass).checks.find(c => c.key === "MOBILITY")?.status).toBe("PASS");
    expect(allOtherPass.checks.find(c => c.key === "MOBILITY")?.status).toBe("INSUFFICIENT_DATA");
    const violation = { ...allOtherPass, checks: allOtherPass.checks.map(c => (c.key === "MOBILITY" ? { ...c, status: "VIOLATION" as const, issues: [{ code: "EFFORT_TOO_HIGH", message: "x", day: 1, destinationId: null }] } : c)) };
    expect(chatSavePlan(violation)).toBeNull();
  });
});
