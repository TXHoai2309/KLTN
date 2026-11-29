import { describe, expect, it } from "vitest";
import { tripSaveRequestSchema } from "../trip-save/trip-save-contract";
import { createChatSaveController } from "./tripsage-chat-save";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 11 (ADR-59 §5): soft blocks are saved with the trip, deterministically, and never change the checks. */
const persona = PERSONA_CASES.find(p => p.id === "06a4bbcf")!;
const proposal = { startDate: "2026-12-04", durationDays: 1, transport: "CAR", days: [{ dayIndex: 1, visits: [{ destinationId: "a", startMinute: 480, plannedDurationMinutes: 60, order: 1 }] }] };

describe("soft blocks saved with the trip (ticket 11)", () => {
  it("the save request keeps valid soft blocks in order and drops malformed ones without failing", () => {
    const parsed = tripSaveRequestSchema.parse({ confirm: true, proposal, softBlocks: [
      { dayIndex: 1, kind: "MEAL", title: "Ăn trưa", minutes: 60, afterVisit: 1 },
      { dayIndex: 1, kind: "TELEPORT", title: "x", minutes: 10, afterVisit: 0 },
      { dayIndex: 1, kind: "REST", title: "Nghỉ trưa", minutes: 45, afterVisit: 1, placeId: "ChIJabc" },
      { dayIndex: 1, kind: "FREE", title: "Dạo phố", minutes: 60, afterVisit: 1, note: "nếu còn sức" },
    ] });
    expect(parsed.softBlocks?.map(b => b.title)).toEqual(["Ăn trưa", "Nghỉ trưa", "Dạo phố"]);
  });

  it("the chat Save sends the plan's soft blocks with the same payload and key on retry after UNKNOWN", async () => {
    const run = await runPersona(persona);
    const bodies: { body: string; key: string }[] = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      bodies.push({ body: String(init.body), key: (init.headers as Record<string, string>)["Idempotency-Key"]! });
      throw new Error("network");
    }) as unknown as typeof fetch;
    const controller = createChatSaveController({ fetcher });
    // ADR-62: the server planner emits no day design, so the test supplies one to exercise the save path.
    const dayDesigns = [{ day: 1, softBlocks: [
      { kind: "MEAL" as const, title: "Ăn trưa", minutes: 60, afterVisit: 1 },
      { kind: "REST" as const, title: "Nghỉ trưa", minutes: 45, afterVisit: 1 },
      { kind: "FREE" as const, title: "Dạo phố", minutes: 60, afterVisit: 2 },
    ] }];
    const plan = { ...run.plan!, dayDesigns, checks: run.plan!.checks.map(c => ({ ...c, status: "PASS" as const, issues: [] })), status: "PROPOSAL_READY" as const, eligibleForFinalConfirmation: true };
    expect((await controller.save(plan)).state).toBe("unknown");
    await controller.save(plan);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual(bodies[1]);
    const sent = JSON.parse(bodies[0]!.body) as { softBlocks: { dayIndex: number; kind: string }[] };
    expect(sent.softBlocks.length).toBeGreaterThanOrEqual(3);
    expect(sent.softBlocks.map(b => b.kind)).toEqual(expect.arrayContaining(["MEAL", "REST", "FREE"]));
    expect(tripSaveRequestSchema.safeParse(JSON.parse(bodies[0]!.body)).success).toBe(true);
  });

  it("soft blocks do not change the Validator result", async () => {
    const withDesign = await runPersona(persona);
    const withoutDesign = await runPersona({ ...persona, design: undefined, selection: withDesign.plan!.days.map(d => d.stops.map(s => s.destination.id)) });
    expect(withDesign.plan!.checks.map(c => [c.key, c.status])).toEqual(withoutDesign.plan!.checks.map(c => [c.key, c.status]));
  });
});
