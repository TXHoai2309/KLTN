import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { AuthorizationDependencies } from "../../server/authorization/guard";
import { createPlanningAdmission } from "../assistant-planning/planning-admission";
import { plannerResultSchema } from "../trip-planner/planner-contract";
import { fixtureRoutes, planningCandidate, planningNow } from "../../test/planning-fixtures";
import { COMPLETE_JOURNEY_FIXTURE } from "../trip-origin/trip-origin-fixtures";
import { journeyPartSchema, originCandidatesPartSchema } from "./tripsage-chat-context";
import { TRIP_INFO_FIXTURE } from "./tripsage-chat-fixtures";
import { tripsageChatResponse, type TripsageChatHttpDependencies } from "./tripsage-chat-http";
import {
  assistantOfferedHub,
  FIXED_HUB_CANDIDATES,
  ORIGIN_CANDIDATE_TTL_MS,
  matchFixedHub,
  permitsOriginConfirmation,
  signOriginCandidates,
  statesSoleOrigin,
  verifyOriginCandidatesToken,
  type SignedOriginCandidate,
} from "./tripsage-chat-origin";
import type { OriginLookup, TripsagePlanningDeps } from "./tripsage-chat-tools";

const SECRET = "test-origin-hmac-secret-at-least-32-characters";
const USER_ID = "origin-owner";
const auth = (userId = USER_ID) => ({
  database: { user: { findUnique: async () => ({ id: userId, role: "TRAVELER", status: "ACTIVE" }) } },
  resolveSession: async () => ({ user: { id: userId } }),
}) as unknown as AuthorizationDependencies;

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

const planning = (): (() => TripsagePlanningDeps) => () => ({
  candidates: async () => [planningCandidate("a", 120), planningCandidate("b", 120)],
  routes: { route: fixtureRoutes.route, coordinateRoute: async () => ({ status: "VERIFIED", reason: null, durationSeconds: 3600, distanceMeters: 50_000, provider: "STADIA_MAPS" }) },
  now: () => planningNow,
});

const CAU_GIAY: SignedOriginCandidate = {
  id: "oc-1-1",
  label: "Quận Cầu Giấy, Hà Nội",
  latitude: 21.0362,
  longitude: 105.7906,
  source: "GOOGLE_PLACES",
};

const parts = (sse: string) => sse.split("\n").filter(l => l.startsWith("data: {")).map(l => JSON.parse(l.slice(6)) as { type: string; data?: unknown });

async function chat(
  text: string,
  steps: Step[],
  body: Record<string, unknown> = {},
  over: Partial<TripsageChatHttpDependencies> = {},
) {
  const model = scripted(steps);
  const request = new Request("https://app.test/api/ai/chat", {
    method: "POST",
    headers: { origin: "https://app.test", "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }],
      tripInfo: TRIP_INFO_FIXTURE,
      ...body,
    }),
  });
  const response = await tripsageChatResponse(request, {
    authorization: auth(),
    model: async () => model,
    env: { TRIPSAGE_CHAT_ENABLED: "true" },
    admit: createPlanningAdmission(),
    planning: planning(),
    originSecret: () => SECRET,
    now: () => planningNow,
    ...over,
  });
  return { response, model, sse: response.status === 200 ? await response.text() : await response.text() };
}

describe("permitsOriginConfirmation (pure gate)", () => {
  const single = [{ id: "oc-1-1", label: "Quận Cầu Giấy, Hà Nội" }];
  const multi = [
    { id: "oc-1-1", label: "Phố Cổ, Hoàn Kiếm, Hà Nội" },
    { id: "oc-1-2", label: "Phố Cổ, Đồng Văn, Hà Giang" },
  ];

  it("allows explicit Vietnamese/English agreements for a sole candidate from the previous turn", () => {
    for (const yes of ["đúng", "Đúng rồi", "ok", "oke", "chính xác", "chuẩn rồi", "đồng ý", "chốt", "ừ", "vâng", "dạ đúng", "yes", "Đúng rồi, đi 4 ngày bằng xe máy"]) {
      expect(permitsOriginConfirmation(yes, single[0]!, single, { fromPreviousTurn: true }), yes).toBe(true);
    }
  });

  it("rejects negations, corrections, questions, and distinguishes 'đừng' from 'đúng'", () => {
    for (const no of ["không", "không phải", "đừng chọn chỗ đó", "đừng", "sai rồi", "nhầm rồi", "đổi sang Hải Phòng", "chọn lại", "no", "wrong", "Hà Giang có gì chơi?", "Mình đi từ Cầu Giấy"]) {
      expect(permitsOriginConfirmation(no, single[0]!, single, { fromPreviousTurn: true }), no).toBe(false);
    }
  });

  it("requires label or index selection when multiple candidates were offered", () => {
    expect(permitsOriginConfirmation("đúng", multi[0]!, multi, { fromPreviousTurn: true })).toBe(false);
    expect(permitsOriginConfirmation("ok", multi[1]!, multi, { fromPreviousTurn: true })).toBe(false);
    expect(permitsOriginConfirmation("Phố Cổ, Đồng Văn, Hà Giang", multi[1]!, multi, { fromPreviousTurn: true })).toBe(true);
    expect(permitsOriginConfirmation("chọn 2", multi[1]!, multi, { fromPreviousTurn: true })).toBe(true);
    expect(permitsOriginConfirmation("chọn 2", multi[0]!, multi, { fromPreviousTurn: true })).toBe(false);
    expect(permitsOriginConfirmation("Hoàn Kiếm", multi[0]!, multi, { fromPreviousTurn: true })).toBe(true);
  });

  it("requires explicit confirmation or button tap for fixed hubs when not preceded by findOrigin", () => {
    const hn = FIXED_HUB_CANDIDATES[0]!;
    expect(permitsOriginConfirmation("đi từ Hà Nội", hn, FIXED_HUB_CANDIDATES, { fromPreviousTurn: false })).toBe(false);
    expect(permitsOriginConfirmation("đi Hà Giang 4 ngày từ Hà Nội", hn, FIXED_HUB_CANDIDATES, { fromPreviousTurn: false })).toBe(false);
    expect(permitsOriginConfirmation("Hà Nội (bến xe Mỹ Đình)", hn, FIXED_HUB_CANDIDATES, { fromPreviousTurn: false })).toBe(true);
    expect(permitsOriginConfirmation("Bắt đầu từ Hà Nội", hn, FIXED_HUB_CANDIDATES, { fromPreviousTurn: false })).toBe(true);
    expect(permitsOriginConfirmation("không phải Hà Nội", hn, FIXED_HUB_CANDIDATES, { fromPreviousTurn: false })).toBe(false);
  });

  it("recognizes fixed hub aliases without calling external search", () => {
    expect(matchFixedHub("Hà Nội")?.id).toBe("hub:HA_NOI");
    expect(matchFixedHub("TP Hà Giang")?.id).toBe("hub:HA_GIANG_CITY");
    expect(matchFixedHub("Quận Cầu Giấy, Hà Nội")).toBeNull();
  });
});

