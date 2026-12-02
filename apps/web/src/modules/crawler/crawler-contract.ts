import { z } from "zod";

export const CRAWLER_KINDS = [
  "TRANSIT",
  "LODGING",
  "FLIGHTS",
  "DINING",
  "ACTIVITIES",
  "RENTALS",
  "FUEL",
  "ADMIN_UNITS",
] as const;
export type CrawlerKind = (typeof CRAWLER_KINDS)[number];
export const crawlerKindSchema = z.enum(CRAWLER_KINDS);

export const CRAWLER_TARGETS = [
  ...CRAWLER_KINDS,
  "DAILY",
  "ALL",
] as const;
export type CrawlerTarget = (typeof CRAWLER_TARGETS)[number];
export const crawlerTargetSchema = z.enum(CRAWLER_TARGETS);

export const CRAWLER_TRIGGERS = ["ADMIN", "CRON", "CLI"] as const;
export type CrawlerTrigger = (typeof CRAWLER_TRIGGERS)[number];
export const crawlerTriggerSchema = z.enum(CRAWLER_TRIGGERS);

export const CRAWLER_JOB_STATUSES = ["RUNNING", "COMPLETED", "FAILED"] as const;
export type CrawlerJobStatus = (typeof CRAWLER_JOB_STATUSES)[number];

/** Exclusive running lock lease duration (6 minutes) so a crashed serverless call releases automatically. */
export const CRAWLER_LEASE_MS = 6 * 60 * 1000;
/** Minimum item count floor relative to previous active snapshot before auto-publishing. */
export const CRAWLER_MIN_ITEM_RATIO = 0.6;
/** Maximum retained snapshots per domain (active snapshot is always preserved). */
export const CRAWLER_RETENTION_SNAPSHOTS = 10;
/** Maximum retained crawl job rows (jobs referenced by retained snapshots are preserved). */
export const CRAWLER_RETENTION_JOBS = 100;
/** Default short-lived in-memory snapshot cache TTL to avoid repeated Neon DB hits. */
export const CRAWLER_CACHE_TTL_MS = 5 * 60 * 1000;

export const STALENESS_DAYS_BY_KIND: Record<CrawlerKind, number> = {
  FLIGHTS: 3,
  FUEL: 3,
  TRANSIT: 30,
  LODGING: 30,
  DINING: 30,
  ACTIVITIES: 30,
  RENTALS: 30,
  ADMIN_UNITS: 365,
};

export const CRAWLER_KIND_LABELS: Record<CrawlerKind, string> = {
  TRANSIT: "Xe khách & Tàu hỏa",
  LODGING: "Homestay & Lưu trú Hà Giang",
  FLIGHTS: "Vé máy bay về Hà Nội",
  DINING: "Ẩm thực & Cà phê Hà Giang",
  ACTIVITIES: "Điểm tham quan & Check-in phụ",
  RENTALS: "Thuê xe máy & Ô tô Hà Giang",
  FUEL: "Giá xăng vùng 2",
  ADMIN_UNITS: "Xã/Phường tỉnh 08",
};

export function expandTargetToKinds(target: CrawlerTarget): CrawlerKind[] {
  switch (target) {
    case "DAILY":
      return ["FLIGHTS", "FUEL"];
    case "ALL":
      return ["TRANSIT", "LODGING", "FLIGHTS", "DINING", "ACTIVITIES", "RENTALS", "FUEL"];
    default:
      return [target];
  }
}

export function targetsOverlap(a: CrawlerTarget, b: CrawlerTarget): boolean {
  const setA = new Set(expandTargetToKinds(a));
  return expandTargetToKinds(b).some(kind => setA.has(kind));
}

export type CatalogStalenessInfo = {
  crawledAt: string;
  ageDays: number;
  isStale: boolean;
  staleThresholdDays: number;
};

export function computeCatalogStaleness(
  kind: CrawlerKind,
  crawledAtIso: string,
  now: Date = new Date(),
): CatalogStalenessInfo {
  const threshold = STALENESS_DAYS_BY_KIND[kind];
  const parsed = Date.parse(crawledAtIso);
  if (!Number.isFinite(parsed)) {
    return {
      crawledAt: crawledAtIso,
      ageDays: threshold + 1,
      isStale: true,
      staleThresholdDays: threshold,
    };
  }
  const diffMs = Math.max(0, now.getTime() - parsed);
  const ageDays = Math.floor(diffMs / 86_400_000);
  return {
    crawledAt: crawledAtIso,
    ageDays,
    isStale: diffMs > threshold * 86_400_000,
    staleThresholdDays: threshold,
  };
}

