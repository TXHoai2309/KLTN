import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { AuthorizationDependencies } from "../../server/authorization/guard";
import { createPlanningAdmission } from "../assistant-planning/planning-admission";
import { tripsageChatResponse } from "./tripsage-chat-http";
import { createBoundedOpenAiFetch, resolveTripsageChatModel } from "./tripsage-chat-provider";

const ON = { TRIPSAGE_CHAT_ENABLED: "true" };
const SECRET = "sk-test-secret-key-do-not-leak";
let seq = 0;
function auth(identity: string | null = `chat-user-${++seq}`) {
  return { database: { user: { findUnique: async () => ({ id: identity, role: "TRAVELER", status: "ACTIVE" }) } }, resolveSession: async () => (identity ? { user: { id: identity } } : null) } as unknown as AuthorizationDependencies;
}
const usage = { inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 3, text: 3, reasoning: 0 } };
function mockModel(text = "Xin chào, bạn muốn đi Hà Giang mấy ngày?") {
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: text },
          { type: "text-end", id: "t1" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ],
      }),
    }),
  });
}
const userMessage = (text: string) => ({ id: "m1", role: "user", parts: [{ type: "text", text }] });
const req = (body: unknown, headers: Record<string, string> = {}) => new Request("https://app.test/api/ai/chat", { method: "POST", headers: { origin: "https://app.test", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const deps = (over: Record<string, unknown> = {}) => ({ authorization: auth(), model: async () => mockModel(), env: ON, admit: createPlanningAdmission(), ...over });

describe("Tripsage chat stream route", () => {
  it("is not found when the flag is off, before auth or provider work", async () => {
    const model = vi.fn(async () => mockModel());
    for (const env of [{}, { TRIPSAGE_CHAT_ENABLED: "false" }]) {
      const response = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), deps({ env, model }));
      expect(response.status).toBe(404);
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("rejects Guests without reading the body or calling the provider", async () => {
    const model = vi.fn(async () => mockModel());
    const request = req({ messages: [userMessage("chào")] });
    const read = vi.spyOn(request, "body", "get");
    const response = await tripsageChatResponse(request, deps({ authorization: auth(null), model }));
    expect(response.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it("keeps same-origin, JSON and body boundaries", async () => {
    const model = vi.fn(async () => mockModel());
    expect((await tripsageChatResponse(req({ messages: [userMessage("a")] }, { origin: "https://evil.test" }), deps({ model }))).status).toBe(403);
    expect((await tripsageChatResponse(req({ messages: [userMessage("a")] }, { "content-type": "text/plain" }), deps({ model }))).status).toBe(415);
    expect((await tripsageChatResponse(req({ messages: [] }), deps({ model }))).status).toBe(400);
    expect((await tripsageChatResponse(req({ messages: [userMessage("a".repeat(2001))] }), deps({ model }))).status).toBe(400);
    expect(model).not.toHaveBeenCalled();
  });

  it("streams Vietnamese progress and prose for a signed-in Traveler", async () => {
    const response = await tripsageChatResponse(req({ messages: [userMessage("Mình muốn đi Hà Giang")] }), deps());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain('"type":"data-status"');
    expect(text).toContain("Đang đọc yêu cầu của bạn");
    expect(text).toContain("Đang soạn câu trả lời");
    expect(text).toContain("Hà Giang mấy ngày");
    expect(text).not.toContain("data-itinerary");
  });

  it("sends only text parts and a Vietnamese instruction to the model", async () => {
    const model = mockModel();
    const body = { messages: [{ id: "m", role: "user", parts: [{ type: "tool-hack", toolCallId: "x", input: {} }, { type: "text", text: "chào" }] }] };
    await (await tripsageChatResponse(req(body), deps({ model: async () => model }))).text();
    const prompt = JSON.stringify(model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain("tiếng Việt");
    expect(prompt).not.toContain("tool-hack");
  });

  it("applies the planning admission: 429 after 8 requests per minute", async () => {
    const d = deps({ authorization: auth("same-user") });
    for (let i = 0; i < 8; i++) {
      const ok = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), d);
      expect(ok.status).toBe(200);
      await ok.text();
    }
    const limited = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), d);
    expect(limited.status).toBe(429);
  });

  it("holds an admission slot while streaming: 429 on the 4th concurrent stream", async () => {
    const d = deps();
    const open: Response[] = [];
    for (let i = 0; i < 3; i++) {
      const stalled = new MockLanguageModelV4({ doStream: async () => ({ stream: new ReadableStream({ start() { /* never ends */ } }) }) });
      open.push(await tripsageChatResponse(req({ messages: [userMessage("chào")] }), { ...d, authorization: auth(), model: async () => stalled }));
    }
    expect(open.map(r => r.status)).toEqual([200, 200, 200]);
    const fourth = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), { ...d, authorization: auth() });
    expect(fourth.status).toBe(429);
    await Promise.all(open.map(r => r.body?.cancel()));
  });

  it("maps a missing provider key to a Vietnamese 503 without secrets", async () => {
    const response = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), deps({ model: () => resolveTripsageChatModel({ apiKey: () => undefined }) }));
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("Dịch vụ AI");
  });

  it("never leaks provider failure details or the key in the stream", async () => {
    const failing = new MockLanguageModelV4({ doStream: async () => { throw new Error(`upstream rejected ${SECRET}`); } });
    const response = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), deps({ model: async () => failing }));
    const text = await response.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("upstream rejected");
  });
});

