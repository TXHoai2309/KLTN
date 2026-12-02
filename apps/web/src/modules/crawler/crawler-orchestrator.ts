import { z } from "zod";
import {
  STATIC_PROVINCE_08_SNAPSHOT,
  adminUnitsSnapshotSchema,
} from "../destination/tuyen-quang-communes.generated";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { crawledTransitCatalogSchema } from "../transit-catalog/transit-catalog-contract";
import { PoliteFetcher, type FetcherLogEvent } from "../transit-crawler/polite-fetcher";
import { ADMIN_UNITS_SOURCE_DEFINITIONS, runAdminUnitsSync } from "./admin-units-runner";
import { applyItemOverridesToPayload, invalidateCrawlerCache } from "./crawler-cache";
import {
  CRAWLER_KINDS,
  CRAWLER_KIND_LABELS,
  computeCatalogStaleness,
  expandTargetToKinds,
  type CatalogStalenessInfo,
  type CrawlJobRecord,
  type CrawledSnapshotRecord,
  type CrawlerDiffSummary,
  type CrawlerItemExclusionRecord,
  type CrawlerKind,
  type CrawlerSourceAuditRow,
  type CrawlerSourceDefinition,
  type CrawlerTarget,
  type CrawlerTrigger,
} from "./crawler-contract";
import { resolveAdminGoogleMapsOverride, type GeocodeProviders } from "./crawler-geocoder";
import type { CrawlerItemOverrideRecord, CrawlerStore } from "./crawler-store";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";
import { CRAWLED_DINING_CATALOG } from "./crawled-dining-catalog.generated";
import { CRAWLED_FLIGHTS_CATALOG } from "./crawled-flights-catalog.generated";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { CRAWLED_RENTALS_CATALOG } from "./crawled-rentals-catalog.generated";
import { crawledActivitiesCatalogSchema } from "./activities-contract";
import { ACTIVITIES_CRAWLER_SOURCE_DEFINITIONS, runActivitiesCrawl } from "./activities-runner";
import { crawledDiningCatalogSchema } from "./dining-contract";
import { DINING_CRAWLER_SOURCE_DEFINITIONS, runDiningCrawl } from "./dining-runner";
import { crawledFlightsCatalogSchema } from "./flights-contract";
import { FLIGHT_CRAWLER_SOURCE_DEFINITIONS, runFlightsCrawl } from "./flights-runner";
import { crawledFuelCatalogSchema, STATIC_FUEL_CATALOG } from "./fuel-contract";
import { FUEL_SOURCE_DEFINITIONS, runFuelCrawl } from "./fuel-runner";
import { crawledLodgingCatalogSchema } from "./lodging-contract";
import { LODGING_SOURCE_DEFINITIONS, runLodgingCrawl } from "./lodging-runner";
import { crawledRentalsCatalogSchema } from "./rentals-contract";
import { RENTALS_CRAWLER_SOURCE_DEFINITIONS, runRentalsCrawl } from "./rentals-runner";
import { TRANSIT_SOURCE_DEFINITIONS, runTransitCrawl } from "./transit-runner";

export const ALL_CRAWLER_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  ...TRANSIT_SOURCE_DEFINITIONS,
  ...LODGING_SOURCE_DEFINITIONS,
  ...FLIGHT_CRAWLER_SOURCE_DEFINITIONS,
  ...DINING_CRAWLER_SOURCE_DEFINITIONS,
  ...ACTIVITIES_CRAWLER_SOURCE_DEFINITIONS,
  ...RENTALS_CRAWLER_SOURCE_DEFINITIONS,
  ...FUEL_SOURCE_DEFINITIONS,
  ...ADMIN_UNITS_SOURCE_DEFINITIONS,
];

export const SOURCE_DEFINITION_BY_KEY = new Map<string, CrawlerSourceDefinition>(
  ALL_CRAWLER_SOURCE_DEFINITIONS.map(def => [def.sourceKey, def]),
);

export type CrawlerStreamEvent =
  | { type: "started"; jobId: string; target: CrawlerTarget; kinds: CrawlerKind[]; replayed: boolean; at: string }
  | { type: "log"; level: "info" | "ok" | "warn" | "error"; kind?: CrawlerKind; message: string; at: string }
  | { type: "progress"; kind: CrawlerKind; completed: number; total: number; detail: string; at: string }
  | {
      type: "kind_done";
      kind: CrawlerKind;
      published: boolean;
      version: number | null;
      itemCount: number;
      carriedForwardSources: number;
      note: string;
      at: string;
    }
  | { type: "done"; job: CrawlJobRecord; summaryLog: string; at: string }
  | { type: "error"; message: string; jobId?: string; at: string };

