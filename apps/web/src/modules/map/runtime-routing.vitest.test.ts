import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MapSettings } from "../runtime-config/runtime-config-contract";
import { candidate } from "../trip-planner/__fixtures__/planner-fixtures";

const mocks = vi.hoisted(() => ({
  mapSettings: vi.fn<() => Promise<MapSettings>>(),
  runtimeSetting: vi.fn<(service: string, key: string) => Promise<string | undefined>>(),
  createConfiguredRoutesProvider: vi.fn(),
  getTravelRoute: vi.fn(),
}));

vi.mock("../runtime-config/runtime-config-service", () => ({
  mapSettings: mocks.mapSettings,
  runtimeSetting: mocks.runtimeSetting,
}));
vi.mock("../trip-planner/planner-routes", () => ({
  createConfiguredRoutesProvider: mocks.createConfiguredRoutesProvider,
}));
vi.mock("../trip-validation/stadia-route", () => ({
  getTravelRoute: mocks.getTravelRoute,
}));

import { createRuntimeRouting } from "./runtime-routing";

describe("createRuntimeRouting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.runtimeSetting.mockResolvedValue("fixture-stadia-key");
    mocks.createConfiguredRoutesProvider.mockImplementation(({ provider, stadiaApiKey }) => ({
      route: vi.fn(async pair => {
        if (provider === "STADIA" && stadiaApiKey) await stadiaApiKey();
        return {
          fromDestinationId: pair.from.id,
          toDestinationId: pair.to.id,
          status: "VERIFIED" as const,
          reason: null,
          durationSeconds: 600,
          distanceMeters: 5_000,
          provider: provider === "STADIA" ? "STADIA_MAPS" : "GOOGLE_MAPS",
        };
      }),
      coordinateRoute: vi.fn(async () => ({
        status: "VERIFIED" as const,
        reason: null,
        durationSeconds: 600,
        distanceMeters: 5_000,
        provider: provider === "STADIA" ? "STADIA_MAPS" : "GOOGLE_MAPS",
      })),
    }));
    mocks.getTravelRoute.mockResolvedValue({ kind: "ok", durationSeconds: 600, provider: "STADIA_MAPS" });
  });

  it("uses Stadia for routing when display map is GOOGLE and routingProvider is STADIA, memoizing the Stadia key per window", async () => {
    mocks.mapSettings.mockResolvedValue({ provider: "GOOGLE", routingProvider: "STADIA", googleMapId: "map-1" });
    const routing = createRuntimeRouting();
    const pair = { from: candidate("a"), to: candidate("b"), transport: "MOTORCYCLE" as const };
    const signal = new AbortController().signal;

    const first = await routing.routes.route(pair, signal);
    const second = await routing.routes.route(pair, signal);
    expect(first.provider).toBe("STADIA_MAPS");
    expect(second.provider).toBe("STADIA_MAPS");
    expect(await routing.activeProvider()).toBe("STADIA");
    expect(mocks.createConfiguredRoutesProvider).toHaveBeenCalledWith(expect.objectContaining({ provider: "STADIA" }));
    expect(mocks.runtimeSetting).toHaveBeenCalledTimes(1);

    await routing.travelRoute({ origin: pair.from, destination: pair.to, vehicle: "MOTORCYCLE" });
    expect(mocks.getTravelRoute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: "STADIA", apiKey: expect.any(Function) }),
    );
  });

  it("follows display map provider when routingProvider is AUTO and refreshes after ttlMs", async () => {
    let clock = 1_000;
    mocks.mapSettings.mockResolvedValueOnce({ provider: "GOOGLE", routingProvider: "AUTO", googleMapId: "" });
    const routing = createRuntimeRouting({ ttlMs: 10_000, now: () => clock });
    expect(await routing.activeProvider()).toBe("GOOGLE");

    mocks.mapSettings.mockResolvedValueOnce({ provider: "GOOGLE", routingProvider: "STADIA", googleMapId: "" });
    clock = 5_000;
    expect(await routing.activeProvider()).toBe("GOOGLE");

    clock = 11_000;
    expect(await routing.activeProvider()).toBe("STADIA");
    expect(mocks.mapSettings).toHaveBeenCalledTimes(2);
  });
});
