import { describe, expect, it, vi } from "vitest";
import { weekdays } from "../destination/destination-contract";
import { candidate, fakeRoutes } from "../trip-planner/__fixtures__/planner-fixtures";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import { COMPLETE_JOURNEY_FIXTURE } from "../trip-origin/trip-origin-fixtures";
import { readPinnedItems, shareablePins } from "../trip-save/trip-pin-contract";
import { tripSaveRequestSchema } from "../trip-save/trip-save-contract";
import type { ReferenceSuggestionItem } from "./reference-itinerary-suggestions";

// TEST ONLY: synthetic places and itinerary rows (REF-06, spec S8 + ADR-64).
const saveTrip = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ status: "SUCCESS", data: { tripId: "trip-1" } })));
vi.mock("../trip-save/trip-save-service", () => ({ saveTrip }));
// Fake route provider that always passes coordinates so system scheduler runs deterministically.
vi.mock("./reference-itinerary-plan", async importOriginal => {
  const actual = await importOriginal<typeof import("./reference-itinerary-plan")>();
  return {
    ...actual,
    planReferenceItinerary: vi.fn(async (source: Parameters<typeof actual.planReferenceItinerary>[0], options: Parameters<typeof actual.planReferenceItinerary>[1], deps: Parameters<typeof actual.planReferenceItinerary>[2]) => {
      const plan = await actual.planReferenceItinerary(source, options, {
        ...deps,
        routes: {
          ...deps.routes,
          coordinateRoute: async () => ({
            status: "VERIFIED",
            reason: null,
            // 360m (~6h) when driving own vehicle from Hà Nội -> triggers OUTBOUND_ONLY travel day (dayOffset = 1).
            durationSeconds: options.wayToHaGiang === "OWN_VEHICLE" ? 360 * 60 : 45 * 60,
            distanceMeters: 20_000,
            provider: "GOOGLE_MAPS",
          }),
        },
      });
      return { ...plan, passes: true };
    }),
  };
});
// vitest runs files with `isolate: false`: drop modules other files already loaded so the mocks above apply.
vi.resetModules();
const { copyReferenceToTrip } = await import("./reference-itinerary-service");
const { referenceSaveExtras } = await import("./reference-itinerary-extras");
const { estimateReferenceCost } = await import("./reference-itinerary-cost");

