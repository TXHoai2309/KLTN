import type { CostPlanDay, TripCostEstimate, TripCostRequest } from "./trip-cost-contract";

const CLIENT_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; estimate: TripCostEstimate }>();

/** Cached by the request's parameters for 10 minutes; a slow or failed call returns a message and never blocks planning. */
export async function requestTripCost(request: TripCostRequest, signal?: AbortSignal, fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<
  { ok: true; estimate: TripCostEstimate } | { ok: false; message: string }
> {
  const key = JSON.stringify(request);
  const hit = cache.get(key);
  if (hit && now() - hit.at < CACHE_TTL_MS) return { ok: true, estimate: hit.estimate };
  const timeout = AbortSignal.timeout(CLIENT_TIMEOUT_MS);
  try {
    const response = await fetcher("/api/trips/cost", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: key, cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const body = await response.json() as { success?: boolean; data?: TripCostEstimate; error?: { message?: string } };
    if (response.ok && body.success === true && body.data && Array.isArray(body.data.items)) {
      if (cache.size > 50) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: now(), estimate: body.data });
      return { ok: true, estimate: body.data };
    }
    return { ok: false, message: body.error?.message || "Chưa tính được chi phí. Lịch trình vẫn dùng được bình thường." };
  } catch {
    return { ok: false, message: "Chưa tính được chi phí (mạng chậm hoặc lỗi). Lịch trình vẫn dùng được bình thường." };
  }
}

/** Per-day km from the server-checked legs (null if any leg of the day has no distance) and the day's stops in order. */
export function costPlanDays(
  days: readonly { dayIndex: number; visits: readonly { destinationId: string }[] }[],
  legs: readonly { day: number; distanceMeters: number | null }[] | null,
): CostPlanDay[] {
  return days.map(day => {
    const dayLegs = legs?.filter(leg => leg.day === day.dayIndex) ?? null;
    const distanceKm = !dayLegs ? null
      : dayLegs.some(leg => leg.distanceMeters === null) ? null
      : Math.round(dayLegs.reduce((sum, leg) => sum + leg.distanceMeters!, 0) / 100) / 10;
    return { day: day.dayIndex, distanceKm, destinationIds: day.visits.map(visit => visit.destinationId).slice(0, 20) };
  });
}

/** The requirement's companions for a group of `travelers` (contract: solo = 1, couple = 2). */
export function companionsFor(travelers: number) {
  return { type: travelers === 1 ? "SOLO" as const : travelers === 2 ? "COUPLE" as const : "OTHER" as const, groupSize: travelers };
}
