import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { previewReferenceCopy } from "@/modules/reference-itinerary/reference-itinerary-service";

/** Q8: the traveler's dated preview with check results; writes nothing. */
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  try { return privateResponse(apiSuccess(await previewReferenceCopy(request.headers, (await context.params).slug, await jsonBody(request), deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