export type CrawlerKindSummary = {
  kind: CrawlerKind;
  label: string;
  source: "DB" | "STATIC_FALLBACK";
  activeSnapshotId: string | null;
  activeVersion: number | null;
  itemCount: number;
  sourceCount: number;
  crawledAt: string;
  staleness: CatalogStalenessInfo;
  retainedSnapshots: Array<{
    id: string;
    version: number;
    isActive: boolean;
    itemCount: number;
    sourceCount: number;
    crawledAt: string;
    jobId: string | null;
  }>;
};

export type MergedSourceRule = CrawlerSourceDefinition & {
  enabled: boolean;
  updatedAt: string | null;
};

export type CrawlerOverview = {
  kinds: CrawlerKindSummary[];
  runningJobs: CrawlJobRecord[];
  recentJobs: CrawlJobRecord[];
  sources: MergedSourceRule[];
  exclusions: CrawlerItemExclusionRecord[];
};

function staticFallbackForKind(kind: CrawlerKind): { payload: unknown; itemCount: number; sourceCount: number; crawledAt: string } {
  switch (kind) {
    case "TRANSIT":
      return {
        payload: CRAWLED_TRANSIT_CATALOG,
        itemCount:
          CRAWLED_TRANSIT_CATALOG.coachCorridors.reduce((s, c) => s + c.operators.length, 0)
          + CRAWLED_TRANSIT_CATALOG.railCorridors.reduce((s, r) => s + r.trains.length, 0)
          + CRAWLED_TRANSIT_CATALOG.provinces.length,
        sourceCount: TRANSIT_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt,
      };
    case "LODGING":
      return {
        payload: CRAWLED_LODGING_CATALOG,
        itemCount: CRAWLED_LODGING_CATALOG.items.length,
        sourceCount: LODGING_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_LODGING_CATALOG.generatedAt,
      };
    case "FLIGHTS":
      return {
        payload: CRAWLED_FLIGHTS_CATALOG,
        itemCount: CRAWLED_FLIGHTS_CATALOG.corridors.length,
        sourceCount: FLIGHT_CRAWLER_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_FLIGHTS_CATALOG.generatedAt,
      };
    case "DINING":
      return {
        payload: CRAWLED_DINING_CATALOG,
        itemCount: CRAWLED_DINING_CATALOG.items.length,
        sourceCount: DINING_CRAWLER_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_DINING_CATALOG.generatedAt,
      };
    case "ACTIVITIES":
      return {
        payload: CRAWLED_ACTIVITIES_CATALOG,
        itemCount: CRAWLED_ACTIVITIES_CATALOG.items.length,
        sourceCount: ACTIVITIES_CRAWLER_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_ACTIVITIES_CATALOG.generatedAt,
      };
    case "RENTALS":
      return {
        payload: CRAWLED_RENTALS_CATALOG,
        itemCount: CRAWLED_RENTALS_CATALOG.items.length,
        sourceCount: RENTALS_CRAWLER_SOURCE_DEFINITIONS.length,
        crawledAt: CRAWLED_RENTALS_CATALOG.generatedAt,
      };
    case "FUEL":
      return {
        payload: STATIC_FUEL_CATALOG,
        itemCount: STATIC_FUEL_CATALOG.items.length,
        sourceCount: FUEL_SOURCE_DEFINITIONS.length,
        crawledAt: STATIC_FUEL_CATALOG.generatedAt,
      };
    case "ADMIN_UNITS":
      return {
        payload: STATIC_PROVINCE_08_SNAPSHOT,
        itemCount: STATIC_PROVINCE_08_SNAPSHOT.communes.length,
        sourceCount: ADMIN_UNITS_SOURCE_DEFINITIONS.length,
        crawledAt: STATIC_PROVINCE_08_SNAPSHOT.capturedAt,
      };
  }
}

