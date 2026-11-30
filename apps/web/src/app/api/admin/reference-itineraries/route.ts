import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { listReferenceItineraries, writeReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";

export async function GET(request: Request) {
  try { return privateResponse(apiSuccess(await listReferenceItineraries(request.headers, deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
export async function POST(request: Request) {
  try { return privateResponse(apiMutationResult(await writeReferenceItinerary(request.headers, await jsonBody(request), requireIdempotencyKey(request), null, deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
