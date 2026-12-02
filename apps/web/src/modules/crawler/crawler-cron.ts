import { timingSafeEqual } from "node:crypto";
import { executeCrawlJob } from "./crawler-orchestrator";
import type { CrawlerStore } from "./crawler-store";

/**
 * Evaluates day-of-week strictly in `Asia/Ho_Chi_Minh`:
 * - Sunday (06:00 VN = Saturday 23:00 UTC): `ALL` (TRANSIT + LODGING + FLIGHTS + DINING + FUEL)
 * - Monday–Saturday: `DAILY` (FLIGHTS + FUEL)
 */
export function resolveVietnamCronTarget(now: Date = new Date()): "DAILY" | "ALL" {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "short",
  }).format(now);
  return weekday === "Sun" ? "ALL" : "DAILY";
}

function isAuthorizedCronBearer(authorizationHeader: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) return false;
  const actual = authorizationHeader ?? "";
  if (actual.length > 1024) return false;
  const expected = `Bearer ${secret}`;
  const actualBuf = Buffer.from(actual);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.byteLength !== expectedBuf.byteLength) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function createCrawlerCronHandler(dependencies: {
  secret: () => string | undefined;
  store: () => CrawlerStore;
  exploreDestinationNames?: () => Promise<readonly string[]>;
  execute?: typeof executeCrawlJob;
  now?: () => Date;
}) {
  const execute = dependencies.execute ?? executeCrawlJob;
  const now = dependencies.now ?? (() => new Date());

  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    if (!isAuthorizedCronBearer(request.headers.get("authorization"), dependencies.secret())) {
      return Response.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Unauthorized cron request." } },
        { status: 401, headers },
      );
    }

    const current = now();
    const target = resolveVietnamCronTarget(current);
    const vnDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(current);
    const idempotencyKey = `cron:${vnDate}:${target}`;

    try {
      const exploreDestinationNames =
        target === "ALL" && dependencies.exploreDestinationNames
          ? await dependencies.exploreDestinationNames()
          : undefined;
      const outcome = await execute({
        store: dependencies.store(),
        target,
        trigger: "CRON",
        requestedById: null,
        idempotencyKey,
        exploreDestinationNames,
        now: () => current,
      });

      if (!outcome.ok) {
        return Response.json(
          {
            success: false,
            error: {
              code: "CRAWLER_LOCK_CONFLICT",
              message: "Another overlapping crawl job is already running.",
              activeJobId: outcome.activeJob.id,
            },
          },
          { status: 409, headers },
        );
      }

      return Response.json(
        {
          success: true,
          data: {
            target,
            replayed: outcome.replayed,
            jobId: outcome.job.id,
            status: outcome.job.status,
            sourcesTotal: outcome.job.sourcesTotal,
            sourcesOk: outcome.job.sourcesOk,
            sourcesBlocked: outcome.job.sourcesBlocked,
            sourcesError: outcome.job.sourcesError,
            carriedForwardCount: outcome.job.carriedForwardCount,
            itemCount: outcome.job.itemCount,
          },
        },
        { status: 200, headers },
      );
    } catch {
      return Response.json(
        { success: false, error: { code: "CRON_EXECUTION_FAILED", message: "Crawler cron execution failed." } },
        { status: 500, headers },
      );
    }
  };
}
