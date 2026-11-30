import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { publishReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try { return privateResponse(apiMutationResult(await publishReferenceItinerary(request.headers, (await context.params).id, await jsonBody(request), requireIdempotencyKey(request), deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
