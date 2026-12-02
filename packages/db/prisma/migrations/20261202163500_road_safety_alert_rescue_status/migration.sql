-- Additive columns on road_safety_alert for community "Đã gọi cứu hộ" coordination status.
ALTER TABLE "road_safety_alert"
  ADD COLUMN "rescueContactedAt" TIMESTAMPTZ(3),
  ADD COLUMN "rescueContactedByUserId" TEXT,
  ADD COLUMN "rescueNote" VARCHAR(300);

ALTER TABLE "road_safety_alert"
  ADD CONSTRAINT "road_safety_alert_rescueContactedByUserId_fkey"
  FOREIGN KEY ("rescueContactedByUserId") REFERENCES "user"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
