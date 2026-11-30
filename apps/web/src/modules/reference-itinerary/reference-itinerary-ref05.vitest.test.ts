import { describe, expect, it, vi } from "vitest";
import { weekdays } from "../destination/destination-contract";
import { candidate, fakeRoutes } from "../trip-planner/__fixtures__/planner-fixtures";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlacesSearch } from "../tripsage-chat/tripsage-places";
import { planReferenceItinerary, type ReferencePlanSource } from "./reference-itinerary-plan";
import { referenceAdvisories, referenceCostBasis } from "./reference-itinerary-extras";
import { estimateReferenceCost, parseReferenceTravelers } from "./reference-itinerary-cost";
import { getReferenceSuggestions, readCachedReferenceSuggestions, SUGGESTION_CACHE_TTL_MS } from "./reference-itinerary-suggestions";
import type { ReferenceItineraryDto } from "./reference-itinerary-contract";

// TEST ONLY: synthetic places (REF-05, spec S5–S7, S9).
const open = (from: number, to: number) => weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: from, closesAtMinute: to }] }));
const places: PlannerCandidate[] = [
  candidate("view", { latitude: 23.2, longitude: 105.3, openingDays: open(300, 1110), suggestedDurationMinutes: 60, minimumDurationMinutes: 30, isOutdoor: true }),
  candidate("pass", { latitude: 23.24, longitude: 105.4, openingDays: open(300, 1320), suggestedDurationMinutes: 30, minimumDurationMinutes: 10, isOutdoor: true }),
  candidate("town", { latitude: 23.27, longitude: 105.36, openingDays: open(420, 1020), ticketPrice: "30.000 đ/người" }),
];
const deps = { candidates: async (ids: readonly string[]) => places.filter(place => ids.includes(place.id)), routes: fakeRoutes };
const facts = {
  view: { latitude: 23.2, longitude: 105.3, isOutdoor: true, bestMonths: [9, 10], isMountainPass: false, ticketPrice: null },
  pass: { latitude: 23.24, longitude: 105.4, isOutdoor: true, bestMonths: [], isMountainPass: true, ticketPrice: null },
  town: { latitude: 23.27, longitude: 105.36, isOutdoor: false, bestMonths: [], isMountainPass: false, ticketPrice: "30.000 đ/người" },
} as const;
const dto = {
  id: "ref-1", updatedAt: "2027-01-01T00:00:00.000Z", durationDays: 2,
  days: [
    { dayIndex: 1, stops: [{ destinationId: "town", name: "Phố", facts: facts.town }, { destinationId: "view", name: "Điểm ngắm", facts: facts.view }] },
    { dayIndex: 2, stops: [{ destinationId: "view", name: "Điểm ngắm", facts: facts.view }, { destinationId: "pass", name: "Đèo", facts: facts.pass }] },
  ],
} as unknown as ReferenceItineraryDto;
const source: ReferencePlanSource = {
  durationDays: 2, pace: "MODERATE",
  days: [
    { dayIndex: 1, startMinute: null, endMinute: null, stops: [{ destinationId: "town", plannedDurationMinutes: null }, { destinationId: "view", plannedDurationMinutes: null }] },
    { dayIndex: 2, startMinute: 300, endMinute: null, stops: [{ destinationId: "view", plannedDurationMinutes: 60 }, { destinationId: "pass", plannedDurationMinutes: 30 }] },
  ],
};

describe("REF-05 S7: advisories always show", () => {
  it("out-of-season, sun times and a before-sunrise note for an outdoor stop at 05:00", async () => {
    const plan = await planReferenceItinerary(source, { startDate: "2027-01-04", transport: "MOTORCYCLE" }, deps);
    const advisories = referenceAdvisories(dto, plan);
    expect(advisories.planning.some(item => item.kind === "OUT_OF_SEASON" && item.destinationId === "view" && item.month === 1)).toBe(true);
    expect(advisories.sunTimes.map(item => item.day)).toEqual([1, 2]);
    expect(advisories.sunTimes.every(item => item.sunriseMinute! > 300 && item.sunsetMinute! > 1000)).toBe(true);
    expect(advisories.sun.some(item => item.kind === "BEFORE_SUNRISE" && item.day === 2 && item.destinationId === "view")).toBe(true);
  });

  it("no note in season and in daylight", async () => {
    const plan = await planReferenceItinerary({ ...source, days: [source.days[0]!, { ...source.days[1]!, startMinute: null }] }, { startDate: "2027-09-06", transport: "MOTORCYCLE" }, deps);
    const advisories = referenceAdvisories(dto, plan);
    expect(advisories.planning).toEqual([]);
    expect(advisories.sun).toEqual([]);
  });
});

