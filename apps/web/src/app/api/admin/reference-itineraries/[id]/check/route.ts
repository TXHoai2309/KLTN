import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { checkReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";

/** Dry run of the publish gate; writes nothing. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try { return privateResponse(apiSuccess(await checkReferenceItinerary(request.headers, (await context.params).id, await jsonBody(request), deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
