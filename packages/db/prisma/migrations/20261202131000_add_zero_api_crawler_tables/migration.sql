-- Additive migration for ADR-69 Zero-API Polite Crawler persistence tables.
-- Tables: crawl_job, crawled_catalog_snapshot, crawler_source_rule, crawler_item_exclusion.

CREATE TABLE "crawl_job" (
    "id" TEXT NOT NULL,
    "target" VARCHAR(24) NOT NULL,
    "trigger" VARCHAR(16) NOT NULL,
    "requestedById" VARCHAR(128),
    "idempotencyKey" VARCHAR(200),
    "status" VARCHAR(16) NOT NULL,
    "leaseExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "sourcesTotal" INTEGER NOT NULL DEFAULT 0,
    "sourcesOk" INTEGER NOT NULL DEFAULT 0,
    "sourcesBlocked" INTEGER NOT NULL DEFAULT 0,
    "sourcesError" INTEGER NOT NULL DEFAULT 0,
    "carriedForwardCount" INTEGER NOT NULL DEFAULT 0,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "diffSummary" JSONB,
    "sourceAudit" JSONB,
    "summaryLog" TEXT NOT NULL DEFAULT '',
    "failureReason" VARCHAR(500),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "crawl_job_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crawled_catalog_snapshot" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "version" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "payload" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "sourceCount" INTEGER NOT NULL,
    "itemCount" INTEGER NOT NULL,
    "jobId" TEXT,
    "crawledAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crawled_catalog_snapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crawler_source_rule" (
    "sourceKey" VARCHAR(128) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" VARCHAR(128),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "crawler_source_rule_pkey" PRIMARY KEY ("sourceKey")
);

CREATE TABLE "crawler_item_exclusion" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "itemKey" VARCHAR(200) NOT NULL,
    "itemLabel" VARCHAR(200) NOT NULL,
    "reason" VARCHAR(400),
    "excludedById" VARCHAR(128),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crawler_item_exclusion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "crawl_job_idempotencyKey_key" ON "crawl_job"("idempotencyKey");
CREATE INDEX "crawl_job_target_status_leaseExpiresAt_idx" ON "crawl_job"("target", "status", "leaseExpiresAt");
CREATE INDEX "crawl_job_status_leaseExpiresAt_idx" ON "crawl_job"("status", "leaseExpiresAt");
CREATE INDEX "crawl_job_startedAt_idx" ON "crawl_job"("startedAt" DESC);

CREATE UNIQUE INDEX "crawled_catalog_snapshot_kind_version_key" ON "crawled_catalog_snapshot"("kind", "version");
CREATE INDEX "crawled_catalog_snapshot_kind_isActive_idx" ON "crawled_catalog_snapshot"("kind", "isActive");
CREATE INDEX "crawled_catalog_snapshot_kind_createdAt_idx" ON "crawled_catalog_snapshot"("kind", "createdAt" DESC);

CREATE INDEX "crawler_source_rule_kind_enabled_idx" ON "crawler_source_rule"("kind", "enabled");

CREATE UNIQUE INDEX "crawler_item_exclusion_kind_itemKey_key" ON "crawler_item_exclusion"("kind", "itemKey");
CREATE INDEX "crawler_item_exclusion_kind_createdAt_idx" ON "crawler_item_exclusion"("kind", "createdAt" DESC);

ALTER TABLE "crawled_catalog_snapshot"
  ADD CONSTRAINT "crawled_catalog_snapshot_jobId_fkey"
  FOREIGN KEY ("jobId") REFERENCES "crawl_job"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
