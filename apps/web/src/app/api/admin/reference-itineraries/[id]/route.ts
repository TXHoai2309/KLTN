import { apiSuccess, apiMutationResult } from "@/server/http/api-response";
import { handleApiError, handleMutationApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { cultureJson as jsonBody, privateCultureResponse as privateResponse } from "@/modules/culture/culture-http";
import { referenceItineraryDependencies as deps } from "@/modules/reference-itinerary/reference-itinerary-server";
import { deleteReferenceItinerary, getReferenceItinerary, writeReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";

type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try { return privateResponse(apiSuccess(await getReferenceItinerary(request.headers, (await context.params).id, deps))); }
  catch (error) { return privateResponse(handleApiError(error)); }
}
export async function PUT(request: Request, context: Context) {
  try { return privateResponse(apiMutationResult(await writeReferenceItinerary(request.headers, await jsonBody(request), requireIdempotencyKey(request), (await context.params).id, deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
export async function DELETE(request: Request, context: Context) {
  try { return privateResponse(apiMutationResult(await deleteReferenceItinerary(request.headers, (await context.params).id, requireIdempotencyKey(request), deps))); }
  catch (error) { return privateResponse(handleMutationApiError(error)); }
}
