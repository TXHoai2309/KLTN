import { requestStadiaRoute } from "../trip-validation/stadia-route";
import { requestGoogleRoute, routingProviderFromEnv } from "../trip-validation/google-route";
import type { TripTransport } from "../trip-requirement/trip-requirement-contract";
import { travelLegSchema, type TravelLeg } from "./planner-contract";
import type { PlannerCandidate } from "./planner-candidates";
import { plannerRouteGeometry } from "./planner-route-geometry";
import { journeyRouteSchema, type JourneyRoute } from "../trip-origin/journey-route-contract";
import type { MapsProvider } from "../map/maps-provider";
import { cappedDurationSeconds, MAX_AVERAGE_KMH } from "./planner-geography";
export { cappedDurationSeconds, estimatedRoadKm, estimateSeconds, MAX_AVERAGE_KMH } from "./planner-geography";

export type RoutePair = { from: PlannerCandidate; to: PlannerCandidate; transport: TripTransport };
export type CoordinateRoutePair = { from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number }; transport: TripTransport };
export type RouteProvider = { route: (pair: RoutePair, signal: AbortSignal) => Promise<TravelLeg>; coordinateRoute?: (pair: CoordinateRoutePair, signal: AbortSignal) => Promise<JourneyRoute> };
export const ROUTING_DEADLINE_MS = 40_000;
export function missingLeg(pair: RoutePair, reason: NonNullable<TravelLeg["reason"]>): TravelLeg {
  return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "INSUFFICIENT_DATA", reason, durationSeconds: null, distanceMeters: null, provider: null };
}
type RouteRequest = typeof requestStadiaRoute;
type RouteProviderOptions = { apiKey?: () => string | undefined | Promise<string | undefined>; fetcher?: typeof fetch; timeoutMs?: number };
/** Planner requires both metrics; US29B/30 may validate a duration-only snapshot. */
function createRoutesProvider(request: RouteRequest, providerName: "STADIA_MAPS" | "GOOGLE_MAPS", options: RouteProviderOptions): Required<RouteProvider> {
  return { async route(pair, signal) {
    const route = await request({ origin: pair.from, destination: pair.to, vehicle: pair.transport }, { ...options, signal });
    if (route.kind !== "ok") return missingLeg(pair, route.reason);
    const geometry = plannerRouteGeometry(route.geometry);
    const parsed = travelLegSchema.safeParse({ fromDestinationId: pair.from.id, toDestinationId: pair.to.id,
      status: "VERIFIED", reason: null, durationSeconds: cappedDurationSeconds(route.durationSeconds, route.distanceMeters, pair.transport),
      distanceMeters: route.distanceMeters ?? null, provider: providerName, ...(geometry ? { geometry } : {}) });
    return parsed.success ? parsed.data : missingLeg(pair, "INVALID_RESPONSE");
  }, async coordinateRoute(pair, signal) {
    const result = await request({ origin: pair.from, destination: pair.to, vehicle: pair.transport }, { ...options, signal });
    if (result.kind !== "ok") return { status: "INSUFFICIENT_DATA", reason: result.reason, durationSeconds: null, distanceMeters: null, provider: null };
    const geometry = plannerRouteGeometry(result.geometry);
    const route = journeyRouteSchema.safeParse({ status: "VERIFIED", reason: null, durationSeconds: cappedDurationSeconds(result.durationSeconds, result.distanceMeters, pair.transport), distanceMeters: result.distanceMeters ?? null, provider: providerName, ...(geometry ? { geometry } : {}) });
    return route.success ? route.data : { status: "INSUFFICIENT_DATA", reason: "INVALID_RESPONSE", durationSeconds: null, distanceMeters: null, provider: null };
  } };
}
export function createStadiaRoutesProvider(options: RouteProviderOptions = {}): Required<RouteProvider> {
  return createRoutesProvider(requestStadiaRoute, "STADIA_MAPS", options);
}
export function createGoogleRoutesProvider(options: RouteProviderOptions = {}): Required<RouteProvider> {
  return createRoutesProvider(requestGoogleRoute, "GOOGLE_MAPS", options);
}
/** Shared website flag; preserve Stadia's configured runtime key source. */
export function createConfiguredRoutesProvider(options: { provider?: MapsProvider; stadiaApiKey?: RouteProviderOptions["apiKey"]; fetcher?: typeof fetch; timeoutMs?: number; env?: { NEXT_PUBLIC_MAPS_PROVIDER?: string | undefined; GOOGLE_MAPS_API_KEY?: string | undefined } } = {}): Required<RouteProvider> {
  const { provider, stadiaApiKey, env, ...rest } = options;
  if ((provider ?? routingProviderFromEnv(env)) === "GOOGLE")
    return createGoogleRoutesProvider({ ...rest, ...(env ? { apiKey: () => env.GOOGLE_MAPS_API_KEY } : {}) });
  return createStadiaRoutesProvider({ ...rest, ...(stadiaApiKey ? { apiKey: stadiaApiKey } : {}) });
}

