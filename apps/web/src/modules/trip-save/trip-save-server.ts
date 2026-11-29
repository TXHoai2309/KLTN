import "server-only";

import { authorizationDependencies } from "@/server/authorization/server";
import { db } from "@/services";
import { ENV } from "../../env.server";
import { createGooglePlaceDetailsResolver } from "./external-place-resolver";
import type { TripSaveDependencies } from "./trip-save-service";
import { createRuntimeRouting } from "../map/runtime-routing";
import { createAssistantConversationStore } from "../tripsage-chat/assistant-conversation-store";
import { readConversationState } from "../tripsage-chat/tripsage-conversation-state";
import { plannerResultSchema } from "../trip-planner/planner-contract";

/** Ticket 05: the owner's stored conversation decides staleness with the same rule the chat panel uses; a missing one is unknown. */
async function conversationItineraryStale(userId: string, conversationId: string): Promise<boolean> {
  try {
    const conversation = await createAssistantConversationStore(db).get(userId, conversationId);
    return readConversationState(conversation.messages, data => plannerResultSchema.safeParse(data).success).itineraryStale;
  } catch {
    return false;
  }
}

export function createTripSaveDependencies(routing = createRuntimeRouting()): TripSaveDependencies {
  return {
    ...authorizationDependencies,
    database: db,
    getRoute: routing.travelRoute,
    journeyRoutes: routing.routes,
    resolveExternalPlaces: createGooglePlaceDetailsResolver({ apiKey: () => ENV.GOOGLE_MAPS_API_KEY }),
    conversationItineraryStale,
  };
}
