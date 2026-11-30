import "server-only";
import { db } from "@/services";
import { ENV } from "@/env.server";
import { authorizationDependencies } from "@/server/authorization/server";
import { routingRegistry } from "../destination/destination-routing-registry";
import { createRuntimeRouting } from "../map/runtime-routing";
import { retrievePlannerCandidates } from "../trip-planner/planner-candidates";
import { loadDestinationTravelTimeLookup } from "../trip-planner/destination-travel-cache";
import { createTripSaveDependencies } from "../trip-save/trip-save-server";
import { mapSettings } from "../runtime-config/runtime-config-service";
import { tripsageFuelPriceRuntime } from "../tripsage-chat/tripsage-chat-runtime";
import { toReferenceFuelPrice } from "./reference-itinerary-cost";
import type { ReferenceItineraryDependencies } from "./reference-itinerary-service";

const registry = routingRegistry(ENV.DATABASE_URL);
const routing = createRuntimeRouting();
export const referenceItineraryDependencies: ReferenceItineraryDependencies = {
  ...authorizationDependencies,
  database: db,
  plan: {
    candidates: ids => retrievePlannerCandidates(db, ids, registry.excludedIds),
    routes: routing.routes,
    // Stored legs are Stadia results. Save re-checks with the active provider, so stored legs are only used when that
    // provider is Stadia; otherwise the preview and the save would judge the same plan with different evidence.
    travelLookup: async (transport, list) => {
      const active = await mapSettings().catch(() => null);
      return active?.provider === "STADIA" ? loadDestinationTravelTimeLookup(db, list, transport) : null;
    },
  },
  tripSave: createTripSaveDependencies(routing),
  fuelPrice: () => tripsageFuelPriceRuntime()().then(toReferenceFuelPrice),
};