export async function getCrawlerOverview(store: CrawlerStore, now: () => Date = () => new Date()): Promise<CrawlerOverview> {
  const current = now();
  const [allSnapshots, recentJobs, dbRules, exclusions] = await Promise.all([
    store.listSnapshots(undefined, 10),
    store.listJobs(50),
    store.listSourceRules(),
    store.listExclusions(),
  ]);

  const ruleByKey = new Map(dbRules.map(r => [r.sourceKey, r]));
  const sources: MergedSourceRule[] = ALL_CRAWLER_SOURCE_DEFINITIONS.map(def => {
    const dbRule = ruleByKey.get(def.sourceKey);
    return {
      ...def,
      enabled: dbRule ? dbRule.enabled : true,
      updatedAt: dbRule ? dbRule.updatedAt : null,
    };
  });

  const kinds: CrawlerKindSummary[] = CRAWLER_KINDS.map(kind => {
    const forKind = allSnapshots
      .filter(s => s.kind === kind)
      .sort((a, b) => b.version - a.version);
    const active = forKind.find(s => s.isActive) ?? null;
    const fallback = staticFallbackForKind(kind);
    const crawledAt = active?.crawledAt ?? fallback.crawledAt;

    return {
      kind,
      label: CRAWLER_KIND_LABELS[kind],
      source: active ? "DB" : "STATIC_FALLBACK",
      activeSnapshotId: active?.id ?? null,
      activeVersion: active?.version ?? null,
      itemCount: active?.itemCount ?? fallback.itemCount,
      sourceCount: active?.sourceCount ?? fallback.sourceCount,
      crawledAt,
      staleness: computeCatalogStaleness(kind, crawledAt, current),
      retainedSnapshots: forKind.map(s => ({
        id: s.id,
        version: s.version,
        isActive: s.isActive,
        itemCount: s.itemCount,
        sourceCount: s.sourceCount,
        crawledAt: s.crawledAt,
        jobId: s.jobId,
      })),
    };
  });

  const runningJobs = recentJobs.filter(
    j => j.status === "RUNNING" && Date.parse(j.leaseExpiresAt) > current.getTime(),
  );

  return {
    kinds,
    runningJobs,
    recentJobs,
    sources,
    exclusions,
  };
}

export async function getSnapshotInspection(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  version?: number | null;
  now?: () => Date;
}) {
  const current = (options.now ?? (() => new Date()))();
  const isPlaceKind =
    options.kind === "LODGING" ||
    options.kind === "DINING" ||
    options.kind === "ACTIVITIES" ||
    options.kind === "RENTALS";
  const [retained, exclusions, selected, flightMonthCaches, overrides] = await Promise.all([
    options.store.listSnapshots(options.kind, 10),
    options.store.listExclusions(options.kind),
    options.version != null
      ? options.store.getSnapshotByVersion(options.kind, options.version)
      : options.store.getActiveSnapshot(options.kind),
    options.kind === "FLIGHTS" && options.store.listFlightMonthCache
      ? options.store.listFlightMonthCache(current)
      : Promise.resolve([]),
    isPlaceKind && options.store.listItemOverrides
      ? options.store.listItemOverrides(options.kind).catch(() => [] as CrawlerItemOverrideRecord[])
      : Promise.resolve([] as CrawlerItemOverrideRecord[]),
  ]);

  const fallback = staticFallbackForKind(options.kind);
  const crawledAt = selected?.crawledAt ?? fallback.crawledAt;
  const rawPayload = selected?.payload ?? fallback.payload;
  const effectivePayload =
    isPlaceKind && overrides.length > 0 ? applyItemOverridesToPayload(rawPayload, overrides) : rawPayload;

  return {
    kind: options.kind,
    label: CRAWLER_KIND_LABELS[options.kind],
    source: selected ? ("DB" as const) : ("STATIC_FALLBACK" as const),
    snapshotId: selected?.id ?? null,
    version: selected?.version ?? null,
    isActive: selected ? selected.isActive : true,
    itemCount: selected?.itemCount ?? fallback.itemCount,
    sourceCount: selected?.sourceCount ?? fallback.sourceCount,
    crawledAt,
    staleness: computeCatalogStaleness(options.kind, crawledAt, current),
    payload: effectivePayload,
    exclusions,
    overrides,
    flightMonthCaches,
    retainedSnapshots: retained
      .sort((a, b) => b.version - a.version)
      .map(s => ({
        id: s.id,
        version: s.version,
        isActive: s.isActive,
        itemCount: s.itemCount,
        sourceCount: s.sourceCount,
        crawledAt: s.crawledAt,
        jobId: s.jobId,
      })),
  };
}

