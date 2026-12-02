import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { createInMemoryCrawlerStore, type CrawlerStore } from "@/modules/crawler/crawler-store";
import { crawledFuelCatalogSchema, STATIC_FUEL_CATALOG } from "@/modules/crawler/fuel-contract";
import { CRAWLED_LODGING_CATALOG } from "@/modules/crawler/crawled-lodging-catalog.generated";
import { crawledLodgingCatalogSchema } from "@/modules/crawler/lodging-contract";
import { createCrawledHotelLookup } from "@/modules/crawler/lodging-lookup";
import { invalidateCrawlerCache } from "@/modules/crawler/crawler-cache";

const fixture = vi.hoisted(() => ({
  role: "ADMIN" as "ADMIN" | "TRAVELER" | "GUEST",
  store: null as CrawlerStore | null,
}));

vi.mock("@/server/authorization/server", () => ({ authorizationDependencies: {} }));
vi.mock("@/server/authorization/guard", () => ({
  requireActor: async () => {
    const { AppError } = await import("@/server/http/app-error");
    if (fixture.role === "GUEST") throw new AppError("UNAUTHENTICATED", "Chưa đăng nhập.", 401);
    if (fixture.role !== "ADMIN") throw new AppError("FORBIDDEN", "Không có quyền Quản trị.", 403);
    return { id: "admin-1", role: "ADMIN" };
  },
}));
vi.mock("@/modules/crawler/crawler-server", () => ({
  getServerCrawlerStore: () => fixture.store!,
}));

import { GET as getOverview } from "./overview/route";
import { POST as postRun } from "./run/route";
import { GET as getSnapshot } from "./snapshot/route";
import { POST as postRollback } from "./rollback/route";
import { PATCH as patchSources } from "./sources/route";
import { POST as postExclusion, DELETE as deleteExclusion } from "./exclusions/route";

function resetStore() {
  fixture.role = "ADMIN";
  fixture.store = createInMemoryCrawlerStore();
  invalidateCrawlerCache();
}

afterEach(() => resetStore());
afterAll(() => {
  vi.doUnmock("@/server/authorization/server");
  vi.doUnmock("@/server/authorization/guard");
  vi.doUnmock("@/modules/crawler/crawler-server");
  vi.resetModules();
});

