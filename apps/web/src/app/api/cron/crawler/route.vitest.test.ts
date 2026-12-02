import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { createCrawlerCronHandler, resolveVietnamCronTarget } from "@/modules/crawler/crawler-cron";
import type { ExecuteCrawlResult } from "@/modules/crawler/crawler-orchestrator";
import { createInMemoryCrawlerStore } from "@/modules/crawler/crawler-store";

const SECRET = "cron-super-secret-value-at-least-32-chars-0123456789";

describe("Daily 06:00 VN Vercel Cron /api/cron/crawler (Ticket 10)", () => {
  it("evaluates day-of-week strictly in Asia/Ho_Chi_Minh (Saturday 23:00 UTC = Sunday 06:00 VN -> ALL; Sunday 23:00 UTC = Monday 06:00 VN -> DAILY)", () => {
    // 2026-12-05 is Saturday; 23:00 UTC = 2026-12-06 06:00 Asia/Ho_Chi_Minh (Sunday!)
    expect(resolveVietnamCronTarget(new Date("2026-12-05T23:00:00.000Z"))).toBe("ALL");
    // 2026-12-06 is Sunday; 23:00 UTC = 2026-12-07 06:00 Asia/Ho_Chi_Minh (Monday!)
    expect(resolveVietnamCronTarget(new Date("2026-12-06T23:00:00.000Z"))).toBe("DAILY");
    // 2026-12-02 is Wednesday; 23:00 UTC = 2026-12-03 06:00 VN (Thursday!)
    expect(resolveVietnamCronTarget(new Date("2026-12-02T23:00:00.000Z"))).toBe("DAILY");
  });

  it("rejects missing, short, or mismatched CRON_SECRET Bearer headers with 401 and never leaks secret", async () => {
    const store = createInMemoryCrawlerStore();
    const executeSpy = vi.fn();
    const handler = createCrawlerCronHandler({
      secret: () => SECRET,
      store: () => store,
      execute: executeSpy as never,
    });

    for (const authHeader of [null, "", "Bearer wrong-secret", `Basic ${SECRET}`]) {
      const req = new Request("https://app.test/api/cron/crawler", {
        method: "GET",
        headers: authHeader !== null ? { authorization: authHeader } : {},
      });
      const res = await handler(req);
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain(SECRET);
    }

    const noSecretHandler = createCrawlerCronHandler({
      secret: () => undefined,
      store: () => store,
      execute: executeSpy as never,
    });
    const resNoSecret = await noSecretHandler(
      new Request("https://app.test/api/cron/crawler", { headers: { authorization: `Bearer ${SECRET}` } }),
    );
    expect(resNoSecret.status).toBe(401);
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it("runs DAILY on Mon-Sat VN and ALL on Sunday VN with trigger = CRON, returning 409 on lock conflict", async () => {
    const store = createInMemoryCrawlerStore();
    const executeSpy = vi.fn(async (opts): Promise<ExecuteCrawlResult> => ({
      ok: true,
      replayed: false,
      summaryLog: "done",
      job: {
        id: "job-cron-1",
        target: opts.target,
        trigger: opts.trigger,
        requestedById: null,
        idempotencyKey: opts.idempotencyKey ?? null,
        status: "COMPLETED",
        leaseExpiresAt: new Date().toISOString(),
        sourcesTotal: 10,
        sourcesOk: 10,
        sourcesBlocked: 0,
        sourcesError: 0,
        carriedForwardCount: 0,
        itemCount: 42,
        diffSummary: {},
        sourceAudit: [],
        summaryLog: "done",
        failureReason: null,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      },
    }));

    // Sunday 06:00 VN (Saturday 23:00 UTC) -> ALL
    const sundayHandler = createCrawlerCronHandler({
      secret: () => SECRET,
      store: () => store,
      execute: executeSpy as never,
      now: () => new Date("2026-12-05T23:00:00.000Z"),
    });
    const sundayRes = await sundayHandler(
      new Request("https://app.test/api/cron/crawler", { headers: { authorization: `Bearer ${SECRET}` } }),
    );
    expect(sundayRes.status).toBe(200);
    expect(await sundayRes.json()).toMatchObject({ success: true, data: { target: "ALL", itemCount: 42 } });
    expect(executeSpy).toHaveBeenCalledWith(expect.objectContaining({ target: "ALL", trigger: "CRON" }));

    // Monday 06:00 VN (Sunday 23:00 UTC) -> DAILY
    const mondayHandler = createCrawlerCronHandler({
      secret: () => SECRET,
      store: () => store,
      execute: executeSpy as never,
      now: () => new Date("2026-12-06T23:00:00.000Z"),
    });
    const mondayRes = await mondayHandler(
      new Request("https://app.test/api/cron/crawler", { headers: { authorization: `Bearer ${SECRET}` } }),
    );
    expect(mondayRes.status).toBe(200);
    expect(await mondayRes.json()).toMatchObject({ success: true, data: { target: "DAILY" } });
    expect(executeSpy).toHaveBeenLastCalledWith(expect.objectContaining({ target: "DAILY", trigger: "CRON" }));

    // Conflict -> 409
    const conflictHandler = createCrawlerCronHandler({
      secret: () => SECRET,
      store: () => store,
      execute: (async () => ({
        ok: false,
        code: "CONFLICT",
        activeJob: { id: "active-1" },
      })) as never,
    });
    const conflictRes = await conflictHandler(
      new Request("https://app.test/api/cron/crawler", { headers: { authorization: `Bearer ${SECRET}` } }),
    );
    expect(conflictRes.status).toBe(409);
  });

  it("declares the single daily 06:00 VN cron ('0 23 * * *') in root vercel.json", () => {
    const rootVercel = JSON.parse(readFileSync(resolve(process.cwd(), "../../vercel.json"), "utf8")) as {
      crons?: Array<{ path: string; schedule: string }>;
    };
    expect(rootVercel.crons).toEqual([
      { path: "/api/cron/crawler", schedule: "0 23 * * *" },
    ]);
  });
});