const open = weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 420, closesAtMinute: 1080 }] }));
const places: PlannerCandidate[] = [candidate("lung-cu", { name: "Cột cờ Lũng Cú", openingDays: open }), candidate("lo-lo", { name: "Lô Lô Chải", openingDays: open })];
const destination = (name: string) => ({ name, area: "Đồng Văn", visibility: "VISIBLE", deletedAt: null, suggestedDurationMinutes: 60, media: [], latitude: 23.36, longitude: 105.31, isOutdoor: true, bestMonths: [], isMountainPass: false, ticketPrice: "30.000 đ" });
const updatedAt = new Date("2026-11-30T00:00:00Z");
const record = {
  id: "ref-1", slug: "cuc-bac-lung-cu-2-ngay", title: "Cực Bắc", summary: "Thử.", durationDays: 2, transports: ["MOTORCYCLE", "CAR"], themes: ["FAMOUS"], pace: "MODERATE",
  bestMonths: [], sourceNote: null, reviewedAt: null, visibility: "VISIBLE", publishedAt: updatedAt, publishedValidation: null, updatedAt, deletedAt: null,
  days: [
    { dayIndex: 1, overnightTown: "Lũng Cú", note: null, startMinute: null, endMinute: null, stops: [{ order: 1, destinationId: "lung-cu", plannedDurationMinutes: null, destination: destination("Cột cờ Lũng Cú") }] },
    { dayIndex: 2, overnightTown: null, note: null, startMinute: null, endMinute: null, stops: [{ order: 1, destinationId: "lo-lo", plannedDurationMinutes: null, destination: destination("Lô Lô Chải") }] },
  ],
};
const cached: ReferenceSuggestionItem[] = [
  { day: 1, slot: "lunch", kind: "MEAL", placeId: "p-lunch", name: "Quán trưa", distanceKm: 0.5 },
  { day: 1, slot: "visit-1", kind: "ACTIVITY", placeId: "p-near", name: "Điểm gần", distanceKm: 1.1 },
  { day: 1, slot: "overnight", kind: "EVENING", placeId: "p-dinner", name: "Quán tối", distanceKm: 0.8 },
];
const deps = (fuel: number) => ({
  database: {
    user: { findUnique: vi.fn(async () => ({ id: "traveler-1", role: "TRAVELER", status: "ACTIVE" })) },
    referenceItinerary: { findFirst: vi.fn(async () => record) },
    referenceItinerarySuggestionCache: { findUnique: vi.fn(async () => ({ version: updatedAt.toISOString(), payload: { items: cached } })) },
  } as never,
  resolveSession: async () => ({ user: { id: "traveler-1" } }) as never,
  plan: { candidates: async (ids: readonly string[]) => places.filter(place => ids.includes(place.id)), routes: fakeRoutes },
  tripSave: {} as never,
  fuelPrice: async () => ({ vndPerLiter: fuel, source: "Petrolimex vùng 2" }),
  now: () => new Date("2026-12-01T03:00:00Z"),
});
const body = { startDate: "2026-12-10", transport: "CAR", wayToHaGiang: "OWN_VEHICLE" as const, origin: COMPLETE_JOURNEY_FIXTURE.origin!, travelers: 30 };

