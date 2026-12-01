import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { AuthorizationDependencies } from "../../server/authorization/guard";
import { createPlanningAdmission } from "../assistant-planning/planning-admission";
import { plannerResultSchema } from "../trip-planner/planner-contract";
import { fixtureRoutes, planningCandidate, planningNow } from "../../test/planning-fixtures";
import { haGiangCityHubOrigin, tripJourneySchema } from "../trip-origin/trip-origin-contract";
import { ORIGIN_FIXTURES } from "../trip-origin/trip-origin-fixtures";
import { toSaveProposal } from "../trip-save/trip-save-adapter";
import { isProposalOutdated, readConversationState } from "../../components/tripsage-chat/tripsage-conversation-state";
import { accessLegPartSchema } from "./tripsage-access-leg";
import { originCandidatesPartSchema, resolveEffectiveJourney, tripInfoSchema } from "./tripsage-chat-context";
import { TRIP_INFO_FIXTURE } from "./tripsage-chat-fixtures";
import { tripsageChatResponse, type TripsageChatHttpDependencies } from "./tripsage-chat-http";
import { chatSavePlan } from "./tripsage-chat-save";
import { buildTripsageContext } from "./tripsage-chat-service";
import { missingTripInfo, type OriginLookup, type TripsagePlanningDeps } from "./tripsage-chat-tools";
import type { SignedOriginCandidate } from "./tripsage-chat-origin";

const SECRET = "test-63b-hmac-secret-at-least-32-characters";
const USER_ID = "journey-63b-owner";
const auth = (userId = USER_ID) => ({
  database: { user: { findUnique: async () => ({ id: userId, role: "TRAVELER", status: "ACTIVE" }) } },
  resolveSession: async () => ({ user: { id: userId } }),
}) as unknown as AuthorizationDependencies;

const usage = {
  inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
};
type Step = { tool: string; input: unknown } | { text: string };

function scripted(steps: Step[]) {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[Math.min(call++, steps.length - 1)]!;
      const chunks = "tool" in step
        ? [
            { type: "tool-call", toolCallId: `c${call}`, toolName: step.tool, input: JSON.stringify(step.input) },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
          ]
        : [
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: step.text },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
          ];
      return { stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...chunks] as never[] }) };
    },
  });
}

const CAU_GIAY: SignedOriginCandidate = {
  id: "oc-1-1",
  label: "Quận Cầu Giấy, Hà Nội",
  latitude: 21.0362,
  longitude: 105.7906,
  source: "GOOGLE_PLACES",
};

const parts = (sse: string) =>
  sse
    .split("\n")
    .filter(line => line.startsWith("data: {"))
    .map(line => JSON.parse(line.slice(6)) as { type: string; data?: unknown });

async function runChat(
  text: string,
  steps: Step[],
  body: Record<string, unknown> = {},
  over: Partial<TripsageChatHttpDependencies> = {},
) {
  const planning: () => TripsagePlanningDeps = () => ({
    candidates: async () => [planningCandidate("a", 120), planningCandidate("b", 120)],
    routes: {
      route: fixtureRoutes.route,
      coordinateRoute: async () => ({
        status: "VERIFIED",
        reason: null,
        durationSeconds: 3600,
        distanceMeters: 50_000,
        provider: "STADIA_MAPS",
      }),
    },
    now: () => planningNow,
  });

  const response = await tripsageChatResponse(
    new Request("https://app.test/api/ai/chat", {
      method: "POST",
      headers: { origin: "https://app.test", "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }],
        tripInfo: TRIP_INFO_FIXTURE,
        ...body,
      }),
    }),
    {
      authorization: auth(),
      model: async () => scripted(steps),
      env: { TRIPSAGE_CHAT_ENABLED: "true" },
      admit: createPlanningAdmission(),
      planning,
      originSecret: () => SECRET,
      now: () => planningNow,
      ...over,
    },
  );
  return { response, sse: await response.text() };
}

