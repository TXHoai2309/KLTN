import { z } from "zod";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { crawlerKindSchema } from "@/modules/crawler/crawler-contract";
import { rollbackCrawlerSnapshot } from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rollbackBodySchema = z.object({
  kind: crawlerKindSchema,
  snapshotId: z.string().trim().min(1).max(128),
}).strict();

export async function POST(request: Request) {
  try {
    await requireActor(request.headers, authorizationDependencies, "admin");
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
    const parsed = rollbackBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Thiếu thông tin snapshot cần khôi phục.", 400);
    }

    const restored = await rollbackCrawlerSnapshot({
      store: getServerCrawlerStore(),
      kind: parsed.data.kind,
      snapshotId: parsed.data.snapshotId,
    });
    if (!restored) {
      throw new AppError("SNAPSHOT_NOT_FOUND", "Không tìm thấy phiên bản snapshot này.", 404);
    }
    const response = apiSuccess({ snapshot: restored });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
