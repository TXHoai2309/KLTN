import type { Database } from "@KLTN/db";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsagePlanPanel } from "@/components/tripsage-chat/tripsage-plan-panel";
import { COMPLETE_JOURNEY_FIXTURE } from "../trip-origin/trip-origin-fixtures";
import { tripSaveRequestSchema } from "../trip-save/trip-save-contract";
import { saveTrip } from "../trip-save/trip-save-service";
import { changesItinerary } from "./tripsage-chat-context";
import { readConversationState } from "./tripsage-conversation-state";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 05 (ADR-59 §7): a plan is stale once bus clocks, party or rooms change in a later message without a new plan. */
const bus = (depart: string) => ({
  hubName: "TP Hà Giang", homeCity: "Hà Nội", travelers: 3, outboundMinutes: 390, returnMinutes: 390, totalVnd: 1_950_000,
  outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", departTime: depart, durationMinutes: 390, priceVndPerPerson: 325_000 }],
  return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", departTime: "13:30", durationMinutes: 390, priceVndPerPerson: 325_000 }],
});
const isItinerary = (data: unknown) => Boolean((data as { proposalId?: unknown } | null)?.proposalId);
const itin = { type: "data-itinerary", data: { proposalId: "p1", days: [{}, {}, {}] } };
const msg = (id: string, parts: { type: string; data?: unknown }[]) => ({ id, role: "assistant", parts });

describe("stale itinerary flag (ticket 05)", () => {
  it("turns on when the bus changes from 21:00 to 03:30 in a later turn and off after a new plan", () => {
    const first = [msg("a1", [{ type: "data-access-leg", data: bus("21:00") }, itin])];
    expect(readConversationState(first, isItinerary).itineraryStale).toBe(false);
    const changed = [...first, msg("a2", [{ type: "data-access-leg", data: bus("03:30") }])];
    expect(readConversationState(changed, isItinerary).itineraryStale).toBe(true);
    const replanned = [...changed, msg("a3", [{ ...itin, data: { proposalId: "p2", days: [{}, {}, {}] } }])];
    expect(readConversationState(replanned, isItinerary).itineraryStale).toBe(false);
  });

  it("ignores a price-only change of the same bus", () => {
    const priced = { ...bus("21:00"), totalVnd: 2_100_000 };
    const state = readConversationState([msg("a1", [{ type: "data-access-leg", data: bus("21:00") }, itin]), msg("a2", [{ type: "data-access-leg", data: priced }])], isItinerary);
    expect(state.itineraryStale).toBe(false);
  });

  it("treats party and room plan changes as plan-affecting", () => {
    const base = { travelers: 3, party: { adults: 2, children: [{ ageAssumed: true as const }] }, roomPlan: { rooms: 2 } };
    expect(changesItinerary(base, { ...base, party: { adults: 2, children: [{ age: 4 }] } })).toBe(true);
    expect(changesItinerary(base, { ...base, roomPlan: { rooms: 1 } })).toBe(true);
    expect(changesItinerary(base, { ...base })).toBe(false);
  });
});

describe("server refuses to save a stale plan (ticket 05)", () => {
  it("rejects with ITINERARY_STALE before writing anything", async () => {
    let created = 0;
    const database = {
      user: { findUnique: async () => ({ id: "actor", role: "TRAVELER" }) },
      idempotencyRecord: { findUnique: async () => null },
      $transaction: async () => { created += 1; },
    };
    const request = tripSaveRequestSchema.parse({ confirm: true, conversationId: "conv-1", proposal: {
      startDate: "2026-12-05", durationDays: 1, transport: "CAR", journey: COMPLETE_JOURNEY_FIXTURE,
      days: [{ dayIndex: 1, visits: [{ destinationId: "a", startMinute: 480, plannedDurationMinutes: 60, order: 1 }] }],
    } });
    const seen: string[] = [];
    await expect(saveTrip(new Headers(), request, "stale-key", {
      database: database as unknown as Database,
      resolveSession: async () => ({ user: { id: "actor", role: "TRAVELER" } }),
      getRoute: async () => ({ kind: "ok", durationSeconds: 0 }) as never,
      conversationItineraryStale: async (userId, conversationId) => { seen.push(`${userId}:${conversationId}`); return true; },
    }, new Date("2026-11-29T00:00:00Z"))).rejects.toMatchObject({ code: "ITINERARY_STALE" });
    expect(seen).toEqual(["actor:conv-1"]);
    expect(created).toBe(0);
  });
});

describe("panel state B (ticket 05)", () => {
  it("shows 'Lịch cần cập nhật' as status, hides totals and checks, keeps Save locked", async () => {
    const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
    const html = renderToStaticMarkup(createElement(TripsagePlanPanel, {
      proposal: run.plan!, cost: run.cost, accessLeg: run.accessLeg, tripInfo: run.tripInfo, suggestions: [], chosenLodgings: {}, pinnedItems: [],
      drawerOpen: false, isOutdated: true, onCloseDrawer: () => {}, onToggleChosenLodging: () => {}, onRequestMeals: () => {}, onAskAccess: () => {},
      onSelectSavingsOption: () => {}, onSaved: () => {}, onSaveStateChange: () => {},
    }));
    expect(html).toContain("Lịch cần cập nhật");
    expect(html).toMatch(/role="status"[^>]*data-testid="plan-panel-outdated"/u);
    expect(html).toContain("Cập nhật lịch");
    expect(html).toContain("Chi phí · chờ cập nhật");
    expect(html).toContain("Kiểm tra · chờ");
    expect(html).not.toMatch(/Kiểm tra \d+\/\d+/u);
  });
});
