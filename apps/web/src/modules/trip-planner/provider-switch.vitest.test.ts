import { afterEach, expect, it, vi } from "vitest";
import { createConfiguredRoutesProvider, memoizeRouteProvider, type RouteProvider } from "./planner-routes";
import { candidate } from "./__fixtures__/planner-fixtures";

afterEach(() => vi.unstubAllEnvs());

it("uses the website's Google flag for proposal and origin-leg evidence without Stadia fallback", async () => {
  vi.stubEnv("NEXT_PUBLIC_MAPS_PROVIDER", "GOOGLE");
  vi.stubEnv("PLANNER_ROUTING_PROVIDER", "STADIA"); // obsolete config must not split the website
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "fixture-private-server-key");
  const endpoints: string[] = [];
  const provider = createConfiguredRoutesProvider({ fetcher: async (url) => {
    endpoints.push(String(url));
    return Response.json({ routes: [{ duration: "120s", distanceMeters: 600 }] });
  } });
  const pair = { from: candidate("a"), to: candidate("b"), transport: "MOTORCYCLE" as const };
  const signal = new AbortController().signal;
  expect(await provider.route(pair, signal)).toMatchObject({ status: "VERIFIED", provider: "GOOGLE_MAPS", durationSeconds: 120, distanceMeters: 600 });
  expect(await provider.coordinateRoute!(pair, signal)).toMatchObject({ status: "VERIFIED", provider: "GOOGLE_MAPS" });
  expect(endpoints).toEqual(["https://routes.googleapis.com/directions/v2:computeRoutes", "https://routes.googleapis.com/directions/v2:computeRoutes"]);
});

it("memoizeRouteProvider deduplicates verified route & coordinateRoute calls and evicts non-verified failures", async () => {
  let routeCalls = 0;
  let coordCalls = 0;
  const raw: RouteProvider = {
    async route(pair) {
      routeCalls += 1;
      if (routeCalls === 1) {
        return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "INSUFFICIENT_DATA", reason: "TIMEOUT", durationSeconds: null, distanceMeters: null, provider: null };
      }
      return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: 900, distanceMeters: 10_000, provider: "STADIA_MAPS" };
    },
    async coordinateRoute() {
      coordCalls += 1;
      return { status: "VERIFIED", reason: null, durationSeconds: 600, distanceMeters: 8_000, provider: "STADIA_MAPS" };
    },
  };
  const memoized = memoizeRouteProvider(raw);
  expect(memoizeRouteProvider(memoized)).toBe(memoized);

  const pair = { from: candidate("a"), to: candidate("b"), transport: "MOTORCYCLE" as const };
  const signal = new AbortController().signal;
  // First call fails -> not cached, retried on second call
  expect((await memoized.route(pair, signal)).status).toBe("INSUFFICIENT_DATA");
  expect((await memoized.route(pair, signal)).status).toBe("VERIFIED");
  // Third call hits memoized verified entry
  expect((await memoized.route(pair, signal)).status).toBe("VERIFIED");
  expect(routeCalls).toBe(2);

  // Coordinate routes deduplicate across identical coordinates and transport, but separate by transport
  const coordPair = { from: { latitude: 22.82, longitude: 104.98 }, to: { latitude: 23.06, longitude: 104.99 }, transport: "MOTORCYCLE" as const };
  expect((await memoized.coordinateRoute!(coordPair, signal)).status).toBe("VERIFIED");
  expect((await memoized.coordinateRoute!(coordPair, signal)).status).toBe("VERIFIED");
  expect((await memoized.coordinateRoute!({ ...coordPair, transport: "CAR" }, signal)).status).toBe("VERIFIED");
  expect(coordCalls).toBe(2);

  // Already-aborted signal returns TIMEOUT immediately without calling underlying provider
  const aborted = new AbortController();
  aborted.abort();
  expect(await memoized.route({ ...pair, transport: "CAR" }, aborted.signal)).toMatchObject({ status: "INSUFFICIENT_DATA", reason: "TIMEOUT" });
  expect(routeCalls).toBe(2);
});
