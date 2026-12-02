import { randomUUID } from "node:crypto";
import type { Database } from "@KLTN/db";
import { z, type ZodType } from "zod";
import { sha256Hex } from "../transit-crawler/polite-fetcher";
import {
  FLIGHT_MONTH_CACHE_TTL_MS,
  crawledDateFloorSchema,
  type CrawledDateFloor,
} from "./flights-contract";
import {
  CRAWLER_LEASE_MS,
  CRAWLER_MIN_ITEM_RATIO,
  CRAWLER_RETENTION_JOBS,
  CRAWLER_RETENTION_SNAPSHOTS,
  targetsOverlap,
  type CrawlJobRecord,
  type CrawledSnapshotRecord,
  type CrawlerDiffSummary,
  type CrawlerItemExclusionRecord,
  type CrawlerKind,
  type CrawlerSourceAuditRow,
  type CrawlerSourceRuleRecord,
  type CrawlerTarget,
  type CrawlerTrigger,
} from "./crawler-contract";

export type AcquireLockResult =
  | { ok: true; replayed: boolean; job: CrawlJobRecord }
  | { ok: false; code: "CONFLICT"; activeJob: CrawlJobRecord };

export type PublishSnapshotInput<T> = {
  kind: CrawlerKind;
  jobId: string;
  payload: T;
  schema: ZodType<T>;
  sourceCount: number;
  itemCount: number;
  carriedForwardSources: number;
  crawledAt: string;
  /** Minimum ratio against previous active snapshot item count (default 0.6). */
  minItemRatio?: number;
};

export type PublishSnapshotOutcome<T> =
  | {
      ok: true;
      snapshot: CrawledSnapshotRecord<T>;
      diff: CrawlerDiffSummary;
    }
  | {
      ok: false;
      code: "VALIDATION_FAILED" | "BELOW_MIN_FLOOR";
      reason: string;
      diff: CrawlerDiffSummary;
    };

export type FinishJobInput = {
  jobId: string;
  status: "COMPLETED" | "FAILED";
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardCount: number;
  itemCount: number;
  diffSummary: Record<string, CrawlerDiffSummary>;
  sourceAudit: CrawlerSourceAuditRow[];
  summaryLog: string;
  failureReason?: string | null;
};

export type FlightMonthCacheRecord = {
  originCode: string;
  destinationCode: string;
  yearMonth: string;
  days: CrawledDateFloor[];
  sourceUrl: string;
  fetchedAt: string;
  expiresAt: string;
};

export type GeocodeCacheStatus = "HIT" | "MISS";
export type GeocodeCacheProvider =
  | "GOOGLE_PLACES"
  | "STADIA"
  | "NOMINATIM"
  | "OSM_OVERPASS"
  | "HTML_LINK";

export type CrawlerGeocodeCacheRecord = {
  queryHash: string;
  normalizedText: string;
  clusterId: string;
  status: GeocodeCacheStatus;
  provider: GeocodeCacheProvider | null;
  latitude: number | null;
  longitude: number | null;
  displayName: string | null;
  googlePlaceId?: string | null;
  googleMapsUrl?: string | null;
  fetchedAt: string;
  expiresAt: string;
};

export type CrawlerGeocodeCacheUpsertInput = {
  queryHash: string;
  normalizedText: string;
  clusterId: string;
  status: GeocodeCacheStatus;
  provider: GeocodeCacheProvider | null;
  latitude: number | null;
  longitude: number | null;
  displayName: string | null;
  googlePlaceId?: string | null;
  googleMapsUrl?: string | null;
  fetchedAt: string;
  expiresAt: string;
};

