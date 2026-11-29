import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { retierTripCostResponseData } from "@/modules/tripsage-chat/tripsage-cost-retier";
import { tripsagePlanningRuntime } from "@/modules/tripsage-chat/tripsage-chat-runtime";

export const runtime = "nodejs";

/** Ticket 17: re-price the shown trip for other tiers (read-only, no model call). */
export async function POST(request: Request) {
  try {
    const response = apiSuccess(await retierTripCostResponseData(request, { authorization: authorizationDependencies, planning: tripsagePlanningRuntime }));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
