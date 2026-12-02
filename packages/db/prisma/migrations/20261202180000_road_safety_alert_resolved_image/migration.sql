-- Additive column on road_safety_alert for mandatory proof-of-resolution photo when marking "Đường đã thông".
ALTER TABLE "road_safety_alert"
  ADD COLUMN "resolvedImageUrl" VARCHAR(2000);
