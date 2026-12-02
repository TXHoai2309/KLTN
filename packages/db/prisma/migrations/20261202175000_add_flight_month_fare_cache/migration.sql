-- Additive migration for Hybrid 60-day pre-crawl + on-demand flight monthly fare cache (24h TTL).
-- Table: flight_month_fare_cache.

CREATE TABLE "flight_month_fare_cache" (
    "id" TEXT NOT NULL,
    "originCode" CHAR(3) NOT NULL,
    "destinationCode" CHAR(3) NOT NULL,
    "yearMonth" CHAR(7) NOT NULL,
    "daysJson" JSONB NOT NULL,
    "sourceUrl" VARCHAR(500) NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "flight_month_fare_cache_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "flight_month_fare_cache_originCode_destinationCode_yearMonth_key"
  ON "flight_month_fare_cache"("originCode", "destinationCode", "yearMonth");

CREATE INDEX "flight_month_fare_cache_expiresAt_idx"
  ON "flight_month_fare_cache"("expiresAt");
