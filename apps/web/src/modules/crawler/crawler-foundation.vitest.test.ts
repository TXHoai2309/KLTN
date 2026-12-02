import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { crawledTransitCatalogSchema } from "../transit-catalog/transit-catalog-contract";
import {
  PoliteFetcher,
  runParallelByDomain,
  type FetcherLogEvent,
} from "../transit-crawler/polite-fetcher";
import { invalidateCrawlerCache, readActiveCatalog } from "./crawler-cache";
import {
  CRAWLER_LEASE_MS,
  CRAWLER_RETENTION_JOBS,
  CRAWLER_RETENTION_SNAPSHOTS,
  computeCatalogStaleness,
  targetsOverlap,
} from "./crawler-contract";
import { createInMemoryCrawlerStore } from "./crawler-store";
import {
  applyTransitExclusions,
  countTransitItems,
  runTransitCrawl,
  transitOperatorExclusionKey,
} from "./transit-runner";

const dummySchema = z.object({ items: z.array(z.string()) });

describe("Ticket 01 — Crawler Persistence Foundation, Parallel Fetcher & TRANSIT DB Snapshot", () => {
  beforeEach(() => {
    invalidateCrawlerCache();
  });

  it("runs distinct domains concurrently while serializing same-domain spacing and emitting log events", async () => {
    const sleepCalls: number[] = [];
    const events: FetcherLogEvent[] = [];
    let clockMs = Date.parse("2026-12-02T00:00:00.000Z");
    const timestampsByHost = new Map<string, number[]>();

    const mockFetch: typeof fetch = async input => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const list = timestampsByHost.get(url.host) ?? [];
      list.push(clockMs);
      timestampsByHost.set(url.host, list);

      if (url.pathname === "/robots.txt") {
        return new Response("User-agent: *\nAllow: /\nDisallow: /private/\n", { status: 200 });
      }
      if (url.pathname === "/cf-gate") {
        return new Response("<title>Just a moment...</title><div class='cf-turnstile'></div>", { status: 200 });
      }
      return new Response(`<html><title>OK ${url.pathname}</title><body>Hello</body></html>`, { status: 200 });
    };

    const fetcher = new PoliteFetcher({
      minDelayMs: 1200,
      fetcher: mockFetch,
      sleep: async ms => {
        sleepCalls.push(ms);
        clockMs += ms;
      },
      now: () => new Date(clockMs),
      onEvent: ev => events.push(ev),
    });

    const urls = [
      "https://alpha.example.vn/page-1",
      "https://beta.example.vn/page-1",
      "https://alpha.example.vn/page-2",
      "https://alpha.example.vn/private/secret",
      "https://beta.example.vn/cf-gate",
    ];

    const outcomes = await runParallelByDomain(urls, u => u, u => fetcher.fetchHtml(u));
    expect(outcomes.map(o => o.status)).toEqual([
      "OK",
      "OK",
      "OK",
      "BLOCKED_BY_POLICY",
      "BLOCKED_BY_POLICY",
    ]);
    expect(outcomes[3]?.status === "BLOCKED_BY_POLICY" && outcomes[3].reason).toBe("ROBOTS_DISALLOW");
    expect(outcomes[4]?.status === "BLOCKED_BY_POLICY" && outcomes[4].reason).toBe("ANTI_BOT_GATE");
    expect(sleepCalls.some(ms => ms >= 1200)).toBe(true);
    expect(events.some(e => e.phase === "robots")).toBe(true);
    expect(events.some(e => e.phase === "fetch_done" && e.status === "BLOCKED_BY_POLICY")).toBe(true);
  });

  it("enforces exclusive overlapping run locks (409), 6-minute stale lease expiry, and Idempotency-Key replay", async () => {
    let clockMs = Date.parse("2026-12-02T06:00:00.000Z");
    const store = createInMemoryCrawlerStore({ now: () => new Date(clockMs) });

    expect(targetsOverlap("ALL", "FLIGHTS")).toBe(true);
    expect(targetsOverlap("DAILY", "FUEL")).toBe(true);
    expect(targetsOverlap("DAILY", "LODGING")).toBe(false);

    const first = await store.acquireRunLock({
      target: "DAILY",
      trigger: "ADMIN",
      requestedById: "admin-1",
      idempotencyKey: "key-1",
      now: new Date(clockMs),
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Replay same Idempotency-Key returns the same job cleanly.
    const replayed = await store.acquireRunLock({
      target: "DAILY",
      trigger: "ADMIN",
      idempotencyKey: "key-1",
      now: new Date(clockMs + 5000),
    });
    expect(replayed.ok).toBe(true);
    if (replayed.ok) {
      expect(replayed.replayed).toBe(true);
      expect(replayed.job.id).toBe(first.job.id);
    }

    // Overlapping target (FLIGHTS overlaps DAILY) conflicts!
    const overlapping = await store.acquireRunLock({
      target: "FLIGHTS",
      trigger: "ADMIN",
      now: new Date(clockMs + 10_000),
    });
    expect(overlapping.ok).toBe(false);
    if (!overlapping.ok) {
      expect(overlapping.code).toBe("CONFLICT");
      expect(overlapping.activeJob.id).toBe(first.job.id);
    }

    // Non-overlapping target (LODGING does not overlap DAILY) is allowed!
    const independent = await store.acquireRunLock({
      target: "LODGING",
      trigger: "ADMIN",
      now: new Date(clockMs + 10_000),
    });
    expect(independent.ok).toBe(true);

    // After 6 minutes, crashed DAILY lease expires and FLIGHTS can acquire.
    clockMs += CRAWLER_LEASE_MS + 1000;
    const afterExpiry = await store.acquireRunLock({
      target: "FLIGHTS",
      trigger: "CRON",
      now: new Date(clockMs),
    });
    expect(afterExpiry.ok).toBe(true);
  });

  it("enforces Zod validation, >= 60% floor gate, atomic rollback, and 10-snapshot / 100-job retention", async () => {
    let clockMs = Date.parse("2026-12-02T06:00:00.000Z");
    const store = createInMemoryCrawlerStore({ now: () => new Date(clockMs) });

    // Seed 12 valid versions to verify retention keeps latest 10 (including active).
    const snapshotIds: string[] = [];
    for (let i = 1; i <= 12; i += 1) {
      clockMs += 60_000;
      const lock = await store.acquireRunLock({ target: "FUEL", trigger: "ADMIN", now: new Date(clockMs) });
      if (!lock.ok) throw new Error("expected lock");
      const pub = await store.publishSnapshot({
        kind: "FUEL",
        jobId: lock.job.id,
        payload: { items: Array.from({ length: 10 }, (_, idx) => `item-${i}-${idx}`) },
        schema: dummySchema,
        sourceCount: 2,
        itemCount: 10,
        carriedForwardSources: 0,
        crawledAt: new Date(clockMs).toISOString(),
      });
      expect(pub.ok).toBe(true);
      if (pub.ok) snapshotIds.push(pub.snapshot.id);
      await store.finishJob({
        jobId: lock.job.id,
        status: "COMPLETED",
        sourcesTotal: 2,
        sourcesOk: 2,
        sourcesBlocked: 0,
        sourcesError: 0,
        carriedForwardCount: 0,
        itemCount: 10,
        diffSummary: {},
        sourceAudit: [],
        summaryLog: "OK",
      });
    }

    const retained = await store.listSnapshots("FUEL", 50);
    expect(retained.length).toBe(CRAWLER_RETENTION_SNAPSHOTS);
    expect(retained[0]?.version).toBe(12);
    expect(retained[0]?.isActive).toBe(true);

    // Reject candidate below 60% floor (< 6 items when active has 10) and preserve v12 active!
    const lowLock = await store.acquireRunLock({ target: "FUEL", trigger: "ADMIN", now: new Date(clockMs + 10_000) });
    if (!lowLock.ok) throw new Error("expected lock");
    const rejected = await store.publishSnapshot({
      kind: "FUEL",
      jobId: lowLock.job.id,
      payload: { items: ["a", "b", "c", "d", "e"] },
      schema: dummySchema,
      sourceCount: 2,
      itemCount: 5,
      carriedForwardSources: 0,
      crawledAt: new Date(clockMs + 10_000).toISOString(),
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe("BELOW_MIN_FLOOR");
    await store.finishJob({
      jobId: lowLock.job.id,
      status: "FAILED",
      sourcesTotal: 2,
      sourcesOk: 1,
      sourcesBlocked: 0,
      sourcesError: 1,
      carriedForwardCount: 0,
      itemCount: 5,
      diffSummary: {},
      sourceAudit: [],
      summaryLog: "Rejected below floor",
      failureReason: "BELOW_MIN_FLOOR",
    });
    const stillActive = await store.getActiveSnapshot("FUEL");
    expect(stillActive?.version).toBe(12);

    // Rollback to v11 cleanly activates v11 and deactivates v12.
    const v11Id = snapshotIds[10]!;
    const rolled = await store.rollbackSnapshot("FUEL", v11Id);
    expect(rolled?.version).toBe(11);
    expect((await store.getActiveSnapshot("FUEL"))?.version).toBe(11);

    // Retention on CrawlJob caps at 100 unreferenced jobs.
    for (let j = 0; j < 110; j += 1) {
      clockMs += 1000;
      const lk = await store.acquireRunLock({ target: "ADMIN_UNITS", trigger: "CRON", now: new Date(clockMs) });
      if (!lk.ok) throw new Error("lock");
      await store.finishJob({
        jobId: lk.job.id,
        status: "COMPLETED",
        sourcesTotal: 1,
        sourcesOk: 1,
        sourcesBlocked: 0,
        sourcesError: 0,
        carriedForwardCount: 0,
        itemCount: 1,
        diffSummary: {},
        sourceAudit: [],
        summaryLog: "OK",
      });
    }
    const remainingJobs = await store.listJobs(200);
    // All 10 retained FUEL snapshot jobs + remaining unreferenced jobs within cap
    expect(remainingJobs.length).toBeLessThanOrEqual(CRAWLER_RETENTION_JOBS + CRAWLER_RETENTION_SNAPSHOTS);
  });

  it("carries forward enabled failing TRANSIT sources while skipping Admin-disabled sources", async () => {
    const mockFetch: typeof fetch = async input => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      // Simulate all coach/rail/wiki origins failing with HTTP 503 so carry-forward kicks in cleanly.
      return new Response("Service Unavailable", { status: 503 });
    };

    const fetcher = new PoliteFetcher({
      minDelayMs: 0,
      fetcher: mockFetch,
      sleep: async () => {},
    });

    const disabledKey = "transit:coach-tb-index";
    const result = await runTransitCrawl({
      fetcher,
      previousCatalog: CRAWLED_TRANSIT_CATALOG,
      disabledSourceKeys: new Set([disabledKey]),
      now: () => new Date("2026-12-02T07:00:00.000Z"),
    });

    // Disabled Thai Binh source was NOT carried forward!
    expect(result.catalog.coachCorridors.some(c => c.provinceId === "thai-binh")).toBe(false);
    // Enabled Ha Noi / Hai Phong / Nghe An & rail corridors WERE carried forward!
    expect(result.catalog.coachCorridors.some(c => c.provinceId === "ha-noi")).toBe(true);
    expect(result.catalog.railCorridors.length).toBe(3);
    expect(result.carriedForwardSources).toBeGreaterThan(0);
    expect(result.sourceAudit.find(a => a.sourceKey === disabledKey)?.status).toBe("DISABLED");
  });

  it("reads TRANSIT from DB snapshot, filters Crawler exclusions, computes >30d staleness, and falls back to static JSON", async () => {
    const store = createInMemoryCrawlerStore();
    const fallbackNow = new Date("2026-12-02T07:00:00.000Z");

    // 1. Empty DB -> falls back cleanly to static bundled JSON.
    const fromFallback = await readActiveCatalog({
      kind: "TRANSIT",
      store,
      schema: crawledTransitCatalogSchema,
      fallback: { data: CRAWLED_TRANSIT_CATALOG, crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt },
      now: () => fallbackNow,
      bypassCache: true,
    });
    expect(fromFallback.source).toBe("STATIC_FALLBACK");
    expect(fromFallback.data.coachCorridors.length).toBeGreaterThan(0);

    // 2. Publish DB snapshot + add Crawler exclusion for one operator.
    const lock = await store.acquireRunLock({ target: "TRANSIT", trigger: "ADMIN", now: fallbackNow });
    if (!lock.ok) throw new Error("lock");
    const oldDate = "2026-10-15T06:00:00.000Z"; // > 30 days before 2026-12-02 -> isStale = true
    await store.publishSnapshot({
      kind: "TRANSIT",
      jobId: lock.job.id,
      payload: CRAWLED_TRANSIT_CATALOG,
      schema: crawledTransitCatalogSchema,
      sourceCount: 18,
      itemCount: countTransitItems(CRAWLED_TRANSIT_CATALOG),
      carriedForwardSources: 0,
      crawledAt: oldDate,
    });

    const excludedKey = transitOperatorExclusionKey("ha-noi", "Nhà xe Bằng Phấn");
    await store.addExclusion({
      kind: "TRANSIT",
      itemKey: excludedKey,
      itemLabel: "Nhà xe Bằng Phấn",
      reason: "Kiểm thử ẩn nhà xe",
    });

    invalidateCrawlerCache("TRANSIT");
    const fromDb = await readActiveCatalog({
      kind: "TRANSIT",
      store,
      schema: crawledTransitCatalogSchema,
      fallback: { data: CRAWLED_TRANSIT_CATALOG, crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt },
      now: () => fallbackNow,
    });
    expect(fromDb.source).toBe("DB");
    expect(fromDb.version).toBe(1);
    expect(fromDb.staleness.isStale).toBe(true);
    expect(computeCatalogStaleness("FLIGHTS", "2026-11-28T00:00:00.000Z", fallbackNow).isStale).toBe(true);

    const filtered = applyTransitExclusions(fromDb.data, fromDb.excludedKeys);
    const hn = filtered.coachCorridors.find(c => c.provinceId === "ha-noi")!;
    expect(hn.operators.some(op => op.name === "Nhà xe Bằng Phấn")).toBe(false);
  });
});
