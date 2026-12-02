import { z } from "zod";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { crawlerKindSchema } from "@/modules/crawler/crawler-contract";
import { addCrawlerExclusion, removeCrawlerExclusion } from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const addExclusionSchema = z.object({
  kind: crawlerKindSchema,
  itemKey: z.string().trim().min(1).max(128),
  itemLabel: z.string().trim().min(1).max(160),
  reason: z.string().trim().max(300).nullable().optional(),
}).strict();

const removeExclusionSchema = z.object({
  kind: crawlerKindSchema,
  itemKey: z.string().trim().min(1).max(128),
}).strict();

function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new AppError("FORBIDDEN", "Nguồn yêu cầu không hợp lệ.", 403);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request.headers, authorizationDependencies, "admin");
    assertSameOrigin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("CRAWLER_INPUT_INVALID", "JSON không hợp lệ.", 400);
    }
    const parsed = addExclusionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Dữ liệu ẩn mục không hợp lệ.", 400);
    }

    const exclusion = await addCrawlerExclusion({
      store: getServerCrawlerStore(),
      kind: parsed.data.kind,
      itemKey: parsed.data.itemKey,
      itemLabel: parsed.data.itemLabel,
      reason: parsed.data.reason ?? null,
      actorId: actor.id,
    });
    const response = apiSuccess({ exclusion });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await requireActor(request.headers, authorizationDependencies, "admin");
    assertSameOrigin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("CRAWLER_INPUT_INVALID", "JSON không hợp lệ.", 400);
    }
    const parsed = removeExclusionSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Thiếu kind hoặc itemKey cần khôi phục.", 400);
    }

    const removed = await removeCrawlerExclusion({
      store: getServerCrawlerStore(),
      kind: parsed.data.kind,
      itemKey: parsed.data.itemKey,
    });
    const response = apiSuccess({ removed });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
