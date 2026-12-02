import { describe, expect, it, vi } from "vitest";

import type { HotelLookup, HotelOutcome } from "../tripsage-chat/tripsage-serpapi-hotels";
import { cachedHotelNightly } from "./trip-cost-hotels";

const query = { destinationId: "d1", name: "Đồng Văn", latitude: 23.27, longitude: 105.36, date: "2027-01-03", adults: 2, kind: "HOMESTAY" as const };
const offer = (perNight: string | null) => ({ name: "x", distanceKm: 1, room: null, rating: null, reviews: null, price: perNight ? { total: perNight, perNight, currency: "VND" } : null, checkInDate: "2027-01-03", checkOutDate: "2027-01-04" });
const signal = new AbortController().signal;

describe("cachedHotelNightly", () => {
  it("takes the median priced offer and asks Google Hotels once per stop, date and guests", async () => {
    const lookup = vi.fn<HotelLookup>(async () => ({ status: "RESULTS", offers: [offer("900000"), offer("300000"), offer(null), offer("500000")] }));
    const nightly = cachedHotelNightly(lookup, () => 1_000);
    expect(await nightly(query, signal)).toEqual({ perNightVnd: 500_000, fetchedAt: new Date(1_000).toISOString() });
    await nightly(query, signal);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]![0]).toMatchObject({ checkInDate: "2027-01-03", checkOutDate: "2027-01-04", kind: "HOMESTAY" });
  });
  it("retries an unavailable source next time, and has nothing without a key", async () => {
    const outcomes: HotelOutcome[] = [{ status: "UNAVAILABLE" }, { status: "RESULTS", offers: [offer("400000")] }];
    const lookup = vi.fn<HotelLookup>(async () => outcomes.shift()!);
    const nightly = cachedHotelNightly(lookup);
    expect(await nightly(query, signal)).toBeNull();
    expect((await nightly(query, signal))?.perNightVnd).toBe(400_000);
    expect(await cachedHotelNightly(undefined)(query, signal)).toBeNull();
  });
  it("expires after six hours", async () => {
    let clock = 0;
    const lookup = vi.fn<HotelLookup>(async () => ({ status: "NO_RESULTS" }));
    const nightly = cachedHotelNightly(lookup, () => clock);
    await nightly(query, signal);
    clock = 6 * 60 * 60 * 1000 + 1;
    await nightly(query, signal);
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});
