import { applyEditResponse } from "@/modules/trip-edit/trip-edit-http";
import { createTripEditRouteProvider } from "@/modules/trip-edit/trip-edit-routes";
import { tripsagePlacesRuntime } from "@/modules/tripsage-chat/tripsage-chat-runtime";
import { authorizationDependencies } from "@/server/authorization/server";
import { db } from "@/services";

const dependencies = {
  authorization: authorizationDependencies,
  service: {
    authorization: authorizationDependencies,
    database: db,
    places: tripsagePlacesRuntime(),
  },
  now: () => new Date(),
};

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return applyEditResponse(request, id, { ...dependencies, service: { ...dependencies.service, getRoute: createTripEditRouteProvider() } });
}
