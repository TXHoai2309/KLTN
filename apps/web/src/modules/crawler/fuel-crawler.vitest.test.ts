import { beforeEach, describe, expect, it, vi } from "vitest";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { createSnapshotFuelPriceLookup } from "../tripsage-chat/tripsage-fuel-price";
import { invalidateCrawlerCache } from "./crawler-cache";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { crawledFuelCatalogSchema, fuelItemExclusionKey } from "./fuel-contract";
import {
  WEBGIA_FUEL_URL,
  parsePetrolimexFuelJson,
  parseWebgiaFuelHtml,
  runFuelCrawl,
} from "./fuel-runner";

const PETRO_SAMPLE = {
  Objects: [
    { Title: "DO 0,05S-II", Zone1Price: 24960, Zone2Price: 25450, LastModified: "2026-11-26T07:52:17Z" },
    { Title: "Xăng E5 RON 92-II", Zone1Price: 18390, Zone2Price: 18750, LastModified: "2026-11-26T07:49:33Z" },
    { Title: "Xăng E10 RON 95-III", Zone1Price: 19050, Zone2Price: 19430, LastModified: "2026-11-26T07:48:37Z" },
    { Title: "Bad Item", Zone2Price: 99 },
  ],
};

const WEBGIA_SAMPLE_HTML = `
<html><body>
  <table>
    <thead><tr><th>Sản phẩm</th><th>Vùng 1</th><th>Vùng 2</th></tr></thead>
    <tbody>
      <tr><td>Xăng E10 RON 95 mức 3</td><td>19.050</td><td>19.430</td></tr>
      <tr><td>Xăng E5 RON 92 mức 2</td><td>18.390</td><td>18.750</td></tr>
      <tr><td>Dầu DO 0,05S mức 2</td><td>24.960</td><td>25.450</td></tr>
    </tbody>
  </table>
</body></html>`;

describe("Ticket 03 — Daily Zone 2 Fuel Price Crawler (FUEL) & DB Lookup", () => {
  beforeEach(() => {
    invalidateCrawlerCache("FUEL");
  });

  it("parses Petrolimex JSON and Webgia HTML backup cleanly while rejecting invalid prices", () => {
    const petroItems = parsePetrolimexFuelJson(PETRO_SAMPLE, "2026-12-02T06:00:00.000Z");
    expect(petroItems).toHaveLength(3);
    expect(petroItems.find(i => i.fuelName.includes("RON 92"))?.zone2VndPerLiter).toBe(18750);
    expect(petroItems.find(i => i.fuelName.includes("DO"))?.isPetrol).toBe(false);

    const webgiaItems = parseWebgiaFuelHtml(WEBGIA_SAMPLE_HTML, "2026-12-02T06:00:00.000Z");
    expect(webgiaItems).toHaveLength(3);
    expect(webgiaItems.find(i => i.fuelName.includes("RON 95"))?.zone2VndPerLiter).toBe(19430);
    expect(webgiaItems.find(i => i.fuelName.includes("RON 92"))?.isPetrol).toBe(true);
  });

  it("falls back automatically to Webgia HTML when Petrolimex fails, and carries forward if both fail", async () => {
    const fetcherBackup = new PoliteFetcher({
      minDelayMs: 0,
      sleep: async () => {},
      fetcher: async input => {
        const url = String(input);
        if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
        if (url.includes("petrolimex.com.vn")) return new Response("Down", { status: 503 });
        if (url === WEBGIA_FUEL_URL) return new Response(WEBGIA_SAMPLE_HTML, { status: 200 });
        return new Response("Not Found", { status: 404 });
      },
    });

    const backupRun = await runFuelCrawl({
      fetcher: fetcherBackup,
      now: () => new Date("2026-12-02T06:00:00.000Z"),
    });
    expect(backupRun.catalog.primarySourceLabel).toContain("Webgia");
    expect(backupRun.catalog.items.some(i => i.zone2VndPerLiter === 18750)).toBe(true);
    expect(backupRun.carriedForwardSources).toBe(0);

    // Both failing -> carries forward cleanly from previous snapshot
    const fetcherAllDown = new PoliteFetcher({
      minDelayMs: 0,
      sleep: async () => {},
      fetcher: async input => {
        if (String(input).endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
        return new Response("Down", { status: 503 });
      },
    });
    const carried = await runFuelCrawl({
      fetcher: fetcherAllDown,
      previousCatalog: backupRun.catalog,
      now: () => new Date("2026-12-03T06:00:00.000Z"),
    });
    expect(carried.carriedForwardSources).toBe(1);
    expect(carried.catalog.items.length).toBe(backupRun.catalog.items.length);
  });

  it("reads active DB FUEL snapshot with zero outbound HTTP, respects exclusions, and flags >3d staleness", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const store = createInMemoryCrawlerStore();
      const now = new Date("2026-12-10T06:00:00.000Z");

      // Empty DB -> serves static fallback without hitting network
      const lookup = createSnapshotFuelPriceLookup({ store, now: () => now });
      const fallback = await lookup();
      expect(fallback?.vndPerLiter).toBe(18750);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Publish stale DB snapshot (5 days old > 3d threshold) + exclude E5 RON 92 -> picks RON 95-III
      const lock = await store.acquireRunLock({ target: "FUEL", trigger: "CRON", now });
      if (!lock.ok) throw new Error("expected lock");
      await store.publishSnapshot({
        kind: "FUEL",
        jobId: lock.job.id,
        payload: {
          schemaVersion: "1.0",
          generatedAt: "2026-12-05T00:00:00.000Z",
          primarySourceLabel: "Petrolimex vùng 2",
          items: parsePetrolimexFuelJson(PETRO_SAMPLE, "2026-12-05T00:00:00.000Z"),
        },
        schema: crawledFuelCatalogSchema,
        sourceCount: 1,
        itemCount: 3,
        carriedForwardSources: 0,
        crawledAt: "2026-12-05T00:00:00.000Z",
      });
      await store.addExclusion({
        kind: "FUEL",
        itemKey: fuelItemExclusionKey("Xăng E5 RON 92-II"),
        itemLabel: "Xăng E5 RON 92-II",
      });
      invalidateCrawlerCache("FUEL");

      const fromDb = await lookup();
      expect(fromDb?.vndPerLiter).toBe(19430);
      expect(fromDb?.isStale).toBe(true);
      expect(fromDb?.source).toContain("có thể đã thay đổi");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
