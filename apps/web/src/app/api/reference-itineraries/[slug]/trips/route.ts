import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { copyReferenceToTrip } from "@/modules/reference-itinerary/reference-itinerary-service";

/** Q8/Q13: save the reference as the traveler's own trip. Retry an UNKNOWN outcome with the same key and body. */
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  try { return privateResponse(apiMutationResult(await copyReferenceToTrip(request.headers, (await context.params).slug, await jsonBody(request), requireIdempotencyKey(request), deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