export type ExecuteCrawlResult =
  | { ok: false; code: "CONFLICT"; activeJob: CrawlJobRecord }
  | { ok: true; replayed: boolean; job: CrawlJobRecord; summaryLog: string };

export async function executeCrawlJob(options: {
  store: CrawlerStore;
  target: CrawlerTarget;
  trigger: CrawlerTrigger;
  requestedById?: string | null;
  idempotencyKey?: string | null;
  exploreDestinationNames?: readonly string[];
  onEvent?: (event: CrawlerStreamEvent) => void;
  fetcherFactory?: (kind: CrawlerKind, onFetchEvent: (ev: FetcherLogEvent) => void) => PoliteFetcher;
  enableOsmOverpass?: boolean;
  osmFetcher?: typeof fetch;
  enableLiveGeocoding?: boolean;
  geocodeProviders?: GeocodeProviders;
  maxGooglePlacesLookups?: number;
  maxLiveGeocodeLookups?: number;
  now?: () => Date;
}): Promise<ExecuteCrawlResult> {
  const now = options.now ?? (() => new Date());
  const enableOsmOverpass = options.enableOsmOverpass ?? !options.fetcherFactory;
  const enableLiveGeocoding = options.enableLiveGeocoding ?? !options.fetcherFactory;
  const emit = (ev: CrawlerStreamEvent) => {
    try {
      options.onEvent?.(ev);
    } catch {
      // Never abort crawl if SSE client disconnected mid-stream.
    }
  };

  const lock = await options.store.acquireRunLock({
    target: options.target,
    trigger: options.trigger,
    requestedById: options.requestedById ?? null,
    idempotencyKey: options.idempotencyKey ?? null,
    now: now(),
  });
  if (!lock.ok) {
    return { ok: false, code: "CONFLICT", activeJob: lock.activeJob };
  }

  const kinds = expandTargetToKinds(options.target);
  const job = lock.job;

  if (lock.replayed) {
    emit({
      type: "started",
      jobId: job.id,
      target: options.target,
      kinds,
      replayed: true,
      at: now().toISOString(),
    });
    emit({
      type: "done",
      job,
      summaryLog: job.summaryLog || "Yêu cầu trùng khóa Idempotency-Key — trả về kết quả lần chạy trước.",
      at: now().toISOString(),
    });
    return { ok: true, replayed: true, job, summaryLog: job.summaryLog };
  }

  emit({
    type: "started",
    jobId: job.id,
    target: options.target,
    kinds,
    replayed: false,
    at: now().toISOString(),
  });

  const logLines: string[] = [];
  const pushLog = (level: "info" | "ok" | "warn" | "error", message: string, kind?: CrawlerKind) => {
    const at = now().toISOString();
    logLines.push(`[${at.slice(11, 19)}] ${kind ? `[${kind}] ` : ""}${message}`);
    emit({ type: "log", level, ...(kind ? { kind } : {}), message, at });
  };

  const allAudits: CrawlerSourceAuditRow[] = [];
  const diffSummary: Record<string, CrawlerDiffSummary> = {};
  let totalItems = 0;
  let totalCarriedForward = 0;
  let anyKindFailed = false;
  let publishedAny = false;

  try {
    const allRules = await options.store.listSourceRules();

    for (const kind of kinds) {
      const disabledKeys = new Set(
        allRules.filter(r => r.kind === kind && !r.enabled).map(r => r.sourceKey),
      );
      pushLog("info", `Bắt đầu thu thập ${CRAWLER_KIND_LABELS[kind]} (${disabledKeys.size} nguồn đang tắt)...`, kind);

      const onFetchEvent = (ev: FetcherLogEvent) => {
        if (ev.phase === "robots") {
          pushLog("info", `robots.txt ${ev.host}: ${ev.detail}`, kind);
        } else if (ev.phase === "fetch_done") {
          const level =
            ev.status === "OK" || ev.status === "NOT_MODIFIED"
              ? "ok"
              : ev.status === "BLOCKED_BY_POLICY"
                ? "warn"
                : "error";
          pushLog(level, `${ev.status ?? "DONE"} ${ev.url} — ${ev.detail}`, kind);
        }
      };

      const fetcher =
        options.fetcherFactory?.(kind, onFetchEvent)
        ?? new PoliteFetcher({ minDelayMs: 900, timeoutMs: 15_000, onEvent: onFetchEvent, now });

      const onProgress = (completed: number, total: number, detail: string) => {
        emit({ type: "progress", kind, completed, total, detail, at: now().toISOString() });
      };

      const prevSnap = await options.store.getActiveSnapshot<unknown>(kind);

      const handlePublish = async <T,>(
        payload: T,
        schema: z.ZodType<T>,
        itemCount: number,
        sourceAudit: CrawlerSourceAuditRow[],
        carriedForwardSources: number,
      ) => {
        allAudits.push(...sourceAudit);
        totalCarriedForward += carriedForwardSources;
        const sourceCount = sourceAudit.filter(s => s.status !== "DISABLED").length;
        const outcome = await options.store.publishSnapshot({
          kind,
          jobId: job.id,
          payload,
          schema,
          sourceCount,
          itemCount,
          carriedForwardSources,
          crawledAt: now().toISOString(),
        });
        diffSummary[kind] = outcome.diff;

        if (outcome.ok) {
          publishedAny = true;
          totalItems += itemCount;
          invalidateCrawlerCache(kind);
          pushLog(
            "ok",
            `Xuất bản snapshot v${outcome.snapshot.version}: ${itemCount} mục (${outcome.diff.note}).`,
            kind,
          );
          emit({
            type: "kind_done",
            kind,
            published: true,
            version: outcome.snapshot.version,
            itemCount,
            carriedForwardSources,
            note: outcome.diff.note,
            at: now().toISOString(),
          });
        } else {
          anyKindFailed = true;
          pushLog("warn", `Từ chối xuất bản snapshot (${outcome.code}): ${outcome.reason}`, kind);
          emit({
            type: "kind_done",
            kind,
            published: false,
            version: null,
            itemCount,
            carriedForwardSources,
            note: outcome.reason,
            at: now().toISOString(),
          });
        }
      };

      if (kind === "TRANSIT") {
        const prevParsed = prevSnap ? crawledTransitCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runTransitCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          now,
          onProgress,
        });
        await handlePublish(res.catalog, crawledTransitCatalogSchema, res.itemCount, res.sourceAudit, res.carriedForwardSources);
      } else if (kind === "LODGING") {
        const prevParsed = prevSnap ? crawledLodgingCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runLodgingCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          store: options.store,
          enableOsmOverpass,
          osmFetcher: options.osmFetcher,
          enableLiveGeocoding,
          geocodeProviders: options.geocodeProviders,
          maxGooglePlacesLookups: options.maxGooglePlacesLookups,
          maxLiveGeocodeLookups: options.maxLiveGeocodeLookups,
          onLog: msg => pushLog("info", msg, kind),
          now,
          onProgress,
        });
        await handlePublish(res.catalog, crawledLodgingCatalogSchema, res.itemCount, res.sourceAudit, res.carriedForwardSources);
      } else if (kind === "FLIGHTS") {
        const prevParsed = prevSnap ? crawledFlightsCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runFlightsCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          now,
          onProgress,
        });
        await handlePublish(
          res.catalog,
          crawledFlightsCatalogSchema,
          res.catalog.corridors.length,
          res.sourceAudit,
          res.carriedForwardSources,
        );
        const prunedCacheCount = await options.store.pruneExpiredFlightMonthCache?.(now()).catch(() => 0);
        if (prunedCacheCount && prunedCacheCount > 0) {
          pushLog("info", `Đã dọn ${prunedCacheCount} bản ghi cache lịch vé máy bay quá hạn.`, "FLIGHTS");
        }
        const prunedGeoCount = await options.store.pruneExpiredGeocodeCache?.(now()).catch(() => 0);
        if (prunedGeoCount && prunedGeoCount > 0) {
          pushLog("info", `Đã dọn ${prunedGeoCount} bản ghi cache tọa độ địa lý quá hạn.`, "FLIGHTS");
        }
      } else if (kind === "DINING") {
        const prevParsed = prevSnap ? crawledDiningCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runDiningCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          store: options.store,
          enableOsmOverpass,
          osmFetcher: options.osmFetcher,
          enableLiveGeocoding,
          geocodeProviders: options.geocodeProviders,
          maxGooglePlacesLookups: options.maxGooglePlacesLookups,
          maxLiveGeocodeLookups: options.maxLiveGeocodeLookups,
          onLog: msg => pushLog("info", msg, kind),
          now,
          onProgress,
        });
        await handlePublish(
          res.catalog,
          crawledDiningCatalogSchema,
          res.catalog.items.length,
          res.sourceAudit,
          res.carriedForwardSources,
        );
      } else if (kind === "ACTIVITIES") {
        const prevParsed = prevSnap ? crawledActivitiesCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runActivitiesCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          excludeExploreNames: options.exploreDestinationNames,
          store: options.store,
          enableOsmOverpass,
          osmFetcher: options.osmFetcher,
          enableLiveGeocoding,
          geocodeProviders: options.geocodeProviders,
          maxGooglePlacesLookups: options.maxGooglePlacesLookups,
          maxLiveGeocodeLookups: options.maxLiveGeocodeLookups,
          onLog: msg => pushLog("info", msg, kind),
          now,
          onProgress,
        });
        await handlePublish(
          res.catalog,
          crawledActivitiesCatalogSchema,
          res.itemCount,
          res.sourceAudit,
          res.carriedForwardSources,
        );
      } else if (kind === "RENTALS") {
        const prevParsed = prevSnap ? crawledRentalsCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runRentalsCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          store: options.store,
          enableOsmOverpass,
          osmFetcher: options.osmFetcher,
          enableLiveGeocoding,
          geocodeProviders: options.geocodeProviders,
          maxGooglePlacesLookups: options.maxGooglePlacesLookups,
          maxLiveGeocodeLookups: options.maxLiveGeocodeLookups,
          onLog: msg => pushLog("info", msg, kind),
          now,
          onProgress,
        });
        await handlePublish(
          res.catalog,
          crawledRentalsCatalogSchema,
          res.itemCount,
          res.sourceAudit,
          res.carriedForwardSources,
        );
      } else if (kind === "FUEL") {
        const prevParsed = prevSnap ? crawledFuelCatalogSchema.safeParse(prevSnap.payload) : null;
        const res = await runFuelCrawl({
          fetcher,
          previousCatalog: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          now,
          onProgress,
        });
        await handlePublish(res.catalog, crawledFuelCatalogSchema, res.itemCount, res.sourceAudit, res.carriedForwardSources);
      } else if (kind === "ADMIN_UNITS") {
        const prevParsed = prevSnap ? adminUnitsSnapshotSchema.safeParse(prevSnap.payload) : null;
        const res = await runAdminUnitsSync({
          fetcher,
          previousSnapshot: prevParsed?.success ? prevParsed.data : null,
          disabledSourceKeys: disabledKeys,
          now,
          onProgress,
        });
        await handlePublish(res.snapshot, adminUnitsSnapshotSchema, res.itemCount, res.sourceAudit, res.carriedForwardSources);
      }
    }

    const sourcesTotal = allAudits.filter(a => a.status !== "DISABLED").length;
    const sourcesOk = allAudits.filter(a => a.status === "OK" || a.status === "NOT_MODIFIED").length;
    const sourcesBlocked = allAudits.filter(a => a.status === "BLOCKED_BY_POLICY").length;
    const sourcesError = allAudits.filter(a => a.status === "ERROR").length;
    const finalStatus: "COMPLETED" | "FAILED" = publishedAny || !anyKindFailed ? "COMPLETED" : "FAILED";
    const summaryLog = logLines.slice(-120).join("\n").slice(0, 12_000);

    const finished = await options.store.finishJob({
      jobId: job.id,
      status: finalStatus,
      sourcesTotal,
      sourcesOk,
      sourcesBlocked,
      sourcesError,
      carriedForwardCount: totalCarriedForward,
      itemCount: totalItems,
      diffSummary,
      sourceAudit: allAudits,
      summaryLog,
      failureReason: finalStatus === "FAILED" ? "Không có snapshot nào đạt ngưỡng xuất bản tối thiểu." : null,
    });

    emit({ type: "done", job: finished, summaryLog, at: now().toISOString() });
    return { ok: true, replayed: false, job: finished, summaryLog };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lỗi không xác định khi chạy crawler.";
    pushLog("error", `Lỗi hệ thống: ${message}`);
    const summaryLog = logLines.slice(-120).join("\n").slice(0, 12_000);
    const failed = await options.store.finishJob({
      jobId: job.id,
      status: "FAILED",
      sourcesTotal: allAudits.filter(a => a.status !== "DISABLED").length,
      sourcesOk: allAudits.filter(a => a.status === "OK" || a.status === "NOT_MODIFIED").length,
      sourcesBlocked: allAudits.filter(a => a.status === "BLOCKED_BY_POLICY").length,
      sourcesError: allAudits.filter(a => a.status === "ERROR").length + 1,
      carriedForwardCount: totalCarriedForward,
      itemCount: totalItems,
      diffSummary,
      sourceAudit: allAudits,
      summaryLog,
      failureReason: message.slice(0, 500),
    });
    emit({ type: "error", message, jobId: failed.id, at: now().toISOString() });
    return { ok: true, replayed: false, job: failed, summaryLog };
  }
}

