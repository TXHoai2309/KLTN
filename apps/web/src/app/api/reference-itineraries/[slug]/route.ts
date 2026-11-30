import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { db } from "@/services";
import { getPublishedReferenceItinerary } from "@/modules/reference-itinerary/reference-itinerary-service";

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  try { return apiSuccess(await getPublishedReferenceItinerary((await context.params).slug, db)); }
  catch (error) { return handleApiError(error); }
}