describe("REF-05 S5/S9: cost for any group size", () => {
  it("parses 1–99 only", () => {
    expect([1, "2", " 99 ", 0, 100, "1.5", "", "abc", 3.2].map(parseReferenceTravelers)).toEqual([1, 2, 99, null, null, null, null, null, null]);
  });

  it("the per-person average follows the group: shared bikes, rooms and cars; 30 by car is 3 cars", async () => {
    const plan = await planReferenceItinerary(source, { startDate: "2027-01-04", transport: "CAR" }, deps);
    const basis = referenceCostBasis(dto, plan);
    expect(basis.distanceKm).toBeGreaterThan(0);
    expect(basis.stopTickets).toEqual([{ name: "Phố", perPersonVnd: 30_000 }]);
    const one = estimateReferenceCost(basis, 1), four = estimateReferenceCost(basis, 4), thirty = estimateReferenceCost(basis, 30);
    expect(four.total / 4).toBeLessThan(one.total / 1);
    expect(thirty.lines.find(line => line.label === "Xăng")!.basis).toContain("× 3 xe");
    expect(thirty.lines.some(line => line.category === "lodging" && line.basis?.includes("15 phòng"))).toBe(true);
    expect(thirty.lines.find(line => line.category === "food")!.label).toBe("Ăn uống phổ thông");
    expect(thirty.travelers).toBe(30);
  });
});

describe("REF-05 S6: Places once per itinerary version, kept 7 days", () => {
  const fakeDb = () => {
    let row: { itineraryId: string; version: string; payload: unknown; fetchedAt: Date } | null = null;
    return {
      get row() { return row; },
      referenceItinerarySuggestionCache: {
        findUnique: vi.fn(async () => row),
        upsert: vi.fn(async ({ create, update }: { create: NonNullable<typeof row>; update: Omit<NonNullable<typeof row>, "itineraryId"> }) => { row = row ? { ...row, ...update } : create; return row; }),
      },
    };
  };
  const placesOk = (): PlacesSearch => vi.fn(async (_query: string, _signal?: AbortSignal, near?: { latitude: number; longitude: number }) => ({
    status: "RESULTS" as const,
    places: [{ placeId: `p-${near!.latitude.toFixed(3)}`, name: "Quán Thử", latitude: near!.latitude + 0.001, longitude: near!.longitude + 0.001 }],
  }));

  it("calls Places on the first view only while the cache is fresh, and again for a new version or after 7 days", async () => {
    const plan = await planReferenceItinerary(source, { startDate: "2027-01-04", transport: "MOTORCYCLE" }, deps);
    const db = fakeDb();
    const search = placesOk();
    let now = new Date("2027-01-01T00:00:00Z");
    const run = (itinerary = { id: "ref-1", updatedAt: "v1" }) => getReferenceSuggestions(itinerary, plan.days, { database: db as never, places: search, now: () => now });
    const first = await run();
    const calls = (search as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    expect(first.items.some(item => item.kind === "MEAL" && item.slot === "lunch")).toBe(true);
    expect(first.items.every(item => /^(visit-\d+|free|lunch|overnight)$/.test(item.slot))).toBe(true);
    now = new Date(now.getTime() + SUGGESTION_CACHE_TTL_MS - 60_000);
    const second = await run();
    expect((search as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    expect(second.items).toEqual(first.items);
    await run({ id: "ref-1", updatedAt: "v2" });
    expect((search as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(calls);
    expect(await readCachedReferenceSuggestions({ id: "ref-1", updatedAt: "v2" }, db as never)).toEqual(expect.any(Array));
    expect(await readCachedReferenceSuggestions({ id: "ref-1", updatedAt: "v1" }, db as never)).toEqual([]);
  });

  it("Places unavailable: no suggestions, nothing stored, the page still renders", async () => {
    const plan = await planReferenceItinerary(source, { startDate: "2027-01-04", transport: "MOTORCYCLE" }, deps);
    const db = fakeDb();
    const down: PlacesSearch = async () => ({ status: "UNAVAILABLE" });
    const result = await getReferenceSuggestions({ id: "ref-2", updatedAt: "v1" }, plan.days, { database: db as never, places: down });
    expect(result).toEqual({ items: [], fetchedAt: null });
    expect(db.referenceItinerarySuggestionCache.upsert).not.toHaveBeenCalled();
  });
});
