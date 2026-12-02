import "server-only";

import { authorizationDependencies } from "@/server/authorization/server";
import { requireTraveler } from "@/server/auth/require-traveler";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { createRuntimeRouting } from "../map/runtime-routing";
import { getServerCrawlerStore } from "./crawler-server";
import { createRoadCache, listNearbyHomestays, roadCacheKey, type HomestayRoute } from "./lodging-nearby";

// Active map provider (Google or Stadia), settings re-read every 5 minutes.
const routing = createRuntimeRouting({ ttlMs: 5 * 60_000 });
// Roads barely change; a day keeps a reopened plan off the map provider. ~2000 entries is well under 1 MB.
const roadCache = createRoadCache({ ttlMs: 24 * 60 * 60_000, maxEntries: 2_000 });

/** GET /api/trips/nearby-homestays?lat=&lng=&transport= — crawled homestays a short drive from a night's last stop. Read-only. */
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
    const from = { latitude, longitude };
    const transport = params.get("transport") === "CAR" ? "CAR" : "MOTORCYCLE";
    const route: HomestayRoute = (to, signal) => roadCache(roadCacheKey(from, to, transport), async () => {
      const road = await routing.routes.coordinateRoute({ from, to, transport }, signal);
      return road.status === "VERIFIED" && road.distanceMeters != null && road.durationSeconds != null
        ? { distanceMeters: road.distanceMeters, durationSeconds: road.durationSeconds }
        : null;
    });
    response = apiSuccess({ items: await listNearbyHomestays(getServerCrawlerStore(), from, route) });
  } catch (error) {
    response = handleApiError(error);
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
