import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { describe, expect, it } from "vitest";
import type { AuthorizationDependencies } from "../../server/authorization/guard";
import { createPlanningAdmission } from "../assistant-planning/planning-admission";
import { COMPLETE_JOURNEY_FIXTURE } from "../trip-origin/trip-origin-fixtures";
import { fixtureRoutes, planningCandidate, planningNow } from "../../test/planning-fixtures";
import { tripsageChatResponse } from "./tripsage-chat-http";
import { filterKnownFieldReplies, knownTripFields, replaceRepeatedQuestion, SAVE_INVITATION } from "./tripsage-known-questions";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

describe("known-field question filter (ticket 04, ADR-60 §6)", () => {
  const info = { startDate: "2026-12-05", durationDays: 3, transport: "CAR" as const, travelers: 3, party: { adults: 2, children: [{ age: 4 }] }, roomPlan: { rooms: 1 } };
  const known = knownTripFields({ tripInfo: info, userTexts: ["thuê ô tô tự lái"] });

  it("knows what the traveler said, not what was assumed", () => {
    expect([...known].sort()).toEqual(["childAge", "durationDays", "rentalTier", "rooms", "startDate", "transport", "travelers"]);
    expect(knownTripFields({ tripInfo: { startDate: "2026-12-05", assumedFields: ["startDate"] } }).has("startDate")).toBe(false);
  });

  it("replaces 'tự lái hay tài xế' with a save invitation once everything is known", () => {
    expect(replaceRepeatedQuestion("Anh muốn tự lái hay thuê xe có tài xế?", known, info, true)).toEqual({ line: SAVE_INVITATION, replies: ["Lưu chuyến", "Xem bảng chi phí"] });
    expect(replaceRepeatedQuestion("Bạn muốn ghé thêm Lũng Cú không?", known, info, true).replies).toBeNull();
  });

  it("asks the next priority question instead (date → party → transport)", () => {
    const noDate = knownTripFields({ tripInfo: { durationDays: 3, travelers: 2 } });
    expect(replaceRepeatedQuestion("Bạn đi mấy người?", noDate, null, true).line).toBe("Bạn dự định đi ngày nào?");
  });

  it("drops chips that answer a known field", () => {
    expect(filterKnownFieldReplies(["Tự lái", "Có tài xế", "Xem bảng chi phí"], known)).toEqual(["Xem bảng chi phí"]);
    expect(filterKnownFieldReplies(["Tự lái", "Có tài xế"], new Set())).toEqual(["Tự lái", "Có tài xế"]);
  });

  it("06a4bbcf: no repeated question after the filter", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    expect(run.metrics.repeatedQuestions).toEqual([]);
  });
});

const usage = { inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 3, text: 3, reasoning: 0 } };
type Step = { tool: string; input: unknown } | { text: string };
function scripted(steps: Step[]) {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[Math.min(call++, steps.length - 1)]!;
      const chunks = "tool" in step
        ? [{ type: "tool-call", toolCallId: `c${call}`, toolName: step.tool, input: JSON.stringify(step.input) }, { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage }]
        : [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage }];
      return { stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...chunks] as never[] }) };
    },
  });
}
let seq = 0;
const auth = () => ({
  database: { user: { findUnique: async () => ({ id: `kq-${seq}`, role: "TRAVELER", status: "ACTIVE" }) } },
  resolveSession: async () => ({ user: { id: `kq-${++seq}` } }),
}) as unknown as AuthorizationDependencies;

describe("chat stream never re-asks a known field (ticket 04)", () => {
  it("rewrites the closing question and drops answered chips", async () => {
    const model = scripted([
      { tool: "suggestReplies", input: { replies: ["Tự lái", "Có tài xế"] } },
      { text: "Lịch đã sẵn sàng bên dưới.\nAnh muốn tự lái hay thuê xe có tài xế?" },
    ]);
    const request = new Request("https://app.test/api/ai/chat", {
      method: "POST",
      headers: { origin: "https://app.test", "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "Nhà mình thuê ô tô tự lái nhé" }] }],
        journey: COMPLETE_JOURNEY_FIXTURE,
        tripInfo: { transport: "CAR", durationDays: 1, startDate: "2026-11-02", interests: ["NATURE"], travelers: 2 },
      }),
    });
    const response = await tripsageChatResponse(request, {
      authorization: auth(), model: async () => model, env: { TRIPSAGE_CHAT_ENABLED: "true" }, admit: createPlanningAdmission(),
      planning: () => ({ candidates: async () => [planningCandidate("a")], routes: { route: fixtureRoutes.route }, now: () => planningNow }),
    });
    const sse = await response.text();
    const text = sse.split("\n").filter(l => l.startsWith("data: {")).map(l => JSON.parse(l.slice(6)) as { type: string; delta?: string; data?: { replies?: string[] } });
    const said = text.filter(p => p.type === "text-delta").map(p => p.delta).join("");
    expect(said).not.toMatch(/tự lái hay/u);
    expect(said).toContain("Lịch đã sẵn sàng bên dưới.");
    const replies = text.filter(p => p.type === "data-quick-replies").at(-1)?.data?.replies ?? [];
    expect(replies).not.toContain("Tự lái");
    expect(replies).not.toContain("Có tài xế");
  });
});
