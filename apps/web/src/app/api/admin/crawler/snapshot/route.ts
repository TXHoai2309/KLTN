import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { crawlerKindSchema } from "@/modules/crawler/crawler-contract";
import { getSnapshotInspection } from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requireActor(request.headers, authorizationDependencies, "admin");
    const url = new URL(request.url);
    const kindParsed = crawlerKindSchema.safeParse(url.searchParams.get("kind"));
    if (!kindParsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Tham số kind không hợp lệ.", 400);
    }
    const rawVersion = url.searchParams.get("version");
    let version: number | null = null;
    if (rawVersion !== null && rawVersion.trim() !== "") {
      const parsed = Number(rawVersion);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new AppError("CRAWLER_INPUT_INVALID", "Tham số version không hợp lệ.", 400);
      }
      version = parsed;
    }

    const inspection = await getSnapshotInspection({
      store: getServerCrawlerStore(),
      kind: kindParsed.data,
      version,
    });
    const response = apiSuccess(inspection);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