export type CrawlerItemOverrideRecord = {
  id: string;
  kind: CrawlerKind;
  itemKey: string;
  itemLabel: string;
  googleMapsUrl: string;
  googlePlaceId: string | null;
  latitude: number | null;
  longitude: number | null;
  note: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CrawlerItemOverrideUpsertInput = {
  kind: CrawlerKind;
  itemKey: string;
  itemLabel: string;
  googleMapsUrl: string;
  googlePlaceId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  note?: string | null;
  updatedById?: string | null;
};

export type CrawlerStore = {
  acquireRunLock(input: {
    target: CrawlerTarget;
    trigger: CrawlerTrigger;
    requestedById?: string | null;
    idempotencyKey?: string | null;
    now?: Date;
  }): Promise<AcquireLockResult>;

  publishSnapshot<T>(input: PublishSnapshotInput<T>): Promise<PublishSnapshotOutcome<T>>;

  finishJob(input: FinishJobInput): Promise<CrawlJobRecord>;

  rollbackSnapshot(kind: CrawlerKind, snapshotId: string): Promise<CrawledSnapshotRecord | null>;

  getActiveSnapshot<T = unknown>(kind: CrawlerKind): Promise<CrawledSnapshotRecord<T> | null>;

  getSnapshotByVersion<T = unknown>(kind: CrawlerKind, version: number): Promise<CrawledSnapshotRecord<T> | null>;

  listSnapshots(kind?: CrawlerKind, limitPerKind?: number): Promise<CrawledSnapshotRecord[]>;

  listJobs(limit?: number): Promise<CrawlJobRecord[]>;

  listSourceRules(kind?: CrawlerKind): Promise<CrawlerSourceRuleRecord[]>;

  upsertSourceRule(input: {
    sourceKey: string;
    kind: CrawlerKind;
    url: string;
    label: string;
    enabled: boolean;
    updatedById?: string | null;
  }): Promise<CrawlerSourceRuleRecord>;

  listExclusions(kind?: CrawlerKind): Promise<CrawlerItemExclusionRecord[]>;

  addExclusion(input: {
    kind: CrawlerKind;
    itemKey: string;
    itemLabel: string;
    reason?: string | null;
    excludedById?: string | null;
  }): Promise<CrawlerItemExclusionRecord>;

  removeExclusion(kind: CrawlerKind, itemKey: string): Promise<boolean>;

  getFlightMonthCache?(input: {
    originCode: string;
    destinationCode: string;
    yearMonth: string;
    now?: Date;
  }): Promise<FlightMonthCacheRecord | null>;

  upsertFlightMonthCache?(input: {
    originCode: string;
    destinationCode: string;
    yearMonth: string;
    days: CrawledDateFloor[];
    sourceUrl: string;
    fetchedAt: string;
    ttlMs?: number;
  }): Promise<FlightMonthCacheRecord>;

  pruneExpiredFlightMonthCache?(now?: Date): Promise<number>;

  listFlightMonthCache?(now?: Date): Promise<FlightMonthCacheRecord[]>;

  getGeocodeCacheBatch?(
    queryHashes: readonly string[],
    now?: Date,
  ): Promise<Map<string, CrawlerGeocodeCacheRecord>>;

  upsertGeocodeCache?(records: readonly CrawlerGeocodeCacheUpsertInput[]): Promise<void>;

  pruneExpiredGeocodeCache?(now?: Date): Promise<number>;

  listItemOverrides?(kind?: CrawlerKind): Promise<CrawlerItemOverrideRecord[]>;

  upsertItemOverride?(input: CrawlerItemOverrideUpsertInput): Promise<CrawlerItemOverrideRecord>;

  removeItemOverride?(kind: CrawlerKind, itemKey: string): Promise<boolean>;
};

function toJobRecord(row: {
  id: string;
  target: string;
  trigger: string;
  requestedById: string | null;
  idempotencyKey: string | null;
  status: string;
  leaseExpiresAt: Date;
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardCount: number;
  itemCount: number;
  diffSummary: unknown;
  sourceAudit: unknown;
  summaryLog: string;
  failureReason: string | null;
  startedAt: Date;
  completedAt: Date | null;
}): CrawlJobRecord {
  return {
    id: row.id,
    target: row.target as CrawlerTarget,
    trigger: row.trigger as CrawlerTrigger,
    requestedById: row.requestedById,
    idempotencyKey: row.idempotencyKey,
    status: row.status as CrawlJobRecord["status"],
    leaseExpiresAt: row.leaseExpiresAt.toISOString(),
    sourcesTotal: row.sourcesTotal,
    sourcesOk: row.sourcesOk,
    sourcesBlocked: row.sourcesBlocked,
    sourcesError: row.sourcesError,
    carriedForwardCount: row.carriedForwardCount,
    itemCount: row.itemCount,
    diffSummary: (row.diffSummary as Record<string, CrawlerDiffSummary> | null) ?? null,
    sourceAudit: (row.sourceAudit as CrawlerSourceAuditRow[] | null) ?? null,
    summaryLog: row.summaryLog,
    failureReason: row.failureReason,
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

function toSnapshotRecord<T>(row: {
  id: string;
  kind: string;
  version: number;
  isActive: boolean;
  payload: unknown;
  contentHash: string;
  sourceCount: number;
  itemCount: number;
  jobId: string | null;
  crawledAt: Date;
  createdAt: Date;
}): CrawledSnapshotRecord<T> {
  return {
    id: row.id,
    kind: row.kind as CrawlerKind,
    version: row.version,
    isActive: row.isActive,
    payload: row.payload as T,
    contentHash: row.contentHash.trim(),
    sourceCount: row.sourceCount,
    itemCount: row.itemCount,
    jobId: row.jobId,
    crawledAt: row.crawledAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function toSourceRuleRecord(row: {
  sourceKey: string;
  kind: string;
  url: string;
  label: string;
  enabled: boolean;
  updatedById: string | null;
  updatedAt: Date;
}): CrawlerSourceRuleRecord {
  return {
    sourceKey: row.sourceKey,
    kind: row.kind as CrawlerKind,
    url: row.url,
    label: row.label,
    enabled: row.enabled,
    updatedById: row.updatedById,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toExclusionRecord(row: {
  id: string;
  kind: string;
  itemKey: string;
  itemLabel: string;
  reason: string | null;
  excludedById: string | null;
  createdAt: Date;
}): CrawlerItemExclusionRecord {
  return {
    id: row.id,
    kind: row.kind as CrawlerKind,
    itemKey: row.itemKey,
    itemLabel: row.itemLabel,
    reason: row.reason,
    excludedById: row.excludedById,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Shared validation + minimum-floor evaluator used identically by both Prisma and in-memory stores.
 */
function evaluatePublishCandidate<T>(
  input: PublishSnapshotInput<T>,
  previousActive: CrawledSnapshotRecord | null,
):
  | { ok: true; validated: T; contentHash: string; minRequired: number }
  | { ok: false; code: "VALIDATION_FAILED" | "BELOW_MIN_FLOOR"; reason: string; diff: CrawlerDiffSummary } {
  const parsed = input.schema.safeParse(input.payload);
  const previousCount = previousActive?.itemCount ?? 0;
  const previousVersion = previousActive?.version ?? null;
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const reason = `Kiểm định Zod thất bại: ${issue ? `${issue.path.join(".")}: ${issue.message}` : "dữ liệu không hợp lệ"}`;
    return {
      ok: false,
      code: "VALIDATION_FAILED",
      reason,
      diff: {
        previousVersion,
        newVersion: null,
        previousItemCount: previousCount,
        newItemCount: input.itemCount,
        deltaItems: input.itemCount - previousCount,
        carriedForwardSources: input.carriedForwardSources,
        note: reason,
      },
    };
  }

  const ratio = input.minItemRatio ?? CRAWLER_MIN_ITEM_RATIO;
  const minRequired = previousCount > 0 ? Math.ceil(previousCount * ratio) : 1;
  if (input.itemCount < minRequired) {
    const reason =
      previousCount > 0
        ? `Số mục thu thập (${input.itemCount}) thấp hơn ngưỡng an toàn 60% (${minRequired}/${previousCount}); giữ nguyên bản Active v${previousVersion}.`
        : "Không thu thập được bản ghi hợp lệ nào (0 mục).";
    return {
      ok: false,
      code: "BELOW_MIN_FLOOR",
      reason,
      diff: {
        previousVersion,
        newVersion: null,
        previousItemCount: previousCount,
        newItemCount: input.itemCount,
        deltaItems: input.itemCount - previousCount,
        carriedForwardSources: input.carriedForwardSources,
        note: reason,
      },
    };
  }

  const contentHash = sha256Hex(JSON.stringify(parsed.data));
  return { ok: true, validated: parsed.data, contentHash, minRequired };
}

export function createPrismaCrawlerStore(db: Database): CrawlerStore {
  return {
    async acquireRunLock(input) {
      const now = input.now ?? new Date();
      const leaseExpiresAt = new Date(now.getTime() + CRAWLER_LEASE_MS);

      return await db.$transaction(async tx => {
        // Advisory transaction lock keyed specifically to crawler lock namespace.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(79021310)`;

        if (input.idempotencyKey) {
          const existing = await tx.crawlJob.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
          });
          if (existing) {
            return { ok: true as const, replayed: true, job: toJobRecord(existing) };
          }
        }

        // Expire any crashed RUNNING jobs whose lease has passed.
        await tx.crawlJob.updateMany({
          where: { status: "RUNNING", leaseExpiresAt: { lte: now } },
          data: {
            status: "FAILED",
            failureReason: "LEASE_EXPIRED: Tiến trình trước đã hết hạn khóa 6 phút.",
            completedAt: now,
          },
        });

        const runningJobs = await tx.crawlJob.findMany({
          where: { status: "RUNNING", leaseExpiresAt: { gt: now } },
          orderBy: { startedAt: "asc" },
        });
        const conflict = runningJobs.find(job =>
          targetsOverlap(job.target as CrawlerTarget, input.target),
        );
        if (conflict) {
          return { ok: false as const, code: "CONFLICT", activeJob: toJobRecord(conflict) };
        }

        const created = await tx.crawlJob.create({
          data: {
            id: randomUUID(),
            target: input.target,
            trigger: input.trigger,
            requestedById: input.requestedById ?? null,
            idempotencyKey: input.idempotencyKey ?? null,
            status: "RUNNING",
            leaseExpiresAt,
            startedAt: now,
          },
        });
        return { ok: true as const, replayed: false, job: toJobRecord(created) };
      });
    },

    async publishSnapshot<T>(input: PublishSnapshotInput<T>): Promise<PublishSnapshotOutcome<T>> {
      return await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(79021311)`;

        const previousActiveRow = await tx.crawledCatalogSnapshot.findFirst({
          where: { kind: input.kind, isActive: true },
          orderBy: { version: "desc" },
        });
        const previousActive = previousActiveRow ? toSnapshotRecord(previousActiveRow) : null;
        const checked = evaluatePublishCandidate(input, previousActive);
        if (!checked.ok) {
          return checked;
        }

        const latestVersionRow = await tx.crawledCatalogSnapshot.findFirst({
          where: { kind: input.kind },
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const nextVersion = (latestVersionRow?.version ?? 0) + 1;

        await tx.crawledCatalogSnapshot.updateMany({
          where: { kind: input.kind, isActive: true },
          data: { isActive: false },
        });

        const inserted = await tx.crawledCatalogSnapshot.create({
          data: {
            id: randomUUID(),
            kind: input.kind,
            version: nextVersion,
            isActive: true,
            payload: checked.validated as object,
            contentHash: checked.contentHash,
            sourceCount: input.sourceCount,
            itemCount: input.itemCount,
            jobId: input.jobId,
            crawledAt: new Date(input.crawledAt),
          },
        });

        // Retention: keep at most CRAWLER_RETENTION_SNAPSHOTS per kind (always keeping isActive).
        const allForKind = await tx.crawledCatalogSnapshot.findMany({
          where: { kind: input.kind },
          orderBy: [{ isActive: "desc" }, { version: "desc" }],
          select: { id: true, isActive: true },
        });
        const toDelete = allForKind
          .slice(CRAWLER_RETENTION_SNAPSHOTS)
          .filter(row => !row.isActive)
          .map(row => row.id);
        if (toDelete.length > 0) {
          await tx.crawledCatalogSnapshot.deleteMany({
            where: { id: { in: toDelete } },
          });
        }

        const previousCount = previousActive?.itemCount ?? 0;
        const delta = input.itemCount - previousCount;
        const diff: CrawlerDiffSummary = {
          previousVersion: previousActive?.version ?? null,
          newVersion: nextVersion,
          previousItemCount: previousCount,
          newItemCount: input.itemCount,
          deltaItems: delta,
          carriedForwardSources: input.carriedForwardSources,
          note:
            previousActive == null
              ? `Khởi tạo v${nextVersion} (${input.itemCount} mục)`
              : `Cập nhật v${previousActive.version} → v${nextVersion} (${delta >= 0 ? `+${delta}` : delta} mục${input.carriedForwardSources > 0 ? `, giữ lại ${input.carriedForwardSources} nguồn lỗi lẻ` : ""})`,
        };

        return {
          ok: true as const,
          snapshot: toSnapshotRecord<T>(inserted),
          diff,
        };
      });
    },

    async finishJob(input) {
      const completedAt = new Date();
      return await db.$transaction(async tx => {
        const updated = await tx.crawlJob.update({
          where: { id: input.jobId },
          data: {
            status: input.status,
            sourcesTotal: input.sourcesTotal,
            sourcesOk: input.sourcesOk,
            sourcesBlocked: input.sourcesBlocked,
            sourcesError: input.sourcesError,
            carriedForwardCount: input.carriedForwardCount,
            itemCount: input.itemCount,
            diffSummary: input.diffSummary as object,
            sourceAudit: input.sourceAudit as object,
            summaryLog: input.summaryLog.slice(0, 24_000),
            failureReason: input.failureReason?.slice(0, 500) ?? null,
            completedAt,
          },
        });

        // Prune crawl_job beyond latest 100 rows (preserving any job referenced by a retained snapshot).
        const referenced = await tx.crawledCatalogSnapshot.findMany({
          where: { jobId: { not: null } },
          select: { jobId: true },
        });
        const protectedIds = new Set(referenced.map(r => r.jobId).filter((v): v is string => Boolean(v)));
        const recentJobs = await tx.crawlJob.findMany({
          orderBy: { startedAt: "desc" },
          select: { id: true, status: true },
        });
        const oldJobIds = recentJobs
          .slice(CRAWLER_RETENTION_JOBS)
          .filter(j => j.status !== "RUNNING" && !protectedIds.has(j.id))
          .map(j => j.id);
        if (oldJobIds.length > 0) {
          await tx.crawlJob.deleteMany({
            where: { id: { in: oldJobIds } },
          });
        }

        return toJobRecord(updated);
      });
    },

    async rollbackSnapshot(kind, snapshotId) {
      return await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(79021311)`;
        const target = await tx.crawledCatalogSnapshot.findFirst({
          where: { id: snapshotId, kind },
        });
        if (!target) return null;

        await tx.crawledCatalogSnapshot.updateMany({
          where: { kind, isActive: true },
          data: { isActive: false },
        });

        const reactivated = await tx.crawledCatalogSnapshot.update({
          where: { id: target.id },
          data: { isActive: true },
        });
        return toSnapshotRecord(reactivated);
      });
    },

    async getActiveSnapshot<T = unknown>(kind: CrawlerKind) {
      const row = await db.crawledCatalogSnapshot.findFirst({
        where: { kind, isActive: true },
        orderBy: { version: "desc" },
      });
      return row ? toSnapshotRecord<T>(row) : null;
    },

    async getSnapshotByVersion<T = unknown>(kind: CrawlerKind, version: number) {
      const row = await db.crawledCatalogSnapshot.findUnique({
        where: { kind_version: { kind, version } },
      });
      return row ? toSnapshotRecord<T>(row) : null;
    },

    async listSnapshots(kind, limitPerKind = CRAWLER_RETENTION_SNAPSHOTS) {
      const rows = await db.crawledCatalogSnapshot.findMany({
        where: kind ? { kind } : undefined,
        orderBy: [{ kind: "asc" }, { version: "desc" }],
        take: kind ? limitPerKind : limitPerKind * 6,
      });
      return rows.map(row => toSnapshotRecord(row));
    },

    async listJobs(limit = 50) {
      const rows = await db.crawlJob.findMany({
        orderBy: { startedAt: "desc" },
        take: Math.min(limit, CRAWLER_RETENTION_JOBS),
      });
      return rows.map(toJobRecord);
    },

    async listSourceRules(kind) {
      const rows = await db.crawlerSourceRule.findMany({
        where: kind ? { kind } : undefined,
        orderBy: [{ kind: "asc" }, { sourceKey: "asc" }],
      });
      return rows.map(toSourceRuleRecord);
    },

    async upsertSourceRule(input) {
      const row = await db.crawlerSourceRule.upsert({
        where: { sourceKey: input.sourceKey },
        create: {
          sourceKey: input.sourceKey,
          kind: input.kind,
          url: input.url,
          label: input.label,
          enabled: input.enabled,
          updatedById: input.updatedById ?? null,
        },
        update: {
          url: input.url,
          label: input.label,
          enabled: input.enabled,
          updatedById: input.updatedById ?? null,
        },
      });
      return toSourceRuleRecord(row);
    },

    async listExclusions(kind) {
      const rows = await db.crawlerItemExclusion.findMany({
        where: kind ? { kind } : undefined,
        orderBy: { createdAt: "desc" },
      });
      return rows.map(toExclusionRecord);
    },

    async addExclusion(input) {
      const row = await db.crawlerItemExclusion.upsert({
        where: { kind_itemKey: { kind: input.kind, itemKey: input.itemKey } },
        create: {
          id: randomUUID(),
          kind: input.kind,
          itemKey: input.itemKey,
          itemLabel: input.itemLabel,
          reason: input.reason ?? null,
          excludedById: input.excludedById ?? null,
        },
        update: {
          itemLabel: input.itemLabel,
          reason: input.reason ?? null,
          excludedById: input.excludedById ?? null,
        },
      });
      return toExclusionRecord(row);
    },

    async removeExclusion(kind, itemKey) {
      const deleted = await db.crawlerItemExclusion.deleteMany({
        where: { kind, itemKey },
      });
      return deleted.count > 0;
    },

    async getFlightMonthCache(input) {
      if (!db.flightMonthFareCache) return null;
      const now = input.now ?? new Date();
      const row = await db.flightMonthFareCache.findUnique({
        where: {
          originCode_destinationCode_yearMonth: {
            originCode: input.originCode.trim().toUpperCase(),
            destinationCode: input.destinationCode.trim().toUpperCase(),
            yearMonth: input.yearMonth,
          },
        },
      });
      if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
      const parsedDays = z.array(crawledDateFloorSchema).max(31).safeParse(row.daysJson);
      if (!parsedDays.success) return null;
      return {
        originCode: row.originCode.trim(),
        destinationCode: row.destinationCode.trim(),
        yearMonth: row.yearMonth.trim(),
        days: parsedDays.data,
        sourceUrl: row.sourceUrl,
        fetchedAt: row.fetchedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      };
    },

    async upsertFlightMonthCache(input) {
      const originCode = input.originCode.trim().toUpperCase();
      const destinationCode = input.destinationCode.trim().toUpperCase();
      const fetchedAt = new Date(input.fetchedAt);
      const expiresAt = new Date(fetchedAt.getTime() + (input.ttlMs ?? FLIGHT_MONTH_CACHE_TTL_MS));
      if (!db.flightMonthFareCache) {
        return {
          originCode,
          destinationCode,
          yearMonth: input.yearMonth,
          days: input.days,
          sourceUrl: input.sourceUrl,
          fetchedAt: fetchedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
        };
      }
      const row = await db.flightMonthFareCache.upsert({
        where: {
          originCode_destinationCode_yearMonth: {
            originCode,
            destinationCode,
            yearMonth: input.yearMonth,
          },
        },
        create: {
          id: randomUUID(),
          originCode,
          destinationCode,
          yearMonth: input.yearMonth,
          daysJson: input.days as object,
          sourceUrl: input.sourceUrl,
          fetchedAt,
          expiresAt,
        },
        update: {
          daysJson: input.days as object,
          sourceUrl: input.sourceUrl,
          fetchedAt,
          expiresAt,
        },
      });
      return {
        originCode: row.originCode.trim(),
        destinationCode: row.destinationCode.trim(),
        yearMonth: row.yearMonth.trim(),
        days: input.days,
        sourceUrl: row.sourceUrl,
        fetchedAt: row.fetchedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      };
    },

    async pruneExpiredFlightMonthCache(now = new Date()) {
      if (!db.flightMonthFareCache) return 0;
      const res = await db.flightMonthFareCache.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      return res.count;
    },

    async listFlightMonthCache(now = new Date()) {
      if (!db.flightMonthFareCache) return [];
      const rows = await db.flightMonthFareCache.findMany({
        where: { expiresAt: { gt: now } },
        orderBy: [{ yearMonth: "asc" }, { originCode: "asc" }],
        take: 100,
      });
      const out: FlightMonthCacheRecord[] = [];
      for (const row of rows) {
        const parsedDays = z.array(crawledDateFloorSchema).max(31).safeParse(row.daysJson);
        if (!parsedDays.success) continue;
        out.push({
          originCode: row.originCode.trim(),
          destinationCode: row.destinationCode.trim(),
          yearMonth: row.yearMonth.trim(),
          days: parsedDays.data,
          sourceUrl: row.sourceUrl,
          fetchedAt: row.fetchedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        });
      }
      return out;
    },

    async getGeocodeCacheBatch(queryHashes, now = new Date()) {
      const out = new Map<string, CrawlerGeocodeCacheRecord>();
      if (!db.crawlerGeocodeCache || queryHashes.length === 0) return out;
      const unique = [...new Set(queryHashes.map(h => h.trim()).filter(Boolean))];
      if (unique.length === 0) return out;
      const rows = await db.crawlerGeocodeCache.findMany({
        where: {
          queryHash: { in: unique },
          expiresAt: { gt: now },
        },
      });
      for (const row of rows) {
        out.set(row.queryHash.trim(), {
          queryHash: row.queryHash.trim(),
          normalizedText: row.normalizedText,
          clusterId: row.clusterId,
          status: row.status === "HIT" ? "HIT" : "MISS",
          provider: (row.provider as GeocodeCacheProvider | null) ?? null,
          latitude: row.latitude ?? null,
          longitude: row.longitude ?? null,
          displayName: row.displayName ?? null,
          googlePlaceId: row.googlePlaceId ?? null,
          googleMapsUrl: row.googleMapsUrl ?? null,
          fetchedAt: row.fetchedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        });
      }
      return out;
    },

    async upsertGeocodeCache(records) {
      if (!db.crawlerGeocodeCache || records.length === 0) return;
      for (const rec of records) {
        await db.crawlerGeocodeCache.upsert({
          where: { queryHash: rec.queryHash },
          create: {
            queryHash: rec.queryHash,
            normalizedText: rec.normalizedText.slice(0, 320),
            clusterId: rec.clusterId.slice(0, 32),
            status: rec.status,
            provider: rec.provider,
            latitude: rec.latitude,
            longitude: rec.longitude,
            displayName: rec.displayName ? rec.displayName.slice(0, 300) : null,
            googlePlaceId: rec.googlePlaceId ? rec.googlePlaceId.slice(0, 300) : null,
            googleMapsUrl: rec.googleMapsUrl ? rec.googleMapsUrl.slice(0, 1000) : null,
            fetchedAt: new Date(rec.fetchedAt),
            expiresAt: new Date(rec.expiresAt),
          },
          update: {
            normalizedText: rec.normalizedText.slice(0, 320),
            clusterId: rec.clusterId.slice(0, 32),
            status: rec.status,
            provider: rec.provider,
            latitude: rec.latitude,
            longitude: rec.longitude,
            displayName: rec.displayName ? rec.displayName.slice(0, 300) : null,
            googlePlaceId: rec.googlePlaceId ? rec.googlePlaceId.slice(0, 300) : null,
            googleMapsUrl: rec.googleMapsUrl ? rec.googleMapsUrl.slice(0, 1000) : null,
            fetchedAt: new Date(rec.fetchedAt),
            expiresAt: new Date(rec.expiresAt),
          },
        });
      }
    },

    async pruneExpiredGeocodeCache(now = new Date()) {
      if (!db.crawlerGeocodeCache) return 0;
      const res = await db.crawlerGeocodeCache.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      return res.count;
    },

    async listItemOverrides(kind) {
      if (!db.crawlerItemOverride) return [];
      const rows = await db.crawlerItemOverride.findMany({
        where: kind ? { kind } : undefined,
        orderBy: { updatedAt: "desc" },
      });
      return rows.map(row => ({
        id: row.id,
        kind: row.kind as CrawlerKind,
        itemKey: row.itemKey,
        itemLabel: row.itemLabel,
        googleMapsUrl: row.googleMapsUrl,
        googlePlaceId: row.googlePlaceId ?? null,
        latitude: row.latitude ?? null,
        longitude: row.longitude ?? null,
        note: row.note ?? null,
        updatedById: row.updatedById ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }));
    },

    async upsertItemOverride(input) {
      if (!db.crawlerItemOverride) {
        const nowIso = new Date().toISOString();
        return {
          id: randomUUID(),
          kind: input.kind,
          itemKey: input.itemKey.slice(0, 200),
          itemLabel: input.itemLabel.slice(0, 200),
          googleMapsUrl: input.googleMapsUrl.slice(0, 1000),
          googlePlaceId: input.googlePlaceId ? input.googlePlaceId.slice(0, 300) : null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          note: input.note ? input.note.slice(0, 400) : null,
          updatedById: input.updatedById ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }
      const row = await db.crawlerItemOverride.upsert({
        where: { kind_itemKey: { kind: input.kind, itemKey: input.itemKey.slice(0, 200) } },
        create: {
          id: randomUUID(),
          kind: input.kind,
          itemKey: input.itemKey.slice(0, 200),
          itemLabel: input.itemLabel.slice(0, 200),
          googleMapsUrl: input.googleMapsUrl.slice(0, 1000),
          googlePlaceId: input.googlePlaceId ? input.googlePlaceId.slice(0, 300) : null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          note: input.note ? input.note.slice(0, 400) : null,
          updatedById: input.updatedById ?? null,
        },
        update: {
          itemLabel: input.itemLabel.slice(0, 200),
          googleMapsUrl: input.googleMapsUrl.slice(0, 1000),
          googlePlaceId: input.googlePlaceId ? input.googlePlaceId.slice(0, 300) : null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          note: input.note ? input.note.slice(0, 400) : null,
          updatedById: input.updatedById ?? null,
        },
      });
      return {
        id: row.id,
        kind: row.kind as CrawlerKind,
        itemKey: row.itemKey,
        itemLabel: row.itemLabel,
        googleMapsUrl: row.googleMapsUrl,
        googlePlaceId: row.googlePlaceId ?? null,
        latitude: row.latitude ?? null,
        longitude: row.longitude ?? null,
        note: row.note ?? null,
        updatedById: row.updatedById ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    },

    async removeItemOverride(kind, itemKey) {
      if (!db.crawlerItemOverride) return false;
      const deleted = await db.crawlerItemOverride.deleteMany({
        where: { kind, itemKey },
      });
      return deleted.count > 0;
    },
  };
}

/**
 * Deterministic in-memory CrawlerStore implementing the exact same lock, floor, retention,
 * rollback, source-rule, and exclusion contracts for fast zero-DB unit tests.
 */
export function createInMemoryCrawlerStore(options: { now?: () => Date } = {}): CrawlerStore {
  const nowFn = options.now ?? (() => new Date());
  const jobs = new Map<string, CrawlJobRecord>();
  const snapshots = new Map<string, CrawledSnapshotRecord>();
  const sourceRules = new Map<string, CrawlerSourceRuleRecord>();
  const exclusions = new Map<string, CrawlerItemExclusionRecord>();
  const flightMonthCache = new Map<string, FlightMonthCacheRecord>();
  const geocodeCache = new Map<string, CrawlerGeocodeCacheRecord>();
  const itemOverrides = new Map<string, CrawlerItemOverrideRecord>();

  return {
    async acquireRunLock(input) {
      const now = input.now ?? nowFn();
      const leaseExpiresAt = new Date(now.getTime() + CRAWLER_LEASE_MS);

      if (input.idempotencyKey) {
        for (const job of jobs.values()) {
          if (job.idempotencyKey === input.idempotencyKey) {
            return { ok: true, replayed: true, job: { ...job } };
          }
        }
      }

      for (const job of jobs.values()) {
        if (job.status === "RUNNING" && Date.parse(job.leaseExpiresAt) <= now.getTime()) {
          job.status = "FAILED";
          job.failureReason = "LEASE_EXPIRED: Tiến trình trước đã hết hạn khóa 6 phút.";
          job.completedAt = now.toISOString();
        }
      }

      for (const job of jobs.values()) {
        if (
          job.status === "RUNNING"
          && Date.parse(job.leaseExpiresAt) > now.getTime()
          && targetsOverlap(job.target, input.target)
        ) {
          return { ok: false, code: "CONFLICT", activeJob: { ...job } };
        }
      }

      const created: CrawlJobRecord = {
        id: randomUUID(),
        target: input.target,
        trigger: input.trigger,
        requestedById: input.requestedById ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        status: "RUNNING",
        leaseExpiresAt: leaseExpiresAt.toISOString(),
        sourcesTotal: 0,
        sourcesOk: 0,
        sourcesBlocked: 0,
        sourcesError: 0,
        carriedForwardCount: 0,
        itemCount: 0,
        diffSummary: null,
        sourceAudit: null,
        summaryLog: "",
        failureReason: null,
        startedAt: now.toISOString(),
        completedAt: null,
      };
      jobs.set(created.id, created);
      return { ok: true, replayed: false, job: { ...created } };
    },

    async publishSnapshot<T>(input: PublishSnapshotInput<T>): Promise<PublishSnapshotOutcome<T>> {
      const forKind = [...snapshots.values()]
        .filter(s => s.kind === input.kind)
        .sort((a, b) => b.version - a.version);
      const previousActive = forKind.find(s => s.isActive) ?? null;

      const checked = evaluatePublishCandidate(input, previousActive);
      if (!checked.ok) return checked;

      const nextVersion = (forKind[0]?.version ?? 0) + 1;
      for (const s of forKind) {
        if (s.isActive) s.isActive = false;
      }

      const created: CrawledSnapshotRecord<T> = {
        id: randomUUID(),
        kind: input.kind,
        version: nextVersion,
        isActive: true,
        payload: checked.validated,
        contentHash: checked.contentHash,
        sourceCount: input.sourceCount,
        itemCount: input.itemCount,
        jobId: input.jobId,
        crawledAt: input.crawledAt,
        createdAt: nowFn().toISOString(),
      };
      snapshots.set(created.id, created);

      // Retention: keep max 10 per kind (always keeping active).
      const updatedForKind = [...snapshots.values()]
        .filter(s => s.kind === input.kind)
        .sort((a, b) => Number(b.isActive) - Number(a.isActive) || b.version - a.version);
      for (const drop of updatedForKind.slice(CRAWLER_RETENTION_SNAPSHOTS)) {
        if (!drop.isActive) snapshots.delete(drop.id);
      }

      const previousCount = previousActive?.itemCount ?? 0;
      const delta = input.itemCount - previousCount;
      const diff: CrawlerDiffSummary = {
        previousVersion: previousActive?.version ?? null,
        newVersion: nextVersion,
        previousItemCount: previousCount,
        newItemCount: input.itemCount,
        deltaItems: delta,
        carriedForwardSources: input.carriedForwardSources,
        note:
          previousActive == null
            ? `Khởi tạo v${nextVersion} (${input.itemCount} mục)`
            : `Cập nhật v${previousActive.version} → v${nextVersion} (${delta >= 0 ? `+${delta}` : delta} mục${input.carriedForwardSources > 0 ? `, giữ lại ${input.carriedForwardSources} nguồn lỗi lẻ` : ""})`,
      };

      return { ok: true, snapshot: created, diff };
    },

    async finishJob(input) {
      const job = jobs.get(input.jobId);
      if (!job) throw new Error(`Unknown CrawlJob ${input.jobId}`);
      job.status = input.status;
      job.sourcesTotal = input.sourcesTotal;
      job.sourcesOk = input.sourcesOk;
      job.sourcesBlocked = input.sourcesBlocked;
      job.sourcesError = input.sourcesError;
      job.carriedForwardCount = input.carriedForwardCount;
      job.itemCount = input.itemCount;
      job.diffSummary = input.diffSummary;
      job.sourceAudit = input.sourceAudit;
      job.summaryLog = input.summaryLog.slice(0, 24_000);
      job.failureReason = input.failureReason?.slice(0, 500) ?? null;
      job.completedAt = nowFn().toISOString();

      const protectedIds = new Set(
        [...snapshots.values()].map(s => s.jobId).filter((v): v is string => Boolean(v)),
      );
      const ordered = [...jobs.values()].sort(
        (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
      );
      for (const drop of ordered.slice(CRAWLER_RETENTION_JOBS)) {
        if (drop.status !== "RUNNING" && !protectedIds.has(drop.id)) {
          jobs.delete(drop.id);
        }
      }

      return { ...job };
    },

    async rollbackSnapshot(kind, snapshotId) {
      const target = snapshots.get(snapshotId);
      if (!target || target.kind !== kind) return null;
      for (const s of snapshots.values()) {
        if (s.kind === kind && s.isActive) s.isActive = false;
      }
      target.isActive = true;
      return { ...target };
    },

    async getActiveSnapshot<T = unknown>(kind: CrawlerKind) {
      const active = [...snapshots.values()]
        .filter(s => s.kind === kind && s.isActive)
        .sort((a, b) => b.version - a.version)[0];
      return active ? (active as CrawledSnapshotRecord<T>) : null;
    },

    async getSnapshotByVersion<T = unknown>(kind: CrawlerKind, version: number) {
      const hit = [...snapshots.values()].find(s => s.kind === kind && s.version === version);
      return hit ? (hit as CrawledSnapshotRecord<T>) : null;
    },

    async listSnapshots(kind, limitPerKind = CRAWLER_RETENTION_SNAPSHOTS) {
      const list = [...snapshots.values()]
        .filter(s => !kind || s.kind === kind)
        .sort((a, b) => a.kind.localeCompare(b.kind) || b.version - a.version);
      return kind ? list.slice(0, limitPerKind) : list;
    },

    async listJobs(limit = 50) {
      return [...jobs.values()]
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
        .slice(0, limit);
    },

    async listSourceRules(kind) {
      return [...sourceRules.values()]
        .filter(r => !kind || r.kind === kind)
        .sort((a, b) => a.sourceKey.localeCompare(b.sourceKey));
    },

    async upsertSourceRule(input) {
      const rec: CrawlerSourceRuleRecord = {
        sourceKey: input.sourceKey,
        kind: input.kind,
        url: input.url,
        label: input.label,
        enabled: input.enabled,
        updatedById: input.updatedById ?? null,
        updatedAt: nowFn().toISOString(),
      };
      sourceRules.set(input.sourceKey, rec);
      return { ...rec };
    },

    async listExclusions(kind) {
      return [...exclusions.values()]
        .filter(e => !kind || e.kind === kind)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },

    async addExclusion(input) {
      const mapKey = `${input.kind}:${input.itemKey}`;
      const existing = exclusions.get(mapKey);
      const rec: CrawlerItemExclusionRecord = {
        id: existing?.id ?? randomUUID(),
        kind: input.kind,
        itemKey: input.itemKey,
        itemLabel: input.itemLabel,
        reason: input.reason ?? null,
        excludedById: input.excludedById ?? null,
        createdAt: existing?.createdAt ?? nowFn().toISOString(),
      };
      exclusions.set(mapKey, rec);
      return { ...rec };
    },

    async removeExclusion(kind, itemKey) {
      return exclusions.delete(`${kind}:${itemKey}`);
    },

    async getFlightMonthCache(input) {
      const now = input.now ?? nowFn();
      const key = `${input.originCode.trim().toUpperCase()}:${input.destinationCode.trim().toUpperCase()}:${input.yearMonth}`;
      const hit = flightMonthCache.get(key);
      if (!hit || Date.parse(hit.expiresAt) <= now.getTime()) return null;
      return { ...hit, days: hit.days.map(d => ({ ...d })) };
    },

    async upsertFlightMonthCache(input) {
      const originCode = input.originCode.trim().toUpperCase();
      const destinationCode = input.destinationCode.trim().toUpperCase();
      const fetchedMs = Date.parse(input.fetchedAt);
      const expiresAt = new Date((Number.isFinite(fetchedMs) ? fetchedMs : nowFn().getTime()) + (input.ttlMs ?? FLIGHT_MONTH_CACHE_TTL_MS)).toISOString();
      const rec: FlightMonthCacheRecord = {
        originCode,
        destinationCode,
        yearMonth: input.yearMonth,
        days: input.days.map(d => ({ ...d })),
        sourceUrl: input.sourceUrl,
        fetchedAt: input.fetchedAt,
        expiresAt,
      };
      flightMonthCache.set(`${originCode}:${destinationCode}:${input.yearMonth}`, rec);
      return { ...rec, days: rec.days.map(d => ({ ...d })) };
    },

    async pruneExpiredFlightMonthCache(now = nowFn()) {
      let count = 0;
      for (const [k, rec] of flightMonthCache.entries()) {
        if (Date.parse(rec.expiresAt) <= now.getTime()) {
          flightMonthCache.delete(k);
          count += 1;
        }
      }
      return count;
    },

    async listFlightMonthCache(now = nowFn()) {
      return [...flightMonthCache.values()]
        .filter(rec => Date.parse(rec.expiresAt) > now.getTime())
        .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth) || a.originCode.localeCompare(b.originCode))
        .map(rec => ({ ...rec, days: rec.days.map(d => ({ ...d })) }));
    },

    async getGeocodeCacheBatch(queryHashes, now = nowFn()) {
      const out = new Map<string, CrawlerGeocodeCacheRecord>();
      for (const h of queryHashes) {
        const hit = geocodeCache.get(h);
        if (hit && Date.parse(hit.expiresAt) > now.getTime()) {
          out.set(h, { ...hit });
        }
      }
      return out;
    },

    async upsertGeocodeCache(records) {
      for (const rec of records) {
        geocodeCache.set(rec.queryHash, { ...rec });
      }
    },

    async pruneExpiredGeocodeCache(now = nowFn()) {
      let count = 0;
      for (const [k, rec] of geocodeCache.entries()) {
        if (Date.parse(rec.expiresAt) <= now.getTime()) {
          geocodeCache.delete(k);
          count += 1;
        }
      }
      return count;
    },

    async listItemOverrides(kind) {
      return [...itemOverrides.values()]
        .filter(o => !kind || o.kind === kind)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    },

    async upsertItemOverride(input) {
      const mapKey = `${input.kind}:${input.itemKey}`;
      const existing = itemOverrides.get(mapKey);
      const nowIso = nowFn().toISOString();
      const rec: CrawlerItemOverrideRecord = {
        id: existing?.id ?? randomUUID(),
        kind: input.kind,
        itemKey: input.itemKey.slice(0, 200),
        itemLabel: input.itemLabel.slice(0, 200),
        googleMapsUrl: input.googleMapsUrl.slice(0, 1000),
        googlePlaceId: input.googlePlaceId ? input.googlePlaceId.slice(0, 300) : null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        note: input.note ? input.note.slice(0, 400) : null,
        updatedById: input.updatedById ?? null,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      itemOverrides.set(mapKey, rec);
      return { ...rec };
    },

    async removeItemOverride(kind, itemKey) {
      return itemOverrides.delete(`${kind}:${itemKey}`);
    },
  };
}
