import { z } from "zod";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import {
  removeCrawlerItemOverride,
  upsertCrawlerItemOverride,
} from "@/modules/crawler/crawler-orchestrator";
import { getServerCrawlerStore } from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const placeOverrideKindSchema = z.enum(["LODGING", "DINING", "ACTIVITIES", "RENTALS"]);

const upsertOverrideSchema = z
  .object({
    kind: placeOverrideKindSchema,
    itemKey: z.string().trim().min(1).max(200),
    itemLabel: z.string().trim().min(1).max(200),
    googleMapsUrl: z.string().trim().min(10).max(1000),
    latitude: z.number().finite().nullable().optional(),
    longitude: z.number().finite().nullable().optional(),
    note: z.string().trim().max(400).nullable().optional(),
  })
  .strict();

const removeOverrideSchema = z
  .object({
    kind: placeOverrideKindSchema,
    itemKey: z.string().trim().min(1).max(200),
  })
  .strict();

function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new AppError("FORBIDDEN", "Nguồn yêu cầu không hợp lệ.", 403);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor(request.headers, authorizationDependencies, "admin");
    assertSameOrigin(request);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError("CRAWLER_INPUT_INVALID", "JSON không hợp lệ.", 400);
    }
    const parsed = upsertOverrideSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Dữ liệu ghim Google Maps không hợp lệ.", 400);
    }

    const result = await upsertCrawlerItemOverride({
      store: getServerCrawlerStore(),
      kind: parsed.data.kind,
      itemKey: parsed.data.itemKey,
      itemLabel: parsed.data.itemLabel,
      googleMapsUrl: parsed.data.googleMapsUrl,
      latitude: parsed.data.latitude ?? null,
      longitude: parsed.data.longitude ?? null,
      note: parsed.data.note ?? null,
      actorId: actor.id,
    });
    if (!result.ok) {
      throw new AppError("CRAWLER_INPUT_INVALID", result.reason, 400);
    }
    const response = apiSuccess({ override: result.override });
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
    const parsed = removeOverrideSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Thiếu kind hoặc itemKey cần gỡ ghim.", 400);
    }

    const removed = await removeCrawlerItemOverride({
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
