import { describe, expect, it } from "vitest";
import { tripInfoSchema } from "../tripsage-chat/tripsage-chat-context";
import { buildTripAssistantRequest, consumeTripAssistantRequest, planningRoute, retainTripAssistantRequest } from "./trip-assistant-handoff";
import { tripRequirementInputSchema } from "./trip-requirement-contract";

const journey = {
  origin: { label: "Cầu Giấy, Hà Nội", latitude: 21.0362, longitude: 105.7906, source: "GOOGLE_PLACES", confirmed: true },
  departureMinute: 390,
};

const full = () => tripRequirementInputSchema.parse({
  startDate: "2026-12-05", durationDays: 3, transport: "CAR", pace: "MODERATE",
  interests: ["NATURE"], companions: { type: "FAMILY", groupSize: 4 }, journey,
});

describe("form requirement to assistant request", () => {
  it("writes a readable message from what the traveler chose", () => {
    expect(buildTripAssistantRequest(full()).text).toBe(
      "Lập giúp mình lịch trình Hà Giang 3 ngày bằng ô tô, ngày đi 05/12/2026, xuất phát từ Cầu Giấy, Hà Nội, khởi hành 06:30, đi 4 người, sở thích: Thiên nhiên, nhịp đi: Vừa phải.",
    );
  });

  it("carries the same choices as structured data the chat accepts", () => {
    const request = buildTripAssistantRequest(full());
    expect(tripInfoSchema.parse(request.tripInfo)).toEqual({
      transport: "CAR", durationDays: 3, startDate: "2026-12-05", interests: ["NATURE"], pace: "MODERATE",
      travelers: 4, departureMinute: 390,
    });
    expect(request.journey).toEqual(full().journey);
  });

  it("states nothing the traveler left empty, so the chat applies its own assumptions", () => {
    const request = buildTripAssistantRequest(tripRequirementInputSchema.parse({ startDate: null, durationDays: 2, transport: "MOTORCYCLE" }));
    expect(request.text).toBe("Lập giúp mình lịch trình Hà Giang 2 ngày bằng xe máy.");
    expect(request.tripInfo).toEqual({ durationDays: 2, transport: "MOTORCYCLE" });
    expect(request.journey).toBeNull();
  });
});

describe("one-time handoff to the assistant", () => {
  const request = () => buildTripAssistantRequest(full());

  it("delivers the request exactly once", () => {
    retainTripAssistantRequest("u1", request(), 1_000);
    expect(consumeTripAssistantRequest("USER:u1", 2_000)?.text).toContain("3 ngày");
    expect(consumeTripAssistantRequest("USER:u1", 2_000)).toBeNull();
  });

  it("never hands one account's request to another or to a guest", () => {
    retainTripAssistantRequest("u1", request(), 1_000);
    expect(consumeTripAssistantRequest("USER:u2", 2_000)).toBeNull();
    expect(consumeTripAssistantRequest("USER:u1", 2_000)).toBeNull();
    retainTripAssistantRequest("u1", request(), 1_000);
    expect(consumeTripAssistantRequest("GUEST:abc", 2_000)).toBeNull();
  });

  it("drops a stale request instead of sending it later", () => {
    retainTripAssistantRequest("u1", request(), 0);
    expect(consumeTripAssistantRequest("USER:u1", 5 * 60_000 + 1)).toBeNull();
  });
});

describe("planningRoute", () => {
  it("sends the manual choice to the rule-based planner even when the assistant is available", () => {
    expect(planningRoute({ assistantPlanning: true, userId: "u", mode: "manual" })).toBe("planner");
  });
  it("keeps the AI choice on the assistant when it is available", () => {
    expect(planningRoute({ assistantPlanning: true, userId: "u", mode: "assistant" })).toBe("assistant");
  });
  it("falls back to the planner when the assistant is unavailable or no user is signed in", () => {
    expect(planningRoute({ assistantPlanning: false, userId: "u", mode: "assistant" })).toBe("planner");
    expect(planningRoute({ assistantPlanning: true, mode: "assistant" })).toBe("planner");
  });
});
