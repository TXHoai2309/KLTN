-- CreateEnum
CREATE TYPE "ReferenceItineraryTheme" AS ENUM ('CLOUD_HUNTING', 'RELAXED', 'CULTURE', 'FAMOUS', 'PHOTOGRAPHY', 'FLOWER_SEASON');

-- CreateEnum
CREATE TYPE "ReferenceItineraryPace" AS ENUM ('RELAXED', 'MODERATE', 'PACKED');

-- AlterTable
ALTER TABLE "trip" ADD COLUMN     "sourceReferenceItineraryId" TEXT,
ADD COLUMN     "sourceReferenceValidation" JSONB;

-- CreateTable
CREATE TABLE "reference_itinerary" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(2000) NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "transports" "TripTransport"[],
    "themes" "ReferenceItineraryTheme"[],
    "pace" "ReferenceItineraryPace" NOT NULL,
    "bestMonths" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "sourceNote" VARCHAR(1000),
    "reviewedAt" DATE,
    "visibility" "DestinationVisibility" NOT NULL DEFAULT 'HIDDEN',
    "publishedValidation" JSONB,
    "publishedAt" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reference_itinerary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_itinerary_day" (
    "id" TEXT NOT NULL,
    "itineraryId" TEXT NOT NULL,
    "dayIndex" INTEGER NOT NULL,
    "overnightTown" VARCHAR(100),
    "note" VARCHAR(1000),
    "startMinute" INTEGER,
    "endMinute" INTEGER,

    CONSTRAINT "reference_itinerary_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_itinerary_stop" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "destinationId" TEXT NOT NULL,
    "plannedDurationMinutes" INTEGER,

    CONSTRAINT "reference_itinerary_stop_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reference_itinerary_slug_key" ON "reference_itinerary"("slug");

-- CreateIndex
CREATE INDEX "reference_itinerary_visibility_idx" ON "reference_itinerary"("visibility");

-- CreateIndex
CREATE UNIQUE INDEX "reference_itinerary_day_itineraryId_dayIndex_key" ON "reference_itinerary_day"("itineraryId", "dayIndex");

-- CreateIndex
CREATE INDEX "reference_itinerary_stop_destinationId_idx" ON "reference_itinerary_stop"("destinationId");

-- CreateIndex
CREATE UNIQUE INDEX "reference_itinerary_stop_dayId_order_key" ON "reference_itinerary_stop"("dayId", "order");

-- AddForeignKey
ALTER TABLE "reference_itinerary_day" ADD CONSTRAINT "reference_itinerary_day_itineraryId_fkey" FOREIGN KEY ("itineraryId") REFERENCES "reference_itinerary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_itinerary_stop" ADD CONSTRAINT "reference_itinerary_stop_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "reference_itinerary_day"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_itinerary_stop" ADD CONSTRAINT "reference_itinerary_stop_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "destination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip" ADD CONSTRAINT "trip_sourceReferenceItineraryId_fkey" FOREIGN KEY ("sourceReferenceItineraryId") REFERENCES "reference_itinerary"("id") ON DELETE SET NULL ON UPDATE CASCADE;