export async function rollbackCrawlerSnapshot(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  snapshotId: string;
}): Promise<CrawledSnapshotRecord | null> {
  const restored = await options.store.rollbackSnapshot(options.kind, options.snapshotId);
  if (restored) {
    invalidateCrawlerCache(options.kind);
  }
  return restored;
}

export async function toggleCrawlerSource(options: {
  store: CrawlerStore;
  sourceKey: string;
  enabled: boolean;
  actorId?: string | null;
}) {
  const def = SOURCE_DEFINITION_BY_KEY.get(options.sourceKey);
  if (!def) return null;
  return options.store.upsertSourceRule({
    sourceKey: def.sourceKey,
    kind: def.kind,
    url: def.url,
    label: def.label,
    enabled: options.enabled,
    updatedById: options.actorId ?? null,
  });
}

export async function addCrawlerExclusion(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  itemKey: string;
  itemLabel: string;
  reason?: string | null;
  actorId?: string | null;
}) {
  const created = await options.store.addExclusion({
    kind: options.kind,
    itemKey: options.itemKey,
    itemLabel: options.itemLabel,
    reason: options.reason ?? null,
    excludedById: options.actorId ?? null,
  });
  invalidateCrawlerCache(options.kind);
  return created;
}

export async function removeCrawlerExclusion(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  itemKey: string;
}) {
  const removed = await options.store.removeExclusion(options.kind, options.itemKey);
  if (removed) invalidateCrawlerCache(options.kind);
  return removed;
}

