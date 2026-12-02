-- AlterTable
ALTER TABLE "crawler_geocode_cache"
ADD COLUMN "googlePlaceId" VARCHAR(300),
ADD COLUMN "googleMapsUrl" VARCHAR(1000);

-- CreateTable
CREATE TABLE "crawler_item_override" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "itemKey" VARCHAR(200) NOT NULL,
    "itemLabel" VARCHAR(200) NOT NULL,
    "googleMapsUrl" VARCHAR(1000) NOT NULL,
    "googlePlaceId" VARCHAR(300),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "note" VARCHAR(400),
    "updatedById" VARCHAR(128),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "crawler_item_override_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crawler_item_override_kind_itemKey_key" ON "crawler_item_override"("kind", "itemKey");

-- CreateIndex
CREATE INDEX "crawler_item_override_kind_updatedAt_idx" ON "crawler_item_override"("kind", "updatedAt" DESC);