describe("HMAC-signed origin candidates token", () => {
  const nowMs = planningNow.getTime();

  it("verifies a valid token and marks expired tokens without throwing", () => {
    const token = signOriginCandidates({ userId: USER_ID, candidates: [CAU_GIAY], secret: SECRET, nowMs })!;
    expect(verifyOriginCandidatesToken(token, USER_ID, SECRET, nowMs + 1000)).toEqual({ status: "VALID", candidates: [CAU_GIAY] });
    expect(verifyOriginCandidatesToken(token, USER_ID, SECRET, nowMs + ORIGIN_CANDIDATE_TTL_MS + 1)).toEqual({ status: "EXPIRED", candidates: [] });
  });

  it("rejects tampered payloads, wrong signatures, wrong user and out-of-Vietnam coordinates", () => {
    const token = signOriginCandidates({ userId: USER_ID, candidates: [CAU_GIAY], secret: SECRET, nowMs })!;
    const [version, encoded, sig] = token.split(".");
    const alteredPayload = Buffer.from(JSON.stringify({ v: 1, userId: USER_ID, exp: nowMs + 60_000, candidates: [{ ...CAU_GIAY, latitude: 21.5 }] })).toString("base64url");
    expect(() => verifyOriginCandidatesToken(`${version}.${alteredPayload}.${sig}`, USER_ID, SECRET, nowMs)).toThrow();
    expect(() => verifyOriginCandidatesToken(`${version}.${encoded}.${sig!.slice(0, -2)}AA`, USER_ID, SECRET, nowMs)).toThrow();
    expect(() => verifyOriginCandidatesToken(token, "other-user", SECRET, nowMs)).toThrow();
    const outside = signOriginCandidates({ userId: USER_ID, candidates: [{ ...CAU_GIAY, latitude: 48.85, longitude: 2.35 }], secret: SECRET, nowMs })!;
    expect(() => verifyOriginCandidatesToken(outside, USER_ID, SECRET, nowMs)).toThrow();
  });
});

