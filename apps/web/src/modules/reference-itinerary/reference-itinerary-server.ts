import "server-only";
import { db } from "@/services";
import { ENV } from "@/env.server";
import { authorizationDependencies } from "@/server/authorization/server";
import { routingRegistry } from "../destination/destination-routing-registry";
import { createRuntimeRouting } from "../map/runtime-routing";
import { retrievePlannerCandidates } from "../trip-planner/planner-candidates";
import { loadDestinationTravelTimeLookup } from "../trip-planner/destination-travel-cache";
import { createTripSaveDependencies } from "../trip-save/trip-save-server";
import { tripsageFlightRuntime, tripsageFuelPriceRuntime } from "../tripsage-chat/tripsage-chat-runtime";
import { toReferenceFuelPrice } from "./reference-itinerary-cost";
import type { ReferenceItineraryDependencies } from "./reference-itinerary-service";

const registry = routingRegistry(ENV.DATABASE_URL);
const routing = createRuntimeRouting({ ttlMs: 10_000 });
export const referenceItineraryDependencies: ReferenceItineraryDependencies = {
  ...authorizationDependencies,
  database: db,
  plan: {
    candidates: ids => retrievePlannerCandidates(db, ids, registry.excludedIds),
    routes: routing.routes,
    // Save re-checks with the active routing provider, so only stored legs from that same provider are used; otherwise the
    // preview and the save would judge the same plan with different evidence.
    travelLookup: async (transport, list) => {
      const active = await routing.activeProvider().catch(() => null);
      if (!active) return null;
      return loadDestinationTravelTimeLookup(db, list, transport, active === "STADIA" ? "STADIA_MAPS" : "GOOGLE_MAPS");
    },
    routingProviderKey: () => routing.activeProvider().catch(() => ""),
    flightLookup: tripsageFlightRuntime() ?? null,
  },
  tripSave: createTripSaveDependencies(routing),
  fuelPrice: () => tripsageFuelPriceRuntime()().then(toReferenceFuelPrice),
};
