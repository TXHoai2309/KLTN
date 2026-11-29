-- CreateTable
CREATE TABLE "trip_soft_block" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "dayIndex" INTEGER NOT NULL,
    "afterVisit" INTEGER NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "placeId" VARCHAR(300),
    "note" VARCHAR(160),
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_soft_block_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trip_soft_block_tripId_dayIndex_sortOrder_idx" ON "trip_soft_block"("tripId", "dayIndex", "sortOrder");

-- AddForeignKey
ALTER TABLE "trip_soft_block" ADD CONSTRAINT "trip_soft_block_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