export function formatVietnamDateDdMmYyyy(iso: string): string {
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return iso.slice(0, 10);
  const formatter = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return formatter.format(parsed);
}

export type CrawlerSourceDefinition = {
  sourceKey: string;
  kind: CrawlerKind;
  url: string;
  label: string;
  adapter: string;
};

export const crawlerSourceAuditRowSchema = z.object({
  sourceKey: z.string().min(1).max(128),
  kind: crawlerKindSchema,
  url: z.string().url(),
  label: z.string().max(200),
  adapter: z.string().max(80),
  status: z.enum(["OK", "NOT_MODIFIED", "BLOCKED_BY_POLICY", "ERROR", "DISABLED", "CARRIED_FORWARD"]),
  httpStatus: z.number().int().nullable(),
  fetchedAt: z.string().datetime(),
  contentHash: z.string().nullable(),
  extractedCount: z.number().int().min(0),
  carriedForward: z.boolean().default(false),
  detail: z.string().max(320),
}).strict();
export type CrawlerSourceAuditRow = z.infer<typeof crawlerSourceAuditRowSchema>;

export const crawlerDiffSummarySchema = z.object({
  previousVersion: z.number().int().nullable(),
  newVersion: z.number().int().nullable(),
  previousItemCount: z.number().int().min(0),
  newItemCount: z.number().int().min(0),
  deltaItems: z.number().int(),
  carriedForwardSources: z.number().int().min(0),
  note: z.string().max(320),
}).strict();
export type CrawlerDiffSummary = z.infer<typeof crawlerDiffSummarySchema>;

export type CrawlerStreamEvent =
  | {
      type: "started";
      jobId: string;
      target: CrawlerTarget;
      startedAt: string;
    }
  | {
      type: "log";
      at: string;
      level: "info" | "warn" | "error" | "ok";
      kind?: CrawlerKind;
      message: string;
    }
  | {
      type: "progress";
      at: string;
      kind: CrawlerKind;
      completed: number;
      total: number;
      detail: string;
    }
  | {
      type: "kind_done";
      at: string;
      kind: CrawlerKind;
      status: "PUBLISHED" | "REJECTED" | "ERROR";
      version: number | null;
      itemCount: number;
      detail: string;
    }
  | {
      type: "done";
      at: string;
      jobId: string;
      status: "COMPLETED" | "FAILED";
      sourcesTotal: number;
      sourcesOk: number;
      sourcesBlocked: number;
      sourcesError: number;
      carriedForwardCount: number;
      itemCount: number;
      summary: string;
    }
  | {
      type: "error";
      at: string;
      code: string;
      message: string;
    };

export type CrawlJobRecord = {
  id: string;
  target: CrawlerTarget;
  trigger: CrawlerTrigger;
  requestedById: string | null;
  idempotencyKey: string | null;
  status: CrawlerJobStatus;
  leaseExpiresAt: string;
  sourcesTotal: number;
  sourcesOk: number;
  sourcesBlocked: number;
  sourcesError: number;
  carriedForwardCount: number;
  itemCount: number;
  diffSummary: Record<string, CrawlerDiffSummary> | null;
  sourceAudit: CrawlerSourceAuditRow[] | null;
  summaryLog: string;
  failureReason: string | null;
  startedAt: string;
  completedAt: string | null;
};

export type CrawledSnapshotRecord<T = unknown> = {
  id: string;
  kind: CrawlerKind;
  version: number;
  isActive: boolean;
  payload: T;
  contentHash: string;
  sourceCount: number;
  itemCount: number;
  jobId: string | null;
  crawledAt: string;
  createdAt: string;
};

export type CrawlerSourceRuleRecord = {
  sourceKey: string;
  kind: CrawlerKind;
  url: string;
  label: string;
  enabled: boolean;
  updatedById: string | null;
  updatedAt: string;
};

export type CrawlerItemExclusionRecord = {
  id: string;
  kind: CrawlerKind;
  itemKey: string;
  itemLabel: string;
  reason: string | null;
  excludedById: string | null;
  createdAt: string;
};