describe("JOURNEY-63B — Assistant system-scheduled journeys", () => {
  it("never asks for departure or return clocks in missingTripInfo", () => {
    const emptyFields = missingTripInfo({}, null).map(item => item.field);
    expect(emptyFields).toEqual(["transport", "durationDays", "startDate", "interests", "origin"]);

    const withConfirmedOrigin = missingTripInfo(TRIP_INFO_FIXTURE, {
      origin: ORIGIN_FIXTURES.confirmed,
      departureMinute: null,
      returnDepartureMinute: null,
    });
    expect(withConfirmedOrigin).toEqual([]);
  });

  it("plans default COACH itinerary from Cầu Giấy via TP Hà Giang hub + access leg and is immediately save-ready", async () => {
    const originSearch: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        {
          label: CAU_GIAY.label,
          latitude: CAU_GIAY.latitude,
          longitude: CAU_GIAY.longitude,
          source: "GOOGLE_PLACES" as const,
          confirmed: false as const,
        },
      ],
    }));

    const { response, sse } = await runChat(
      "Mình đi 1 ngày bằng ô tô từ Quận Cầu Giấy, Hà Nội vào 2026-11-02",
      [
        { tool: "findOrigin", input: { query: "Quận Cầu Giấy, Hà Nội" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Đã lên lịch đi xe khách giường nằm lên TP Hà Giang." },
      ],
      {},
      { originSearch: () => originSearch },
    );

    expect(response.status).toBe(200);
    const streamed = parts(sse);
    const itineraryRaw = streamed.find(p => p.type === "data-itinerary")?.data;
    const accessLegRaw = streamed.find(p => p.type === "data-access-leg")?.data;
    const tripInfoRaw = (streamed.find(p => p.type === "data-trip-info")?.data as { tripInfo?: unknown } | undefined)?.tripInfo;

    const itinerary = plannerResultSchema.parse(itineraryRaw);
    expect(itinerary.eligibleForFinalConfirmation).toBe(true);
    expect(itinerary.requirement.journey?.wayToHaGiang).toBe("COACH");
    expect(itinerary.requirement.journey?.origin?.label).toBe(haGiangCityHubOrigin().label);
    expect(itinerary.requirement.journey?.departureMinute).not.toBeNull();

    const accessLeg = accessLegPartSchema.parse(accessLegRaw);
    expect(accessLeg.hubName).toBe(haGiangCityHubOrigin().label);
    expect(accessLeg.outbound[0]?.mode).toBe("SLEEPER_BUS");

    const updatedInfo = tripInfoSchema.parse(tripInfoRaw);
    expect(updatedInfo.tripStartDate).toBe("2026-11-02");

    expect(toSaveProposal(itinerary)).not.toBeNull();
    expect(chatSavePlan(itinerary)?.proposal.journey?.wayToHaGiang).toBe("COACH");
  });

  it("switches to OWN_VEHICLE from home origin, clears sleeper-coach leg, and appends RETURN_ONLY 07:00 day when return crosses midnight", async () => {
    const longDrivePlanning: () => TripsagePlanningDeps = () => ({
      candidates: async () => [planningCandidate("a", 120)],
      routes: {
        route: fixtureRoutes.route,
        coordinateRoute: async () => ({
          status: "VERIFIED",
          reason: null,
          durationSeconds: 8 * 3600,
          distanceMeters: 280_000,
          provider: "STADIA_MAPS",
        }),
      },
      now: () => planningNow,
    });

    const coachLeg = accessLegPartSchema.parse({
      id: "auto-coach-1",
      hubName: "TP Hà Giang",
      homeCity: CAU_GIAY.label,
      travelers: 2,
      outbound: [
        {
          mode: "SLEEPER_BUS",
          from: CAU_GIAY.label,
          to: "TP Hà Giang",
          departTime: "21:00",
          durationMinutes: 450,
          priceVndPerPerson: 325_000,
          priceSource: "ESTIMATE",
        },
      ],
      return: [
        {
          mode: "SLEEPER_BUS",
          from: "TP Hà Giang",
          to: CAU_GIAY.label,
          departTime: "19:30",
          durationMinutes: 420,
          priceVndPerPerson: 325_000,
          priceSource: "ESTIMATE",
        },
      ],
      outboundMinutes: 450,
      returnMinutes: 420,
      totalVnd: 1_300_000,
    });

    const { response, sse } = await runChat(
      "Đổi sang tự lái ô tô thẳng từ Cầu Giấy luôn",
      [
        { tool: "recordTripInfo", input: { wayToHaGiang: "OWN_VEHICLE", mustIncludeDestinationIds: ["a"] } },
        { tool: "proposeItinerary", input: { selection: { days: [["a"]] } } },
        { text: "Đã chuyển sang tự lái từ Cầu Giấy và tách sáng hôm sau chạy về." },
      ],
      {
        tripInfo: { ...TRIP_INFO_FIXTURE, wayToHaGiang: "COACH" },
        journey: {
          origin: {
            label: CAU_GIAY.label,
            latitude: CAU_GIAY.latitude,
            longitude: CAU_GIAY.longitude,
            source: CAU_GIAY.source,
            confirmed: true,
          },
          departureMinute: 420,
          returnDepartureMinute: null,
          wayToHaGiang: "COACH",
        },
        accessLeg: coachLeg,
      },
      { planning: longDrivePlanning },
    );

    expect(response.status).toBe(200);
    const streamed = parts(sse);
    const itinerary = plannerResultSchema.parse(streamed.find(p => p.type === "data-itinerary")?.data);
    expect(itinerary.requirement.journey?.wayToHaGiang).toBe("OWN_VEHICLE");
    expect(itinerary.requirement.journey?.origin?.label).toBe(CAU_GIAY.label);
    expect(itinerary.days).toHaveLength(2);
    expect(itinerary.days[1]?.journeyDayKind).toBe("RETURN_ONLY");
    expect(itinerary.days[1]?.stops).toEqual([]);
    expect(itinerary.requirement.journey?.returnDepartureMinute).toBe(420);
    expect(itinerary.checks.some(c => c.issues.some(i => i.code === "OVERNIGHT_DRIVING_UNSUPPORTED"))).toBe(false);

    // Multi-turn state drops the auto sleeper-bus access leg when OWN_VEHICLE itinerary lands.
    const state = readConversationState(
      [
        { id: "a1", role: "assistant", parts: [{ type: "data-access-leg", data: coachLeg }] },
        { id: "a2", role: "assistant", parts: [{ type: "data-itinerary", data: itinerary }] },
      ],
      value => plannerResultSchema.safeParse(value).success,
    );
    expect(state.accessLeg).toBeNull();
  });

  it("keeps legacy saved conversations with explicit user clocks readable", () => {
    const parsedInfo = tripInfoSchema.safeParse({
      transport: "CAR",
      durationDays: 2,
      startDate: "2026-12-01",
      departureMinute: 390,
      returnDeadlineMinute: 1080,
    });
    expect(parsedInfo.success).toBe(true);
    if (!parsedInfo.success) return;
    expect(parsedInfo.data.departureMinute).toBe(390);

    const parsedJourney = tripJourneySchema.safeParse({
      origin: ORIGIN_FIXTURES.confirmed,
      departureMinute: 390,
      returnDepartureMinute: null,
      returnDeadlineMinute: 1080,
    });
    expect(parsedJourney.success).toBe(true);
    if (!parsedJourney.success) return;

    const effective = resolveEffectiveJourney(parsedJourney.data, parsedInfo.data);
    expect(effective?.departureMinute).toBe(390);
    expect(effective?.returnDepartureMinute).toBe(390);

    const contextText = buildTripsageContext({
      now: planningNow,
      journey: parsedJourney.data,
      tripInfo: parsedInfo.data,
    });
    expect(contextText).toContain("giờ khởi hành (dữ liệu cũ): 06:30");
  });

  it("allows Cầu Giấy + COACH matching TP Hà Giang hub proposal in isProposalOutdated, and flags stale when switching wayToHaGiang", async () => {
    const originSearch: OriginLookup = vi.fn(async () => ({
      status: "RESULTS" as const,
      cached: false,
      results: [
        {
          label: CAU_GIAY.label,
          latitude: CAU_GIAY.latitude,
          longitude: CAU_GIAY.longitude,
          source: "GOOGLE_PLACES" as const,
          confirmed: false as const,
        },
      ],
    }));

    const turn1 = await runChat(
      "Tìm Cầu Giấy",
      [{ tool: "findOrigin", input: { query: "Quận Cầu Giấy, Hà Nội" } }, { text: "Đúng không?" }],
      {},
      { originSearch: () => originSearch },
    );
    const token = originCandidatesPartSchema.parse(
      parts(turn1.sse).find(p => p.type === "data-origin-candidates")!.data,
    ).token;

    const turn2 = await runChat(
      "Đúng",
      [
        { tool: "confirmOrigin", input: { candidateId: "oc-1-1" } },
        { tool: "proposeItinerary", input: { selection: { days: [["a", "b"]] } } },
        { text: "Xong." },
      ],
      { originCandidatesToken: token },
    );
    expect(turn2.response.status).toBe(200);
    const coachProposal = plannerResultSchema.parse(parts(turn2.sse).find(p => p.type === "data-itinerary")?.data);

    const homeJourney = tripJourneySchema.parse({
      origin: {
        label: CAU_GIAY.label,
        latitude: CAU_GIAY.latitude,
        longitude: CAU_GIAY.longitude,
        source: CAU_GIAY.source,
        confirmed: true,
      },
      departureMinute: null,
      returnDepartureMinute: null,
      wayToHaGiang: "COACH",
    });

    expect(
      isProposalOutdated({
        proposal: coachProposal,
        tripInfo: { ...TRIP_INFO_FIXTURE, wayToHaGiang: "COACH" },
        journey: homeJourney,
      }),
    ).toBe(false);

    expect(
      isProposalOutdated({
        proposal: coachProposal,
        tripInfo: { ...TRIP_INFO_FIXTURE, wayToHaGiang: "OWN_VEHICLE" },
        journey: { ...homeJourney, wayToHaGiang: "OWN_VEHICLE" },
      }),
    ).toBe(true);
  });
});
