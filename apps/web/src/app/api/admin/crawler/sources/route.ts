import { z } from "zod";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { toggleCrawlerSource } from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const toggleSourceSchema = z.object({
  sourceKey: z.string().trim().min(1).max(128),
  enabled: z.boolean(),
}).strict();

export async function PATCH(request: Request) {
  try {
    const actor = await requireActor(request.headers, authorizationDependencies, "admin");
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) {
      throw new AppError("FORBIDDEN", "Nguồn yêu cầu không hợp lệ.", 403);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("CRAWLER_INPUT_INVALID", "JSON không hợp lệ.", 400);
    }
    const parsed = toggleSourceSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Dữ liệu bật/tắt nguồn không hợp lệ.", 400);
    }

    const updated = await toggleCrawlerSource({
      store: getServerCrawlerStore(),
      sourceKey: parsed.data.sourceKey,
      enabled: parsed.data.enabled,
      actorId: actor.id,
    });
    if (!updated) {
      throw new AppError("SOURCE_NOT_FOUND", "Không tìm thấy nguồn crawl này.", 404);
    }
    const response = apiSuccess({ rule: updated });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
