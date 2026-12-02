import type { HotelLookup } from "../tripsage-chat/tripsage-serpapi-hotels";
import type { CostDeps } from "./trip-cost";

const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;

type Nightly = { perNightVnd: number; fetchedAt: string } | null;

/**
 * Google Hotels nightly price for the cost estimate: the median per-room price of the priced offers near a stop, cached by
 * (stop, date, guests, kind) for 6 hours so edits that keep the dates do not spend SerpAPI quota. "No results" is cached
 * too; an unavailable source (no key, error, timeout) is not, so it is retried next time.
 */
export function cachedHotelNightly(lookup: HotelLookup | undefined, now: () => number = Date.now): CostDeps["hotelNightly"] {
  const cache = new Map<string, { expires: number; value: Nightly; fetchedAt: string }>();
  return async (query, signal) => {
    if (!lookup) return null;
    const key = [query.destinationId, query.date, query.adults, query.kind].join("|");
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.value;
    const outcome = await lookup({
      nearName: query.name, latitude: query.latitude, longitude: query.longitude,
      checkInDate: query.date, checkOutDate: new Date(Date.parse(`${query.date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10),
      adults: query.adults, currency: "VND", kind: query.kind,
    }, signal);
    if (outcome.status === "UNAVAILABLE") return null;
    const prices = outcome.status === "RESULTS"
      ? outcome.offers.map(offer => Number(offer.price?.perNight ?? Number.NaN)).filter(price => Number.isFinite(price) && price > 0).sort((a, b) => a - b)
      : [];
    const fetchedAt = new Date(now()).toISOString();
    const median = prices.length ? Math.round(prices.length % 2 ? prices[(prices.length - 1) / 2]! : (prices[prices.length / 2 - 1]! + prices[prices.length / 2]!) / 2) : null;
    const value: Nightly = median === null ? null : { perNightVnd: median, fetchedAt };
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires: now() + TTL_MS, value, fetchedAt });
    return value;
  };
}