describe("Tripsage OpenAI provider", () => {
  it("forces store:false, sets no output-token cap, never redirects, and sends the key only upstream", async () => {
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => new Response(`data: {"id":"1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }));
    const model = await resolveTripsageChatModel({ apiKey: () => SECRET, model: "gpt-test", fetcher: fetcher as unknown as typeof fetch });
    const response = await tripsageChatResponse(req({ messages: [userMessage("chào")] }), deps({ model: async () => model }));
    const text = await response.text();
    expect(text).not.toContain(SECRET);
    const [url, init] = fetcher.mock.calls[0]! as [unknown, RequestInit];
    // Responses API: gpt-6 models reject function tools on chat completions.
    expect(String(url)).toBe("https://api.openai.com/v1/responses");
    const payload = JSON.parse(init.body as string);
    expect(payload.store).toBe(false);
    expect(payload).not.toHaveProperty("max_output_tokens");
    expect(init.redirect).toBe("error");
    expect(JSON.stringify(init.headers)).toContain(SECRET);
  });

  it("never caps tokens and errors on an oversized response", async () => {
    const big = new Uint8Array(5 * 1024 * 1024);
    const inner = vi.fn(async () => new Response(big));
    const bounded = createBoundedOpenAiFetch(inner as unknown as typeof fetch);
    const response = await bounded("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ max_tokens: 99999 }) });
    // Newer OpenAI models reject the legacy `max_tokens`; the value is sent as `max_completion_tokens` only.
    const sent = JSON.parse((inner.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(sent.max_completion_tokens).toBe(99999);
    expect(sent).not.toHaveProperty("max_tokens");
    await expect(response.arrayBuffer()).rejects.toBeTruthy();
  });

  it("renames a small legacy max_tokens to max_completion_tokens and keeps an existing max_completion_tokens", async () => {
    const inner = vi.fn(async () => new Response("{}"));
    const bounded = createBoundedOpenAiFetch(inner as unknown as typeof fetch);
    await bounded("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ max_tokens: 123 }) });
    await bounded("https://api.openai.com/v1/chat/completions", { method: "POST", body: JSON.stringify({ max_completion_tokens: 456, max_tokens: 789 }) });
    const [first, second] = inner.mock.calls.map(call => JSON.parse((call as unknown as [unknown, RequestInit])[1].body as string));
    expect(first).toMatchObject({ max_completion_tokens: 123, store: false });
    expect(first).not.toHaveProperty("max_tokens");
    expect(second).toMatchObject({ max_completion_tokens: 456, store: false });
    expect(second).not.toHaveProperty("max_tokens");
  });
});

describe("first turn carrying trip data (form handoff)", () => {
  const tripInfo = { transport: "CAR", durationDays: 3, startDate: "2027-01-09", travelers: 4 };
  const clocks = { departureMinute: 390, returnDeadlineMinute: 1140, returnDepartureMinute: null };
  const searched = { origin: { label: "Cầu Giấy, Hà Nội", latitude: 21.0362, longitude: 105.7906, source: "GOOGLE_PLACES", confirmed: true }, ...clocks };
  const hub = { origin: { label: "Hà Nội (bến xe Mỹ Đình)", latitude: 21.0287, longitude: 105.7782, source: "MANUAL", confirmed: true }, ...clocks };

  async function turn(messages: unknown[], journey: unknown, formHandoff = true) {
    const saved: { type: string; data?: unknown }[] = [];
    const conversations = () => ({
      recordUserMessage: async () => ({ status: "SUCCESS", replayed: false, data: { conversationId: "c-form", title: "Lịch", messageId: "m-u" } }),
      recordAssistantMessage: async (input: { parts: { type: string }[] }) => {
        saved.push(...input.parts);
        return { status: "SUCCESS", replayed: false, data: { conversationId: "c-form", messageId: "m-a" } };
      },
    });
    const response = await tripsageChatResponse(req({ messages, tripInfo, journey, ...(formHandoff ? { formHandoff } : {}) }), deps({ conversations }));
    expect(response.status).toBe(200);
    return { stream: await response.text(), saved };
  }

  it("returns the trip data to the browser and saves it, so later turns and reloads keep it", async () => {
    const { stream, saved } = await turn([userMessage("Lập giúp mình lịch trình Hà Giang 3 ngày bằng ô tô.")], hub);
    expect(stream).toContain('"type":"data-trip-info"');
    expect(stream).toContain('"type":"data-journey"');
    expect(saved.find(part => part.type === "data-trip-info")?.data).toEqual({ tripInfo });
    expect(saved.some(part => part.type === "data-journey")).toBe(true);
  });

  it("keeps a searched origin in the open chat but never stores its coordinates (ADR-43)", async () => {
    const { stream, saved } = await turn([userMessage("Lập giúp mình lịch trình Hà Giang.")], searched);
    expect(stream).toContain("Cầu Giấy, Hà Nội");
    expect(saved.some(part => part.type === "data-journey")).toBe(false);
    expect(JSON.stringify(saved)).not.toContain("105.7906");
  });

  // The browser opens one message per id it sees, so data written before `start` becomes a second bubble.
  it("puts the trip data inside the reply message, not ahead of it", async () => {
    const { stream } = await turn([userMessage("Lập giúp mình lịch trình Hà Giang.")], hub);
    const types = stream.split(String.fromCharCode(10)).filter(line => line.startsWith("data: {")).map(line => (JSON.parse(line.slice(6)) as { type: string }).type);
    expect(types.indexOf("start")).toBeGreaterThanOrEqual(0);
    for (const type of ["data-trip-info", "data-journey"]) expect(types.indexOf(type)).toBeGreaterThan(types.indexOf("start"));
  });

  it("leaves an ordinary chat turn as it was", async () => {
    const { stream, saved } = await turn([userMessage("Xin chào")], hub, false);
    expect(stream).not.toContain('"type":"data-trip-info"');
    expect(saved.some(part => part.type === "data-trip-info" || part.type === "data-journey")).toBe(false);
  });

  it("does not repeat the trip data once the conversation has an assistant reply", async () => {
    const reply = { id: "a1", role: "assistant", parts: [{ type: "text", text: "Chào bạn" }] };
    const { stream } = await turn([userMessage("Xin chào"), reply, { ...userMessage("Giãn ngày 2"), id: "m2" }], hub);
    expect(stream).not.toContain('"type":"data-trip-info"');
  });
});
