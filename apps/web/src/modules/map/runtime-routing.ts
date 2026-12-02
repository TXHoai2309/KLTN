import "server-only";
import { resolveRoutingProvider } from "../runtime-config/runtime-config-contract";
import { mapSettings, runtimeSetting } from "../runtime-config/runtime-config-service";
import { createConfiguredRoutesProvider, type RouteProvider } from "../trip-planner/planner-routes";
import { getTravelRoute } from "../trip-validation/stadia-route";
import type { MapsProvider } from "./maps-provider";

type ResolvedRouting = {
  provider: MapsProvider;
  adapter: Required<RouteProvider>;
  stadiaApiKey: () => Promise<string | undefined>;
};

export type RuntimeRoutingOptions = {
  /** Refresh resolved routing settings after this window (useful for module-level singletons). */
  ttlMs?: number;
  now?: () => number;
};

// Each planner, save or edit operation uses one routing provider for all of its legs.
export function createRuntimeRouting(options: RuntimeRoutingOptions = {}) {
  const ttlMs = options.ttlMs;
  const now = options.now ?? Date.now;
  let resolved: Promise<ResolvedRouting> | undefined;
  let resolvedAt = 0;

  const current = (): Promise<ResolvedRouting> => {
    const expired = ttlMs !== undefined && resolved !== undefined && now() - resolvedAt >= ttlMs;
    if (!resolved || expired) {
      resolvedAt = now();
      resolved = mapSettings().then(settings => {
        const provider = resolveRoutingProvider(settings);
        let stadiaKey: Promise<string | undefined> | undefined;
        const stadiaApiKey = () => (stadiaKey ??= runtimeSetting("STADIA", "apiKey").catch(error => {
          stadiaKey = undefined;
          throw error;
        }));
        const adapter = createConfiguredRoutesProvider({ provider, stadiaApiKey });
        return { provider, adapter, stadiaApiKey };
      }).catch(error => {
        resolved = undefined;
        throw error;
      });
    }
    return resolved;
  };

  const provider: Required<RouteProvider> = {
    route: async (pair, signal) => (await current()).adapter.route(pair, signal),
    coordinateRoute: async (pair, signal) => (await current()).adapter.coordinateRoute(pair, signal),
  };
  const travelRoute: typeof getTravelRoute = async (input, callOptions) => {
    const active = await current().catch(() => null);
    if (!active) return { kind: "unavailable" };
    return getTravelRoute(input, {
      ...callOptions,
      provider: active.provider,
      ...(active.provider === "STADIA" && !callOptions?.apiKey ? { apiKey: active.stadiaApiKey } : {}),
    });
  };
  const activeProvider = async (): Promise<MapsProvider> => (await current()).provider;
  return { routes: provider, travelRoute, activeProvider };
}