describe("chat-only origin confirmation and default clocks route (ticket 01)", () => {
  it("completes two-turn findOrigin -> confirmOrigin -> proposeItinerary without exposing coordinates to the model", async () => {
    const originSearch: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [{ label: CAU_GIAY.label, latitude: CAU_GIAY.latitude, longitude: CAU_GIAY.longitude, source: "GOOGLE_PLACES" as const, confirmed: false as const }],
    }));

    // Turn 1: user names a place; model calls findOrigin. Trying confirmOrigin in the same turn is rejected.
    const turn1 = await chat(
      "Mình hay đi chơi quanh Cầu Giấy",
      [
        { tool: "findOrigin", input: { query: "Cầu Giấy" } },
        { tool: "confirmOrigin", input: { candidateId: "oc-1-1" } },
        { text: "Mình hiểu bạn đi từ Quận Cầu Giấy, Hà Nội, đúng không?" },
      ],
      {},
      { originSearch: () => originSearch },
    );
    expect(turn1.response.status).toBe(200);
    const turn1Parts = parts(turn1.sse);
    const candidatesPart = originCandidatesPartSchema.parse(turn1Parts.find(p => p.type === "data-origin-candidates")!.data);
    expect(candidatesPart.candidates).toEqual([{ candidateId: "oc-1-1", label: "Quận Cầu Giấy, Hà Nội" }]);
    expect(turn1Parts.some(p => p.type === "data-journey")).toBe(false);
    // Coordinates never reach the model.
    const fedToModel1 = JSON.stringify(turn1.model.doStreamCalls[1]!.prompt);
    expect(fedToModel1).not.toContain("21.0362");
    expect(fedToModel1).not.toContain("105.7906");
    expect(JSON.stringify(turn1.model.doStreamCalls[2]!.prompt)).toContain("ORIGIN_CANDIDATE_NOT_FOUND");

    // Turn 2: browser carries the signed token; user replies "đúng"; model confirms and plans immediately.
    const turn2 = await chat(
      "đúng",
      [
        { tool: "confirmOrigin", input: { candidateId: "oc-1-1" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Mình đã lên lịch từ Cầu Giấy cho bạn." },
      ],
      { originCandidatesToken: candidatesPart.token },
    );
    expect(turn2.response.status).toBe(200);
    const turn2Parts = parts(turn2.sse);
    const journey = journeyPartSchema.parse(turn2Parts.find(p => p.type === "data-journey")!.data).journey;
    expect(journey).toEqual({
      origin: { label: "Quận Cầu Giấy, Hà Nội", latitude: 21.0362, longitude: 105.7906, source: "GOOGLE_PLACES", confirmed: true },
      wayToHaGiang: "COACH",
      departureMinute: null,
      returnDepartureMinute: null,
    });
    const itinerary = plannerResultSchema.parse(turn2Parts.find(p => p.type === "data-itinerary")!.data);
    expect(itinerary.requirement.journey?.origin?.confirmed).toBe(true);
    expect(itinerary.requirement.journey?.origin?.label).toBe("TP Hà Giang (bến xe phía Nam)");
    expect(itinerary.requirement.journey?.wayToHaGiang).toBe("COACH");
    expect(itinerary.requirement.journey?.departureMinute).toBeGreaterThanOrEqual(420);
    // Coordinates never leaked into model prompt across turns.
    expect(JSON.stringify(turn2.model.doStreamCalls.map(c => c.prompt))).not.toContain("21.0362");
  });

  it("rejects a browser-tampered originCandidatesToken with 400 before running the model", async () => {
    const token = signOriginCandidates({ userId: USER_ID, candidates: [CAU_GIAY], secret: SECRET, nowMs: planningNow.getTime() })!;
    const tampered = `${token.slice(0, -4)}AAAA`;
    const result = await chat("đúng", [{ text: "x" }], { originCandidatesToken: tampered });
    expect(result.response.status).toBe(400);
    expect(result.model.doStreamCalls).toHaveLength(0);
  });

  it("rejects confirmOrigin when the user has not agreed, when candidateId is unknown, or when token is expired", async () => {
    const validToken = signOriginCandidates({ userId: USER_ID, candidates: [CAU_GIAY], secret: SECRET, nowMs: planningNow.getTime() })!;
    const notAgreed = await chat(
      "không phải chỗ đó",
      [{ tool: "confirmOrigin", input: { candidateId: "oc-1-1" } }, { text: "Bạn cho mình tên khác nhé." }],
      { originCandidatesToken: validToken },
    );
    expect(parts(notAgreed.sse).some(p => p.type === "data-journey")).toBe(false);
    expect(JSON.stringify(notAgreed.model.doStreamCalls[1]!.prompt)).toContain("ORIGIN_CONFIRMATION_REQUIRED");

    const unknownId = await chat(
      "đúng",
      [{ tool: "confirmOrigin", input: { candidateId: "oc-9-9" } }, { text: "Mình tìm lại nhé." }],
      { originCandidatesToken: validToken },
    );
    expect(parts(unknownId.sse).some(p => p.type === "data-journey")).toBe(false);
    expect(JSON.stringify(unknownId.model.doStreamCalls[1]!.prompt)).toContain("ORIGIN_CANDIDATE_NOT_FOUND");

    const expiredToken = signOriginCandidates({ userId: USER_ID, candidates: [CAU_GIAY], secret: SECRET, nowMs: planningNow.getTime() - ORIGIN_CANDIDATE_TTL_MS - 1000 })!;
    const expired = await chat(
      "đúng",
      [{ tool: "confirmOrigin", input: { candidateId: "oc-1-1" } }, { text: "Hết hạn rồi." }],
      { originCandidatesToken: expiredToken },
    );
    expect(parts(expired.sse).some(p => p.type === "data-journey")).toBe(false);
    expect(JSON.stringify(expired.model.doStreamCalls[1]!.prompt)).toContain("ORIGIN_CANDIDATES_EXPIRED");
  });

  it("resolves fixed trip hubs without external search and confirms in the same turn when the traveler names it", async () => {
    const searchSpy = vi.fn<OriginLookup>();
    const turn1 = await chat(
      "Mình đi từ Hà Nội",
      [{ tool: "findOrigin", input: { query: "Hà Nội" } }, { text: "Đã chốt Hà Nội." }],
      {},
      { originSearch: () => searchSpy },
    );
    expect(searchSpy).not.toHaveBeenCalled();
    const journey = journeyPartSchema.parse(parts(turn1.sse).find(p => p.type === "data-journey")!.data).journey;
    expect(journey.origin?.label).toBe("Hà Nội (bến xe Mỹ Đình)");
    expect(journey.origin?.confirmed).toBe(true);
    expect(parts(turn1.sse).some(p => p.type === "data-origin-candidates")).toBe(false);

    const again = await chat(
      "điểm tập kết là hà nội",
      [{ tool: "findOrigin", input: { query: "Hà Nội" } }, { text: "Ok." }],
      { journey },
      { originSearch: () => searchSpy },
    );
    expect(JSON.stringify(again.model.doStreamCalls[1]!.prompt)).toContain("alreadyConfirmed");
  });

  it("names the exact selection problem and drafts a plan itself after two rejected picks", async () => {
    const res = await chat(
      "Lập lịch đi",
      [
        { tool: "proposeItinerary", input: { selection: { days: [["a", "a"]] } } },
        { tool: "proposeItinerary", input: { selection: { days: [["zzz"]] } } },
        { text: "Đây là bản nháp." },
      ],
      { journey: COMPLETE_JOURNEY_FIXTURE },
    );
    const prompt = JSON.stringify(res.model.doStreamCalls.at(-1)!.prompt);
    expect(prompt).toContain("bị lặp ở ngày 1");
    expect(prompt).toContain("autoSelected");
    expect(parts(res.sse).some(p => p.type === "data-itinerary")).toBe(true);
  });

  it("drops the stop that cannot fit the day instead of leaving the traveler with no feasible plan", async () => {
    const tight = () => ({ ...planning()(), candidates: async () => [planningCandidate("a", 120), planningCandidate("b", 120), planningCandidate("c", 540)] });
    const res = await chat(
      "Lập lịch đi",
      [{ tool: "proposeItinerary", input: { selection: { days: [["a", "b", "c"]] } } }, { text: "Đã bớt một điểm." }],
      { journey: COMPLETE_JOURNEY_FIXTURE },
      { planning: tight },
    );
    const itinerary = parts(res.sse).filter(p => p.type === "data-itinerary").at(-1)!.data as { checks: { status: string }[]; warnings: { code: string }[]; days: { stops: unknown[] }[] };
    expect(itinerary.checks.some(check => check.status === "VIOLATION")).toBe(false);
    expect(itinerary.warnings.map(w => w.code)).toContain("STOPS_DROPPED");
    expect(itinerary.days[0]!.stops.length).toBeLessThan(3);
    expect(JSON.stringify(res.model.doStreamCalls.at(-1)!.prompt)).toContain("droppedStops");
  });

  it("never defaults a departure clock in context and switches between COACH and OWN_VEHICLE via recordTripInfo (ADR-63)", async () => {
    const res = await chat(
      "Mình muốn tự đi xe từ điểm xuất phát nhé",
      [
        { tool: "recordTripInfo", input: { wayToHaGiang: "OWN_VEHICLE" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Đã xếp lại theo cách tự đi xe từ điểm xuất phát." },
      ],
      { journey: { ...COMPLETE_JOURNEY_FIXTURE, departureMinute: null } },
    );
    expect(res.response.status).toBe(200);
    const initialPrompt = JSON.stringify(res.model.doStreamCalls[0]!.prompt);
    expect(initialPrompt).not.toContain("giờ khởi hành ngày đầu");
    expect(initialPrompt).toContain("cách lên Hà Giang: xe khách tới TP Hà Giang (COACH) [mặc định, chưa hỏi]");
    const all = parts(res.sse);
    const journey = journeyPartSchema.parse(all.find(p => p.type === "data-journey")!.data).journey;
    expect(journey.wayToHaGiang).toBe("OWN_VEHICLE");
    expect(journey).not.toHaveProperty("returnDeadlineMinute");
    const itinerary = plannerResultSchema.parse(all.find(p => p.type === "data-itinerary")!.data);
    expect(itinerary.requirement.journey?.wayToHaGiang).toBe("OWN_VEHICLE");
    expect(itinerary.requirement.journey?.departureMinute).toEqual(expect.any(Number));
  });
});

describe("hub chosen by a bare reply (hubOffered)", () => {
  const hub = FIXED_HUB_CANDIDATES.find(item => item.id === "hub:HA_NOI")!;
  const hubs = FIXED_HUB_CANDIDATES;

  it("accepts 'Hà Nội nhé' only when the assistant just offered the hubs", () => {
    const reply = "Hà Nội nhé, bạn tìm giúp mình giá vé máy bay";
    expect(permitsOriginConfirmation(reply, hub, hubs, { fromPreviousTurn: false })).toBe(false);
    expect(permitsOriginConfirmation(reply, hub, hubs, { fromPreviousTurn: false, hubOffered: true })).toBe(true);
  });

  it("still refuses negation, the other hub and ambiguous replies when hubs were offered", () => {
    expect(permitsOriginConfirmation("không phải Hà Nội", hub, hubs, { fromPreviousTurn: false, hubOffered: true })).toBe(false);
    expect(permitsOriginConfirmation("Hà Nội hay TP Hà Giang nhỉ", hub, hubs, { fromPreviousTurn: false, hubOffered: true })).toBe(false);
    expect(permitsOriginConfirmation("TP Hà Giang nhé", hub, hubs, { fromPreviousTurn: false, hubOffered: true })).toBe(false);
  });

  it("assistantOfferedHub needs a question that names a hub", () => {
    expect(assistantOfferedHub("Bạn chọn TP Hà Giang hay Hà Nội làm điểm tập kết?")).toBe(true);
    expect(assistantOfferedHub("Mình gợi ý tập kết ở Hà Nội rồi thuê xe.")).toBe(false);
    expect(assistantOfferedHub("Bạn muốn đi vào ngày nào?")).toBe(false);
  });
});

describe("statesSoleOrigin (ADR-46)", () => {
  const danang = { label: "Thành phố Đà Nẵng, Việt Nam" };
  it("accepts a clear statement or the bare place name", () => {
    for (const text of ["tôi xuất phát từ đà nẵng", "Đà Nẵng", "Mình ở Đà Nẵng nhé", "đi từ Đà Nẵng"]) expect(statesSoleOrigin(text, danang), text).toBe(true);
  });
  it("keeps contrasts, negations and unrelated mentions on the two-turn path", () => {
    for (const text of ["tôi ở Đà Nẵng nhưng muốn xuất phát từ Huế", "không phải Đà Nẵng", "Đà Nẵng có gì chơi", "xuất phát từ Huế", "đà nẵng hay huế"]) expect(statesSoleOrigin(text, danang), text).toBe(false);
  });
});

describe("one-turn origin confirmation (ADR-46)", () => {
  it("confirms the only match in the same turn when the traveler named it, without asking again", async () => {
    const originSearch: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [{ label: CAU_GIAY.label, latitude: CAU_GIAY.latitude, longitude: CAU_GIAY.longitude, source: "GOOGLE_PLACES" as const, confirmed: false as const }],
    }));
    const turn = await chat("Mình đi từ Cầu Giấy", [
      { tool: "findOrigin", input: { query: "Cầu Giấy" } },
      { text: "Đã ghi nhận điểm xuất phát." },
    ], {}, { originSearch: () => originSearch });
    const turnParts = parts(turn.sse);
    expect(turnParts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const journey = journeyPartSchema.parse(turnParts.find(p => p.type === "data-journey")!.data);
    expect(journey.journey.origin).toMatchObject({ label: CAU_GIAY.label, confirmed: true });
  });

  it("Bug 3: confirms normal stated origin in a full trip brief ('Mình ở Hà Nội (Cầu Giấy), ...') in 1 turn and still asks on ambiguous/multi-candidate queries", async () => {
    const cauGiayShort = { label: "Cầu Giấy" };
    expect(
      statesSoleOrigin(
        "Mình ở Hà Nội (Cầu Giấy), gia đình 5 người có ông bà và 2 bé nhỏ, tự lái ô tô, đi 3 ngày từ 26/12. Ông bà đi bộ kém nên tránh leo dốc nhiều.",
        cauGiayShort,
      ),
    ).toBe(true);
    expect(statesSoleOrigin("xuất phát từ Cầu Giấy đi Hà Giang 3 ngày", cauGiayShort)).toBe(true);
    expect(statesSoleOrigin("từ Cầu Giấy đi", cauGiayShort)).toBe(true);
    // Ambiguous / uncertain / contrast phrases must still ask
    expect(statesSoleOrigin("chắc xuất phát từ Cầu Giấy", cauGiayShort)).toBe(false);
    expect(statesSoleOrigin("Cầu Giấy hay Mỹ Đình nhỉ", cauGiayShort)).toBe(false);
    expect(statesSoleOrigin("Mình ở Cầu Giấy nhưng đi từ Hải Phòng", cauGiayShort)).toBe(false);

    const singleLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [{ label: "Cầu Giấy", latitude: CAU_GIAY.latitude, longitude: CAU_GIAY.longitude, source: "GOOGLE_PLACES" as const, confirmed: false as const }],
    }));
    const turn = await chat(
      "Mình ở Hà Nội (Cầu Giấy), gia đình 5 người có ông bà và 2 bé nhỏ, tự lái ô tô, đi 3 ngày từ 26/12. Ông bà đi bộ kém nên tránh leo dốc nhiều.",
      [
        { tool: "findOrigin", input: { query: "Cầu Giấy, Hà Nội" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Đã lập lịch từ Cầu Giấy." },
      ],
      { tripInfo: { ...TRIP_INFO_FIXTURE, assumedFields: ["origin"] } },
      { originSearch: () => singleLookup },
    );
    const turnParts = parts(turn.sse);
    expect(turnParts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const journey = journeyPartSchema.parse(turnParts.find(p => p.type === "data-journey")!.data);
    expect(journey.journey.origin).toMatchObject({ label: "Cầu Giấy", confirmed: true });
    expect(turnParts.some(p => p.type === "data-itinerary")).toBe(true);

    // Multiple candidates must still pause and ask the user to choose
    const multiLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        { label: "Phố Cổ, Hoàn Kiếm, Hà Nội", latitude: 21.03, longitude: 105.85, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Phố Cổ, Đồng Văn, Hà Giang", latitude: 23.27, longitude: 105.36, source: "GOOGLE_PLACES" as const, confirmed: false as const },
      ],
    }));
    const multiTurn = await chat(
      "Mình ở Phố Cổ",
      [
        { tool: "findOrigin", input: { query: "Phố Cổ" } },
        { text: "Bạn ở Phố Cổ nào?" },
      ],
      {},
      { originSearch: () => multiLookup },
    );
    expect(parts(multiTurn.sse).some(p => p.type === "data-origin-candidates")).toBe(true);
    expect(parts(multiTurn.sse).some(p => p.type === "data-journey")).toBe(false);
  });

  it("D6 (d1ada90d): deduplicates nearby Bến xe Giáp Bát nodes in findOrigin and confirms in Turn 1 without looping", async () => {
    const duplicateBusStationLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        { label: "(A) Bến Xe Giáp Bát, Đường Giải Phóng, Giáp Bát, Hoàng Mai, Hà Nội", latitude: 20.9801, longitude: 105.8415, source: "NOMINATIM" as const, confirmed: false as const },
        { label: "Bến Xe Giáp Bát, Phường Giáp Bát, Quận Hoàng Mai, Hà Nội", latitude: 20.9808, longitude: 105.842, source: "NOMINATIM" as const, confirmed: false as const },
      ],
    }));
    const turn = await chat(
      "từ bến xe giáp bát (hà nội), ưu tiên trải nghiệm khám phá nhiều, đi 5 ngày",
      [
        { tool: "findOrigin", input: { query: "Bến xe Giáp Bát, Hà Nội" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a"], ["b"]] } } },
        { text: "Đã chốt Bến xe Giáp Bát và lập lịch." },
      ],
      {},
      { originSearch: () => duplicateBusStationLookup },
    );
    const turnParts = parts(turn.sse);
    expect(turnParts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const journey = journeyPartSchema.parse(turnParts.find(p => p.type === "data-journey")!.data).journey;
    expect(journey.origin?.confirmed).toBe(true);
    expect(journey.origin?.label).toContain("Bến Xe Giáp Bát");
    expect(journey.origin?.label).not.toMatch(/^\(A\)\s*/u);
  });

  it("D6: resolves short prefix '(A) Bến Xe Giáp Bát' clicks from prior candidates without looping findOrigin, and protects confirmed specific origin from hub:HA_NOI", async () => {
    const distinctCandidates: SignedOriginCandidate[] = [
      { id: "oc-1-1", label: "(A) Bến Xe Giáp Bát, Đường Giải Phóng, Hoàng Mai, Hà Nội, 10000, Việt Nam", latitude: 20.9801, longitude: 105.8415, source: "NOMINATIM" },
      { id: "oc-1-2", label: "(B) Bến Xe Giáp Bát, Quận Hai Bà Trưng, Hà Nội, Việt Nam", latitude: 21.01, longitude: 105.86, source: "NOMINATIM" },
    ];
    expect(permitsOriginConfirmation("(A) Bến Xe Giáp Bát", distinctCandidates[0]!, distinctCandidates, { fromPreviousTurn: true })).toBe(true);
    expect(permitsOriginConfirmation("(A) Bến Xe Giáp Bát", distinctCandidates[1]!, distinctCandidates, { fromPreviousTurn: true })).toBe(false);

    const token = signOriginCandidates({ userId: USER_ID, candidates: distinctCandidates, secret: SECRET, nowMs: planningNow.getTime() })!;
    const spyLookup = vi.fn<OriginLookup>();
    // Even if model calls findOrigin again instead of confirmOrigin on tap "(A) Bến Xe Giáp Bát", server confirms directly without re-querying.
    const turn2 = await chat(
      "(A) Bến Xe Giáp Bát",
      [
        { tool: "findOrigin", input: { query: "(A) Bến Xe Giáp Bát" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a"], ["b"]] } } },
        { text: "Đã chốt Bến Xe Giáp Bát." },
      ],
      { originCandidatesToken: token },
      { originSearch: () => spyLookup },
    );
    expect(spyLookup).not.toHaveBeenCalled();
    const turn2Parts = parts(turn2.sse);
    expect(turn2Parts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const confirmedJourney = journeyPartSchema.parse(turn2Parts.find(p => p.type === "data-journey")!.data).journey;
    expect(confirmedJourney.origin?.label).toContain("Bến Xe Giáp Bát");

    // Subsequent confirmOrigin("hub:HA_NOI") during a non-origin turn preserves Bến Xe Giáp Bát instead of reverting to Mỹ Đình.
    const turn3 = await chat(
      "Đúng, đi 28/12/2026",
      [
        { tool: "confirmOrigin", input: { candidateId: "hub:HA_NOI" } },
        { text: "Giữ nguyên điểm xuất phát Bến Xe Giáp Bát." },
      ],
      { journey: confirmedJourney },
    );
    expect(turn3.response.status).toBe(200);
    expect(JSON.stringify(turn3.model.doStreamCalls[1]!.prompt)).toContain("preservedSpecificOrigin");
    expect(parts(turn3.sse).some(p => p.type === "data-journey")).toBe(false);
  });

  it("Bug 1 repro: confirms stated origin even when unrelated clauses contain 'có thể' / 'nhưng' / 'hay' / 'còn' or provider returns nearby variants", async () => {
    const screenshotPrompt =
      "Tôi định đi khoảng tuần cuối giáp tết dương lịch á, tôi định đi 5 ngày với người yêu, 2 cặp tổng 4 người nhé, tối ưu chi phí nhất có thể, chúng tôi xuất phát từ bến xe giáp bát ( hà nội ), ưu tiên trải nghiệm khám phá nhiều, đi những nơi có thể chụp ảnh và nổi tiếng của hà giang";

    expect(statesSoleOrigin(screenshotPrompt, { label: "Bến xe Giáp Bát, Hoàng Mai, Hà Nội" })).toBe(true);
    expect(statesSoleOrigin("xuất phát từ Cầu Giấy, nhưng muốn tối ưu chi phí", { label: "Quận Cầu Giấy, Hà Nội" })).toBe(true);
    expect(statesSoleOrigin("đi 4 hay 5 ngày, xuất phát từ Hải Phòng, còn ăn uống thì tự túc", { label: "Thành phố Hải Phòng" })).toBe(true);

    // Provider returns Google/Stadia-style nearby variants + another station
    const variantLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        { label: "Bến xe Giáp Bát", latitude: 20.9801, longitude: 105.8415, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Bến xe khách Giáp Bát", latitude: 20.9805, longitude: 105.8418, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Bãi gửi xe Bến xe Giáp Bát", latitude: 20.9809, longitude: 105.8421, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Bến xe Nước Ngầm", latitude: 20.9628, longitude: 105.8404, source: "GOOGLE_PLACES" as const, confirmed: false as const },
      ],
    }));

    const turn = await chat(
      screenshotPrompt,
      [
        { tool: "findOrigin", input: { query: "Bến xe Giáp Bát, Hà Nội" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Đã chốt Bến xe Giáp Bát và lên lịch 5 ngày." },
      ],
      { tripInfo: { ...TRIP_INFO_FIXTURE, assumedFields: ["origin"] } },
      { originSearch: () => variantLookup },
    );
    const turnParts = parts(turn.sse);
    expect(turnParts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const journey = journeyPartSchema.parse(turnParts.find(p => p.type === "data-journey")!.data).journey;
    expect(journey.origin?.confirmed).toBe(true);
    expect(journey.origin?.label).toBe("Bến xe Giáp Bát");
    expect(turnParts.some(p => p.type === "data-itinerary")).toBe(true);

    // Region qualifier disambiguates same-name places across provinces ("Hoàng Mai (Hà Nội)" vs "Hoàng Mai, Nghệ An")
    const crossProvinceLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        { label: "Quận Hoàng Mai, Hà Nội", latitude: 20.9742, longitude: 105.855, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Thị xã Hoàng Mai, Nghệ An", latitude: 19.2544, longitude: 105.712, source: "GOOGLE_PLACES" as const, confirmed: false as const },
      ],
    }));
    const disambiguated = await chat(
      "Mình xuất phát từ Hoàng Mai (Hà Nội), đi 3 ngày nhé",
      [
        { tool: "findOrigin", input: { query: "Hoàng Mai, Hà Nội" } },
        { text: "Đã chốt Hoàng Mai, Hà Nội." },
      ],
      {},
      { originSearch: () => crossProvinceLookup },
    );
    expect(parts(disambiguated.sse).some(p => p.type === "data-origin-candidates")).toBe(false);
    const hmJourney = journeyPartSchema.parse(parts(disambiguated.sse).find(p => p.type === "data-journey")!.data).journey;
    expect(hmJourney.origin?.label).toBe("Quận Hoàng Mai, Hà Nội");

    // Without region qualifier, genuine cross-province ambiguity STILL pauses and asks
    const ambiguous = await chat(
      "Mình xuất phát từ Hoàng Mai",
      [
        { tool: "findOrigin", input: { query: "Hoàng Mai" } },
        { text: "Bạn ở Hoàng Mai nào?" },
      ],
      {},
      { originSearch: () => crossProvinceLookup },
    );
    expect(parts(ambiguous.sse).some(p => p.type === "data-origin-candidates")).toBe(true);
    expect(parts(ambiguous.sse).some(p => p.type === "data-journey")).toBe(false);
  });

  it("Bug 1 repro: follow-up reply with conversational particle ('bến xe giáp bát đó') confirms candidate from previous turn", () => {
    const pool = [
      { id: "oc-1-1", label: "Bến xe Giáp Bát, Đường Giải Phóng, Hoàng Mai, Hà Nội" },
      { id: "oc-1-2", label: "Bến xe Nước Ngầm, Hoàng Mai, Hà Nội" },
    ];
    expect(permitsOriginConfirmation("bến xe giáp bát đó", pool[0]!, pool, { fromPreviousTurn: true })).toBe(true);
    expect(permitsOriginConfirmation("bến xe giáp bát đó", pool[1]!, pool, { fromPreviousTurn: true })).toBe(false);

    // Even when two candidates share 'Bến xe Giáp Bát' prefix and only one is exact
    const nearPool = [
      { id: "oc-1-1", label: "Bến xe Giáp Bát" },
      { id: "oc-1-2", label: "Cổng sau Bến xe Giáp Bát" },
    ];
    expect(permitsOriginConfirmation("bến xe giáp bát đó", nearPool[0]!, nearPool, { fromPreviousTurn: true })).toBe(true);
  });

  it("S2 (a): auto-confirms Cầu Giấy on the family self-drive brief without asking again", async () => {
    const familyBrief = "Nhà mình 2 vợ chồng với 1 bé 7 tuổi, tự lái ô tô từ Hà Nội (nhà ở Cầu Giấy), muốn đi Hà Giang 3 ngày 2 đêm từ 11/12.";
    expect(statesSoleOrigin(familyBrief, { label: "Quận Cầu Giấy, Hà Nội" })).toBe(true);
    expect(statesSoleOrigin(familyBrief, { label: "Cầu Giấy, Hà Nội" })).toBe(true);

    const cauGiayLookup: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        { label: "Quận Cầu Giấy, Hà Nội", latitude: 21.0362, longitude: 105.7906, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Phường Quan Hoa, Cầu Giấy, Hà Nội", latitude: 21.0372, longitude: 105.8004, source: "GOOGLE_PLACES" as const, confirmed: false as const },
        { label: "Công viên Cầu Giấy, Hà Nội", latitude: 21.0285, longitude: 105.7916, source: "GOOGLE_PLACES" as const, confirmed: false as const },
      ],
    }));

    const turn = await chat(
      familyBrief,
      [
        { tool: "findOrigin", input: { query: "Cầu Giấy, Hà Nội" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Mình đã chốt điểm xuất phát tại Cầu Giấy và lên lịch 3 ngày 2 đêm." },
      ],
      {},
      { originSearch: () => cauGiayLookup },
    );
    const turnParts = parts(turn.sse);
    expect(turnParts.some(p => p.type === "data-origin-candidates")).toBe(false);
    const journey = journeyPartSchema.parse(turnParts.find(p => p.type === "data-journey")!.data).journey;
    expect(journey.origin?.confirmed).toBe(true);
    expect(journey.origin?.label).toBe("Quận Cầu Giấy, Hà Nội");
    expect(turnParts.some(p => p.type === "data-itinerary")).toBe(true);
  });

  it("S2 (b): tapping 'Đúng, Cầu Giấy' chip after bot asks confirms immediately without looping", async () => {
    const singlePool = [{ id: "oc-1-1", label: "Quận Cầu Giấy, Hà Nội" }];
    expect(permitsOriginConfirmation("Đúng, Cầu Giấy", singlePool[0]!, singlePool, { fromPreviousTurn: true })).toBe(true);

    const multiPool = [
      { id: "oc-1-1", label: "Quận Cầu Giấy, Hà Nội" },
      { id: "oc-1-2", label: "Công viên Cầu Giấy, Hà Nội" },
    ];
    expect(permitsOriginConfirmation("Đúng, Cầu Giấy", multiPool[0]!, multiPool, { fromPreviousTurn: true })).toBe(true);
    expect(permitsOriginConfirmation("Đúng, Cầu Giấy", multiPool[1]!, multiPool, { fromPreviousTurn: true })).toBe(false);
    // Guard: "dùng" (use) must never be misread as "đúng" (yes)
    expect(statesSoleOrigin("dùng xe máy đi Cầu Giấy", { label: "Quận Cầu Giấy, Hà Nội" })).toBe(false);

    const token = signOriginCandidates({
      userId: USER_ID,
      candidates: [
        { id: "oc-1-1", label: "Quận Cầu Giấy, Hà Nội", latitude: 21.0362, longitude: 105.7906, source: "GOOGLE_PLACES" },
        { id: "oc-1-2", label: "Công viên Cầu Giấy, Hà Nội", latitude: 21.0285, longitude: 105.7916, source: "GOOGLE_PLACES" },
      ],
      secret: SECRET,
      nowMs: planningNow.getTime(),
    })!;

    // Path 1: model calls confirmOrigin
    const confirmTurn = await chat(
      "Đúng, Cầu Giấy",
      [
        { tool: "confirmOrigin", input: { candidateId: "oc-1-1" } },
        { text: "Đã chốt Quận Cầu Giấy, Hà Nội." },
      ],
      { originCandidatesToken: token },
    );
    expect(parts(confirmTurn.sse).some(p => p.type === "data-origin-candidates")).toBe(false);
    expect(journeyPartSchema.parse(parts(confirmTurn.sse).find(p => p.type === "data-journey")!.data).journey.origin?.label).toBe("Quận Cầu Giấy, Hà Nội");

    // Path 2: even if model mistakenly calls findOrigin again on Turn 2, server confirms from previous candidates instead of looping
    const reSearch = vi.fn<OriginLookup>();
    const findAgainTurn = await chat(
      "Đúng, Cầu Giấy",
      [
        { tool: "findOrigin", input: { query: "Cầu Giấy" } },
        { text: "Đã chốt Quận Cầu Giấy, Hà Nội." },
      ],
      { originCandidatesToken: token },
      { originSearch: () => reSearch },
    );
    expect(reSearch).not.toHaveBeenCalled();
    expect(parts(findAgainTurn.sse).some(p => p.type === "data-origin-candidates")).toBe(false);
    expect(journeyPartSchema.parse(parts(findAgainTurn.sse).find(p => p.type === "data-journey")!.data).journey.origin?.label).toBe("Quận Cầu Giấy, Hà Nội");
  });
});
