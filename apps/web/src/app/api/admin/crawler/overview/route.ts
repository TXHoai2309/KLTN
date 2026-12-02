import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { getCrawlerOverview } from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireActor(request.headers, authorizationDependencies, "admin");
    const overview = await getCrawlerOverview(getServerCrawlerStore());
    const response = apiSuccess(overview);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
