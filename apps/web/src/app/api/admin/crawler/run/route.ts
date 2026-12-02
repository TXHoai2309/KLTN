import { z } from "zod";
import { requireActor } from "@/server/authorization/guard";
import { authorizationDependencies } from "@/server/authorization/server";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { requireIdempotencyKey } from "@/server/http/idempotency";
import { crawlerTargetSchema, formatVietnamDateDdMmYyyy } from "@/modules/crawler/crawler-contract";
import { executeCrawlJob, type CrawlerStreamEvent } from "@/modules/crawler/crawler-orchestrator";
import {
  getLiveExploreDestinationNames,
  getServerCrawlerStore,
} from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const runRequestSchema = z.object({
  target: crawlerTargetSchema,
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
    const idempotencyKey = requireIdempotencyKey(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new AppError("CRAWLER_INPUT_INVALID", "Nội dung JSON không hợp lệ.", 400);
    }
    const parsed = runRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("CRAWLER_INPUT_INVALID", "Mục tiêu thu thập không hợp lệ.", 400);
    }

    const store = getServerCrawlerStore();
    const target = parsed.data.target;

    // Pre-check lock synchronously so we can return a clean HTTP 409 JSON response before starting SSE stream!
    const preLock = await store.acquireRunLock({
      target,
      trigger: "ADMIN",
      requestedById: actor.id,
      idempotencyKey,
    });

    if (!preLock.ok) {
      const startedAtLabel = new Date(preLock.activeJob.startedAt).toLocaleTimeString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const startedDate = formatVietnamDateDdMmYyyy(preLock.activeJob.startedAt);
      return Response.json(
        {
          success: false,
          error: {
            code: "CRAWLER_LOCK_CONFLICT",
            message: `Đang có tiến trình thu thập "${preLock.activeJob.target}" chạy từ ${startedAtLabel} (${startedDate}). Vui lòng chờ hoàn tất trước khi chạy lại.`,
            activeJob: preLock.activeJob,
          },
        },
        { status: 409, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const writeEvent = (ev: CrawlerStreamEvent) => {
          try {
            controller.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`));
          } catch {
            // Stream closed by client; allow server job to finish cleanly.
          }
        };

        try {
          if (preLock.replayed) {
            writeEvent({
              type: "started",
              jobId: preLock.job.id,
              target,
              kinds: [],
              replayed: true,
              at: new Date().toISOString(),
            });
            writeEvent({
              type: "done",
              job: preLock.job,
              summaryLog: preLock.job.summaryLog || "Yêu cầu trùng Idempotency-Key — trả về kết quả lần chạy trước.",
              at: new Date().toISOString(),
            });
            controller.close();
            return;
          }

          // Pass a store wrapper that reuses the already-acquired lock once so executeCrawlJob doesn't double-lock.
          let reused = false;
          const lockedStore: typeof store = {
            ...store,
            acquireRunLock: async () => {
              if (!reused) {
                reused = true;
                return preLock;
              }
              return store.acquireRunLock({ target, trigger: "ADMIN", requestedById: actor.id, idempotencyKey });
            },
          };

          const exploreDestinationNames =
            target === "ACTIVITIES" || target === "ALL"
              ? await getLiveExploreDestinationNames()
              : undefined;

          await executeCrawlJob({
            store: lockedStore,
            target,
            trigger: "ADMIN",
            requestedById: actor.id,
            idempotencyKey,
            exploreDestinationNames,
            onEvent: writeEvent,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Lỗi chạy crawler.";
          writeEvent({ type: "error", message: msg, jobId: preLock.job.id, at: new Date().toISOString() });
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "private, no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