export type UpsertCrawlerItemOverrideResult =
  | { ok: true; override: CrawlerItemOverrideRecord }
  | { ok: false; reason: string };

export async function upsertCrawlerItemOverride(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  itemKey: string;
  itemLabel: string;
  googleMapsUrl: string;
  latitude?: number | null;
  longitude?: number | null;
  note?: string | null;
  actorId?: string | null;
  fetcher?: typeof fetch;
}): Promise<UpsertCrawlerItemOverrideResult> {
  if (
    options.kind !== "LODGING" &&
    options.kind !== "DINING" &&
    options.kind !== "ACTIVITIES" &&
    options.kind !== "RENTALS"
  ) {
    return { ok: false, reason: "Chỉ hỗ trợ ghim đè Google Maps cho Lưu trú, Ẩm thực, Điểm check-in và Thuê xe." };
  }
  if (!options.store.upsertItemOverride) {
    return { ok: false, reason: "Kho lưu trữ hiện tại chưa hỗ trợ bản ghi ghim tay." };
  }

  const resolved = await resolveAdminGoogleMapsOverride({
    rawUrl: options.googleMapsUrl,
    latitude: options.latitude ?? null,
    longitude: options.longitude ?? null,
    fetcher: options.fetcher,
  });
  if (!resolved.ok) {
    return { ok: false, reason: resolved.reason };
  }

  const override = await options.store.upsertItemOverride({
    kind: options.kind,
    itemKey: options.itemKey,
    itemLabel: options.itemLabel,
    googleMapsUrl: resolved.googleMapsUrl,
    googlePlaceId: resolved.googlePlaceId,
    latitude: resolved.latitude,
    longitude: resolved.longitude,
    note: options.note ?? null,
    updatedById: options.actorId ?? null,
  });
  invalidateCrawlerCache(options.kind);
  return { ok: true, override };
}

export async function removeCrawlerItemOverride(options: {
  store: CrawlerStore;
  kind: CrawlerKind;
  itemKey: string;
}): Promise<boolean> {
  if (!options.store.removeItemOverride) return false;
  const removed = await options.store.removeItemOverride(options.kind, options.itemKey);
  if (removed) invalidateCrawlerCache(options.kind);
  return removed;
}
