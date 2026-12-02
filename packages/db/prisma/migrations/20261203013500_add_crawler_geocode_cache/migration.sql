-- Additive migration for ADR-71 deterministic auto-geocoding DB cache (90d HIT / 14d MISS TTL).
-- Table: crawler_geocode_cache.

CREATE TABLE "crawler_geocode_cache" (
    "queryHash" CHAR(64) NOT NULL,
    "normalizedText" VARCHAR(320) NOT NULL,
    "clusterId" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "provider" VARCHAR(24),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "displayName" VARCHAR(300),
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "crawler_geocode_cache_pkey" PRIMARY KEY ("queryHash")
);

CREATE INDEX "crawler_geocode_cache_expiresAt_idx"
  ON "crawler_geocode_cache"("expiresAt");

CREATE INDEX "crawler_geocode_cache_clusterId_status_idx"
  ON "crawler_geocode_cache"("clusterId", "status");