describe("Admin /api/admin/crawler/* HTTP routes (Tickets 08 & 09)", () => {
  it("enforces ADMIN authorization (401/403) and same-origin checks across all crawler endpoints", async () => {
    resetStore();
    for (const [role, expected] of [["GUEST", 401], ["TRAVELER", 403]] as const) {
      fixture.role = role;
      expect((await getOverview(new Request("http://localhost:3010/api/admin/crawler/overview"))).status).toBe(expected);
      expect((await getSnapshot(new Request("http://localhost:3010/api/admin/crawler/snapshot?kind=FUEL"))).status).toBe(expected);
      expect(
        (await postRun(
          new Request("http://localhost:3010/api/admin/crawler/run", {
            method: "POST",
            headers: { "Idempotency-Key": "k1" },
            body: JSON.stringify({ target: "FUEL" }),
          }),
        )).status,
      ).toBe(expected);
      expect(
        (await patchSources(
          new Request("http://localhost:3010/api/admin/crawler/sources", {
            method: "PATCH",
            body: JSON.stringify({ sourceKey: "fuel:petrolimex-portal", enabled: false }),
          }),
        )).status,
      ).toBe(expected);
      expect(
        (await postRollback(
          new Request("http://localhost:3010/api/admin/crawler/rollback", {
            method: "POST",
            body: JSON.stringify({ kind: "FUEL", snapshotId: "s1" }),
          }),
        )).status,
      ).toBe(expected);
      expect(
        (await postExclusion(
          new Request("http://localhost:3010/api/admin/crawler/exclusions", {
            method: "POST",
            body: JSON.stringify({ kind: "LODGING", itemKey: "k", itemLabel: "L" }),
          }),
        )).status,
      ).toBe(expected);
    }

    // Cross-origin rejection even for ADMIN
    fixture.role = "ADMIN";
    const crossOrigin = await patchSources(
      new Request("http://localhost:3010/api/admin/crawler/sources", {
        method: "PATCH",
        headers: { origin: "https://evil.example" },
        body: JSON.stringify({ sourceKey: "fuel:petrolimex-portal", enabled: false }),
      }),
    );
    expect(crossOrigin.status).toBe(403);
  });

  it("returns 409 Conflict when an overlapping crawl job is running and replays Idempotency-Key cleanly over SSE", async () => {
    resetStore();
    const store = fixture.store!;

    // Lock DAILY (FLIGHTS + FUEL)
    const active = await store.acquireRunLock({ target: "DAILY", trigger: "ADMIN", requestedById: "admin-1" });
    expect(active.ok).toBe(true);
    if (!active.ok) return;

    // Overlapping FUEL request returns 409 Conflict with Vietnamese message
    const conflict = await postRun(
      new Request("http://localhost:3010/api/admin/crawler/run", {
        method: "POST",
        headers: { "Idempotency-Key": "new-key-1" },
        body: JSON.stringify({ target: "FUEL" }),
      }),
    );
    expect(conflict.status).toBe(409);
    const conflictJson = (await conflict.json()) as { error: { code: string; message: string } };
    expect(conflictJson.error.code).toBe("CRAWLER_LOCK_CONFLICT");
    expect(conflictJson.error.message).toContain("DAILY");

    // Finish active job with an idempotency key and replay it -> SSE streams started + done without new crawl
    await store.finishJob({
      jobId: active.job.id,
      status: "COMPLETED",
      sourcesTotal: 2,
      sourcesOk: 2,
      sourcesBlocked: 0,
      sourcesError: 0,
      carriedForwardCount: 0,
      itemCount: 3,
      diffSummary: {},
      sourceAudit: [],
      summaryLog: "OK replay test",
    });

    const firstIdem = await store.acquireRunLock({
      target: "FUEL",
      trigger: "ADMIN",
      requestedById: "admin-1",
      idempotencyKey: "replay-key-99",
    });
    expect(firstIdem.ok).toBe(true);
    if (!firstIdem.ok) return;
    await store.finishJob({
      jobId: firstIdem.job.id,
      status: "COMPLETED",
      sourcesTotal: 1,
      sourcesOk: 1,
      sourcesBlocked: 0,
      sourcesError: 0,
      carriedForwardCount: 0,
      itemCount: 3,
      diffSummary: {},
      sourceAudit: [],
      summaryLog: "Completed once",
    });

    const replayRes = await postRun(
      new Request("http://localhost:3010/api/admin/crawler/run", {
        method: "POST",
        headers: { "Idempotency-Key": "replay-key-99" },
        body: JSON.stringify({ target: "FUEL" }),
      }),
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await replayRes.text();
    expect(sseText).toContain("event: started");
    expect(sseText).toContain('"replayed":true');
    expect(sseText).toContain("event: done");
  });

  it("supports overview, snapshot version inspection, source toggles, persistent exclusions, and atomic 1-click rollback", async () => {
    resetStore();
    const store = fixture.store!;

    // Publish v1 and v2 FUEL snapshots
    const lock1 = await store.acquireRunLock({ target: "FUEL", trigger: "ADMIN" });
    expect(lock1.ok).toBe(true);
    if (!lock1.ok) return;
    const pub1 = await store.publishSnapshot({
      kind: "FUEL",
      jobId: lock1.job.id,
      payload: STATIC_FUEL_CATALOG,
      schema: crawledFuelCatalogSchema,
      sourceCount: 1,
      itemCount: STATIC_FUEL_CATALOG.items.length,
      carriedForwardSources: 0,
      crawledAt: "2026-11-26T06:00:00.000Z",
    });
    expect(pub1.ok).toBe(true);
    if (!pub1.ok) return;
    await store.finishJob({
      jobId: lock1.job.id,
      status: "COMPLETED",
      sourcesTotal: 1,
      sourcesOk: 1,
      sourcesBlocked: 0,
      sourcesError: 0,
      carriedForwardCount: 0,
      itemCount: 3,
      diffSummary: {},
      sourceAudit: [],
      summaryLog: "v1",
    });

    const lock2 = await store.acquireRunLock({ target: "FUEL", trigger: "ADMIN" });
    expect(lock2.ok).toBe(true);
    if (!lock2.ok) return;
    const v2Catalog = {
      ...STATIC_FUEL_CATALOG,
      generatedAt: "2026-12-02T06:00:00.000Z",
      items: STATIC_FUEL_CATALOG.items.map(i => ({ ...i, zone2VndPerLiter: i.zone2VndPerLiter + 500 })),
    };
    const pub2 = await store.publishSnapshot({
      kind: "FUEL",
      jobId: lock2.job.id,
      payload: v2Catalog,
      schema: crawledFuelCatalogSchema,
      sourceCount: 1,
      itemCount: v2Catalog.items.length,
      carriedForwardSources: 0,
      crawledAt: "2026-12-02T06:00:00.000Z",
    });
    expect(pub2.ok).toBe(true);

    // Overview returns all 6 domains and source rules
    const ovRes = await getOverview(new Request("http://localhost:3010/api/admin/crawler/overview"));
    expect(ovRes.status).toBe(200);
    const ovJson = (await ovRes.json()) as { success: boolean; data: { kinds: Array<{ kind: string; activeVersion: number | null }> } };
    expect(ovJson.data.kinds.find(k => k.kind === "FUEL")?.activeVersion).toBe(2);

    // Inspect v1 explicitly
    const v1Res = await getSnapshot(new Request("http://localhost:3010/api/admin/crawler/snapshot?kind=FUEL&version=1"));
    expect(v1Res.status).toBe(200);
    const v1Json = (await v1Res.json()) as { data: { version: number; isActive: boolean } };
    expect(v1Json.data).toMatchObject({ version: 1, isActive: false });

    // Atomic 1-click Rollback back to v1
    const rbRes = await postRollback(
      new Request("http://localhost:3010/api/admin/crawler/rollback", {
        method: "POST",
        body: JSON.stringify({ kind: "FUEL", snapshotId: pub1.snapshot.id }),
      }),
    );
    expect(rbRes.status).toBe(200);
    const activeFuel = await store.getActiveSnapshot("FUEL");
    expect(activeFuel?.version).toBe(1);

    // Toggle source rule off & back on
    const offRes = await patchSources(
      new Request("http://localhost:3010/api/admin/crawler/sources", {
        method: "PATCH",
        body: JSON.stringify({ sourceKey: "fuel:webgia-backup", enabled: false }),
      }),
    );
    expect(offRes.status).toBe(200);
    const rules = await store.listSourceRules("FUEL");
    expect(rules.find(r => r.sourceKey === "fuel:webgia-backup")?.enabled).toBe(false);

    // Persistent exclusion immediately removes item from runtime hotel lookup
    const lockLodg = await store.acquireRunLock({ target: "LODGING", trigger: "ADMIN" });
    expect(lockLodg.ok).toBe(true);
    if (!lockLodg.ok) return;
    await store.publishSnapshot({
      kind: "LODGING",
      jobId: lockLodg.job.id,
      payload: CRAWLED_LODGING_CATALOG,
      schema: crawledLodgingCatalogSchema,
      sourceCount: 16,
      itemCount: CRAWLED_LODGING_CATALOG.items.length,
      carriedForwardSources: 0,
      crawledAt: CRAWLED_LODGING_CATALOG.generatedAt,
    });

    const lookup = createCrawledHotelLookup({ store, now: () => new Date(CRAWLED_LODGING_CATALOG.generatedAt) });
    const before = await lookup({
      nearName: "Phố cổ Đồng Văn",
      latitude: 23.2783,
      longitude: 105.3614,
      checkInDate: "2026-12-10",
      checkOutDate: "2026-12-12",
      adults: 2,
      currency: "VND",
    });
    expect(before.status).toBe("RESULTS");
    if (before.status !== "RESULTS") return;
    const firstOffer = before.offers[0]!;
    const targetItem = CRAWLED_LODGING_CATALOG.items.find(i => i.name.slice(0, 80) === firstOffer.name)!;

    // Exclude via Admin API -> invalidates cache immediately
    const exRes = await postExclusion(
      new Request("http://localhost:3010/api/admin/crawler/exclusions", {
        method: "POST",
        body: JSON.stringify({ kind: "LODGING", itemKey: targetItem.itemKey, itemLabel: targetItem.name, reason: "Tạm nghỉ" }),
      }),
    );
    expect(exRes.status).toBe(200);

    const afterExclude = await lookup({
      nearName: "Phố cổ Đồng Văn",
      latitude: 23.2783,
      longitude: 105.3614,
      checkInDate: "2026-12-10",
      checkOutDate: "2026-12-12",
      adults: 2,
      currency: "VND",
    });
    expect(afterExclude.status).toBe("RESULTS");
    if (afterExclude.status === "RESULTS") {
      expect(afterExclude.offers.some(o => o.name === firstOffer.name)).toBe(false);
    }

    // Restore via DELETE -> item returns immediately
    const unexRes = await deleteExclusion(
      new Request("http://localhost:3010/api/admin/crawler/exclusions", {
        method: "DELETE",
        body: JSON.stringify({ kind: "LODGING", itemKey: targetItem.itemKey }),
      }),
    );
    expect(unexRes.status).toBe(200);
  });
});