/** Shared worker/deadline primitive for the original and origin-extended chain. */
export async function resolveBoundedRoutes<T, R>(pairs: readonly T[], route: (pair: T, signal: AbortSignal) => Promise<R>, missing: (pair: T, reason: "TIMEOUT" | "UNAVAILABLE") => R, timeoutMs = ROUTING_DEADLINE_MS): Promise<R[]> {
  if (pairs.length > 29) throw new Error("Journey route budget exceeded");
  const controller = new AbortController();
  const results: R[] = new Array(pairs.length);
  let cursor = 0;
  const timer = setTimeout(() => controller.abort(), Math.min(ROUTING_DEADLINE_MS, Math.max(1, timeoutMs)));
  const workers = Array.from({ length: Math.min(3, pairs.length) }, async () => {
    while (cursor < pairs.length && !controller.signal.aborted) {
      const index = cursor++, pair = pairs[index]!;
      let listener: (() => void) | undefined;
      try {
        const expired = new Promise<R>(resolve => {
          listener = () => resolve(missing(pair, "TIMEOUT"));
          controller.signal.addEventListener("abort", listener, { once: true });
          if (controller.signal.aborted) listener();
        });
        results[index] = await Promise.race([route(pair, controller.signal), expired]);
      } catch { results[index] = missing(pair, "UNAVAILABLE"); }
      finally { if (listener) controller.signal.removeEventListener("abort", listener); }
    }
  });
  try { await Promise.all(workers); }
  finally { clearTimeout(timer); }
  for (let index = 0; index < pairs.length; index++) if (!results[index]) results[index] = missing(pairs[index]!, "TIMEOUT");
  return results;
}

/** One deadline for ALL mandatory routing, at most 27 directed pairs, three in flight. */
export async function resolvePlannerRoutes(pairs: readonly RoutePair[], provider: RouteProvider, timeoutMs = ROUTING_DEADLINE_MS): Promise<Map<string, TravelLeg>> {
  if (pairs.length > 27) throw new Error("Planner route budget exceeded");
  const results = await resolveBoundedRoutes(pairs, async (pair, signal) => {
    const parsed = travelLegSchema.safeParse(await provider.route(pair, signal));
    return parsed.success && parsed.data.fromDestinationId === pair.from.id && parsed.data.toDestinationId === pair.to.id ? parsed.data : missingLeg(pair, "INVALID_RESPONSE");
  }, missingLeg, timeoutMs);
  return new Map(pairs.map((pair, index) => [pair.to.id, results[index]!]));
}

/**
 * Request-scoped route memoizer (ADR-67): caches only `VERIFIED` legs within a single planning/repair turn
 * so multi-round repairs never re-fetch unchanged segments from Stadia/Google. Transient failures are never cached.
 */
export function createMemoizedRouteProvider(provider: RouteProvider): RouteProvider {
  const legCache = new Map<string, TravelLeg>();
  const coordCache = new Map<string, JourneyRoute>();
  return {
    async route(pair, signal) {
      const key = `${pair.from.id}>${pair.to.id}:${pair.transport}`;
      const hit = legCache.get(key);
      if (hit) return hit;
      const result = await provider.route(pair, signal);
      if (result.status === "VERIFIED") legCache.set(key, result);
      return result;
    },
    ...(provider.coordinateRoute
      ? {
          async coordinateRoute(pair, signal) {
            const key = `${pair.from.latitude.toFixed(5)},${pair.from.longitude.toFixed(5)}>${pair.to.latitude.toFixed(5)},${pair.to.longitude.toFixed(5)}:${pair.transport}`;
            const hit = coordCache.get(key);
            if (hit) return hit;
            const result = await provider.coordinateRoute!(pair, signal);
            if (result.status === "VERIFIED") coordCache.set(key, result);
            return result;
          },
        }
      : {}),
  };
}