describe("REF-06 + ADR-64: saving a suggested trip carries its cost, access leg (when coach) and suggestions", () => {
  it("pins the cost for the real group and date, pins lunch places and keeps nearby and evening places, never lodging", async () => {
    saveTrip.mockClear();
    await copyReferenceToTrip(new Headers(), "cuc-bac-lung-cu-2-ngay", body, "key-1", deps(20_000));
    const [, request, key, , , options] = saveTrip.mock.calls[0]! as [unknown, { pinnedItems: unknown[]; nearbySuggestions: unknown[]; proposal: unknown }, string, unknown, unknown, { idempotencyInput: unknown; sourceReference: { id: string } }];
    expect(key).toBe("key-1");
    const parsed = tripSaveRequestSchema.parse(request);
    const pins = parsed.pinnedItems!;
    const cost = pins.find(pin => pin.kind === "COST")!;
    expect(cost.kind === "COST" && cost.cost.travelers).toBe(30);
    expect(cost.kind === "COST" && cost.cost.lines.find(line => line.label === "Xăng")!.basis).toContain("× 3 xe");
    // Far own-vehicle added an outbound travel day first: suggested day 1 is trip day 2.
    expect(pins.filter(pin => pin.kind === "MEAL")).toEqual([{ kind: "MEAL", placeId: "p-lunch", name: "Quán trưa", slotId: "d2-lunch", distanceKm: 0.5 }]);
    expect(parsed.nearbySuggestions).toEqual([
      { slotId: "d2-visit-1", kind: "ACTIVITY", placeId: "p-near", name: "Điểm gần", distanceKm: 1.1 },
      { slotId: "d2-overnight", kind: "EVENING", placeId: "p-dinner", name: "Quán tối", distanceKm: 0.8 },
    ]);
    expect(pins.some(pin => pin.kind === "HOTEL")).toBe(false);
    expect(pins.some(pin => pin.kind === "ACCESS")).toBe(false);
    expect(options.sourceReference.id).toBe("ref-1");
    // Read back: the stored pin payloads pass the read contract unchanged.
    expect(readPinnedItems(pins.map(payload => ({ payload: JSON.parse(JSON.stringify(payload)) })))).toEqual(pins);
  });

  it("COACH save pins owner-only ACCESS coach leg alongside COST and MEAL pins, and keeps companion shares free of home origin", async () => {
    saveTrip.mockClear();
    const coachBody = { startDate: "2026-12-10", transport: "MOTORCYCLE", wayToHaGiang: "COACH" as const, origin: COMPLETE_JOURNEY_FIXTURE.origin!, travelers: 2 };
    await copyReferenceToTrip(new Headers(), "cuc-bac-lung-cu-2-ngay", coachBody, "key-coach", deps(20_000));
    const [, request] = saveTrip.mock.calls[0]! as [unknown, { pinnedItems: unknown[]; proposal: { journey?: { origin?: { label?: string } | null; wayToHaGiang?: string } } }];
    expect(request.proposal.journey?.origin?.label).toContain("TP Hà Giang");
    expect(request.proposal.journey?.wayToHaGiang).toBe("COACH");
    const pins = tripSaveRequestSchema.parse(request).pinnedItems!;
    const accessPin = pins.find(p => p.kind === "ACCESS");
    expect(accessPin && accessPin.kind === "ACCESS" && accessPin.leg.homeCity).toBe("Hà Nội");
    expect(shareablePins(pins).some(p => (p as { kind: string }).kind === "ACCESS")).toBe(false);
    expect(pins.filter(p => p.kind === "MEAL")).toEqual([{ kind: "MEAL", placeId: "p-lunch", name: "Quán trưa", slotId: "d1-lunch", distanceKm: 0.5 }]);
  });

  it("binds the idempotency key to the traveler's payload, so a retry with the same key and body is the same write", async () => {
    saveTrip.mockClear();
    await copyReferenceToTrip(new Headers(), "cuc-bac-lung-cu-2-ngay", body, "key-2", deps(20_000));
    // The fuel price moved between the two attempts: the computed request differs, the idempotency input does not.
    await copyReferenceToTrip(new Headers(), "cuc-bac-lung-cu-2-ngay", body, "key-2", deps(21_000));
    const [first, second] = saveTrip.mock.calls as unknown as [unknown, { pinnedItems: unknown }, string, unknown, unknown, { idempotencyInput: unknown }][];
    expect(first[1].pinnedItems).not.toEqual(second[1].pinnedItems);
    expect(first[5].idempotencyInput).toEqual(second[5].idempotencyInput);
    expect(first[5].idempotencyInput).toMatchObject({ operation: "reference-itinerary:copy", slug: "cuc-bac-lung-cu-2-ngay", input: { travelers: 30 } });
    // A different group size is a different payload.
    await copyReferenceToTrip(new Headers(), "cuc-bac-lung-cu-2-ngay", { ...body, travelers: 4 }, "key-3", deps(20_000));
    expect((saveTrip.mock.calls[2] as unknown as [unknown, unknown, unknown, unknown, unknown, { idempotencyInput: unknown }])[5].idempotencyInput).not.toEqual(first[5].idempotencyInput);
  });

  it("drops suggestions outside the trip's days and keeps within the pin limit", () => {
    const basis = { transport: "MOTORCYCLE" as const, startDate: "2026-12-10", durationDays: 1, tripStartDate: "2026-12-10", tripEndDate: "2026-12-10", distanceKm: 10, stopTickets: [] };
    const many = Array.from({ length: 40 }, (_, i): ReferenceSuggestionItem => ({ day: 1, slot: "lunch", kind: "MEAL", placeId: `m${i}`, name: `Quán ${i}`, distanceKm: 1 }));
    const extras = referenceSaveExtras({ cost: estimateReferenceCost(basis, 2), suggestions: [...many, { day: 5, slot: "visit-1", kind: "ACTIVITY", placeId: "far", name: "Ngoài lịch", distanceKm: 1 }], dayOffset: 0, tripDays: 1 });
    expect(extras.pinnedItems).toHaveLength(24);
    expect(extras.nearbySuggestions).toEqual([]);
  });
});
