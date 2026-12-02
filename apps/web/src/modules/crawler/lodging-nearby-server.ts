import "server-only";

import { authorizationDependencies } from "@/server/authorization/server";
import { requireTraveler } from "@/server/auth/require-traveler";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { getServerCrawlerStore } from "./crawler-server";
import { listNearbyHomestays } from "./lodging-nearby";

/** GET /api/trips/nearby-homestays?lat=&lng= — crawled homestays near a night's last stop, for the planner. Read-only. */
export async function nearbyHomestaysResponse(request: Request) {
  let response: Response;
  try {
    await requireTraveler(request.headers, authorizationDependencies);
    const params = new URL(request.url).searchParams;
    const latitude = Number(params.get("lat")), longitude = Number(params.get("lng"));
    // Hà Giang only: the crawled lodging catalog covers nothing else.
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 22 || latitude > 23.6 || longitude < 104.2 || longitude > 105.8) {
      throw new AppError("INVALID_LODGING_QUERY", "Vị trí không hợp lệ.", 400);
    }
    response = apiSuccess({ items: await listNearbyHomestays(getServerCrawlerStore(), { latitude, longitude }) });
  } catch (error) {
    response = handleApiError(error);
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
