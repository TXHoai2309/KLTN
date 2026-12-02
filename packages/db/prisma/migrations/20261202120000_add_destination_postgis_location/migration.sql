-- ADR-67 (Phase 6): PostGIS spatial geography column, automatic sync trigger, and GIST index on destination.
-- Additive migration: existing CRUD writes to latitude/longitude require zero code changes.

CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE "destination"
ADD COLUMN IF NOT EXISTS "location" geography(Point, 4326);

UPDATE "destination"
SET "location" = ST_SetSRID(ST_MakePoint("longitude", "latitude"), 4326)::geography
WHERE "latitude" IS NOT NULL
  AND "longitude" IS NOT NULL
  AND "latitude" BETWEEN -90 AND 90
  AND "longitude" BETWEEN -180 AND 180
  AND "location" IS NULL;

CREATE OR REPLACE FUNCTION sync_destination_location_geography()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."latitude" IS NOT NULL
     AND NEW."longitude" IS NOT NULL
     AND NEW."latitude" BETWEEN -90 AND 90
     AND NEW."longitude" BETWEEN -180 AND 180 THEN
    NEW."location" := ST_SetSRID(ST_MakePoint(NEW."longitude", NEW."latitude"), 4326)::geography;
  ELSE
    NEW."location" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS destination_sync_location_geography ON "destination";

CREATE TRIGGER destination_sync_location_geography
BEFORE INSERT OR UPDATE OF "latitude", "longitude" ON "destination"
FOR EACH ROW
EXECUTE FUNCTION sync_destination_location_geography();

CREATE INDEX IF NOT EXISTS "destination_location_gist_idx"
ON "destination" USING GIST ("location");

