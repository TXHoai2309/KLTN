import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { db } from "@/services";
import { listPublishedReferenceItineraries, parseReferenceListQuery } from "@/modules/reference-itinerary/reference-itinerary-service";

export async function GET(request: Request) {
  try { return apiSuccess(await listPublishedReferenceItineraries(parseReferenceListQuery(new URL(request.url).searchParams), db)); }
  catch (error) { return handleApiError(error); }
}
