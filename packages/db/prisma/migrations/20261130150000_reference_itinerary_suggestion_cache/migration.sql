-- CreateTable
CREATE TABLE "reference_itinerary_suggestion_cache" (
    "itineraryId" TEXT NOT NULL,
    "version" VARCHAR(40) NOT NULL,
    "payload" JSONB NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reference_itinerary_suggestion_cache_pkey" PRIMARY KEY ("itineraryId")
);

-- AddForeignKey
ALTER TABLE "reference_itinerary_suggestion_cache" ADD CONSTRAINT "reference_itinerary_suggestion_cache_itineraryId_fkey" FOREIGN KEY ("itineraryId") REFERENCES "reference_itinerary"("id") ON DELETE CASCADE ON UPDATE CASCADE;
