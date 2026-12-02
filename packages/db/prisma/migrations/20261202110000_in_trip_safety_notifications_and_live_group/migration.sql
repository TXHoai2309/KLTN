-- ADR-67: Notification Center, Self-Operating Road Safety Alerts, Opt-In Group Live Location, Beacons (Rally Point / SOS), and Group Chat Media Attachments.

-- Enums
CREATE TYPE "UserNotificationType" AS ENUM (
  'COMPANION_ITINERARY_CHANGED',
  'COMPANION_MEMBER_JOINED',
  'COMPANION_MEMBER_LEFT',
  'COMPANION_MEMBER_REMOVED',
  'COMPANION_SOS',
  'COMPANION_RALLY_POINT',
  'COMPANION_STRAGGLER',
  'SAFETY_ALERT_MATCHED',
  'TRIP_UPCOMING_REMINDER'
);

CREATE TYPE "UserNotificationPriority" AS ENUM ('NORMAL', 'HIGH');

CREATE TYPE "RoadSafetyAlertCategory" AS ENUM (
  'LANDSLIDE',
  'ACCIDENT',
  'FOG',
  'ROADWORK',
  'WEATHER_HAZARD',
  'CLOSED',
  'CONGESTION',
  'OTHER'
);

CREATE TYPE "RoadSafetyAlertSeverity" AS ENUM ('ADVISORY', 'HIGH');
CREATE TYPE "RoadSafetyAlertStatus" AS ENUM ('ACTIVE', 'RESOLVED', 'HIDDEN_BY_ADMIN');
CREATE TYPE "RoadSafetyAlertVoteKind" AS ENUM ('STILL_ACTIVE', 'RESOLVED');

CREATE TYPE "CompanionLocationSource" AS ENUM ('GPS', 'MANUAL');
CREATE TYPE "CompanionLocationShareMode" AS ENUM ('ONE_HOUR', 'END_OF_DAY', 'TRIP_END');

CREATE TYPE "CompanionBeaconKind" AS ENUM ('RALLY_POINT', 'SOS');
CREATE TYPE "CompanionBeaconStatus" AS ENUM ('ACTIVE', 'RESOLVED');
CREATE TYPE "CompanionSosCategory" AS ENUM ('FLAT_TIRE', 'OUT_OF_FUEL', 'LOST', 'WEATHER', 'MEDICAL', 'OTHER');

CREATE TYPE "CompanionAttachmentKind" AS ENUM ('IMAGE', 'VOICE');

-- 1. User Notification
CREATE TABLE "user_notification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "UserNotificationType" NOT NULL,
  "priority" "UserNotificationPriority" NOT NULL DEFAULT 'NORMAL',
  "title" VARCHAR(200) NOT NULL,
  "body" VARCHAR(500) NOT NULL,
  "href" VARCHAR(500) NOT NULL,
  "dedupeKey" VARCHAR(200),
  "metadata" JSONB,
  "readAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "user_notification_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "user_notification_userId_dedupeKey_key" ON "user_notification"("userId", "dedupeKey");
CREATE INDEX "user_notification_userId_readAt_createdAt_idx" ON "user_notification"("userId", "readAt", "createdAt");
CREATE INDEX "user_notification_userId_createdAt_idx" ON "user_notification"("userId", "createdAt");

-- 2. Road Safety Alert & Community Votes
CREATE TABLE "road_safety_alert" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "category" "RoadSafetyAlertCategory" NOT NULL,
  "customTitle" VARCHAR(120),
  "severity" "RoadSafetyAlertSeverity" NOT NULL DEFAULT 'ADVISORY',
  "status" "RoadSafetyAlertStatus" NOT NULL DEFAULT 'ACTIVE',
  "description" VARCHAR(1000) NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "destinationId" TEXT,
  "radiusKm" DOUBLE PRECISION NOT NULL DEFAULT 5,
  "imageUrl" VARCHAR(2000),
  "confirmCount" INTEGER NOT NULL DEFAULT 1,
  "resolveVoteCount" INTEGER NOT NULL DEFAULT 0,
  "lastConfirmedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMPTZ(3),
  "resolvedByUserId" TEXT,
  "hiddenReason" VARCHAR(300),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "road_safety_alert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "road_safety_alert_coords_chk" CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
  CONSTRAINT "road_safety_alert_radius_chk" CHECK ("radiusKm" > 0 AND "radiusKm" <= 50),
  CONSTRAINT "road_safety_alert_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "road_safety_alert_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "destination"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "road_safety_alert_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "road_safety_alert_status_category_createdAt_idx" ON "road_safety_alert"("status", "category", "createdAt");
CREATE INDEX "road_safety_alert_destinationId_status_idx" ON "road_safety_alert"("destinationId", "status");
CREATE INDEX "road_safety_alert_authorId_createdAt_idx" ON "road_safety_alert"("authorId", "createdAt");

CREATE TABLE "road_safety_alert_vote" (
  "alertId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" "RoadSafetyAlertVoteKind" NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "road_safety_alert_vote_pkey" PRIMARY KEY ("alertId", "userId", "kind"),
  CONSTRAINT "road_safety_alert_vote_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "road_safety_alert"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "road_safety_alert_vote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "road_safety_alert_vote_userId_createdAt_idx" ON "road_safety_alert_vote"("userId", "createdAt");

-- 3. Group Live Location (latest-only single row per member)
CREATE TABLE "trip_companion_member_location" (
  "publicationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "accuracyMeters" DOUBLE PRECISION,
  "source" "CompanionLocationSource" NOT NULL,
  "shareMode" "CompanionLocationShareMode" NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "trip_companion_member_location_pkey" PRIMARY KEY ("publicationId", "userId"),
  CONSTRAINT "trip_companion_member_location_coords_chk" CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
  CONSTRAINT "trip_companion_member_location_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "trip_companion_publication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "trip_companion_member_location_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "trip_companion_member_location_publicationId_expiresAt_idx" ON "trip_companion_member_location"("publicationId", "expiresAt");

-- 4. Group Beacons (Rally Point / SOS)
CREATE TABLE "trip_companion_beacon" (
  "id" TEXT NOT NULL,
  "publicationId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "kind" "CompanionBeaconKind" NOT NULL,
  "status" "CompanionBeaconStatus" NOT NULL DEFAULT 'ACTIVE',
  "sosCategory" "CompanionSosCategory",
  "title" VARCHAR(160) NOT NULL,
  "note" VARCHAR(1000),
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "meetAt" TIMESTAMPTZ(3),
  "imageUrl" VARCHAR(2000),
  "resolvedAt" TIMESTAMPTZ(3),
  "resolvedByUserId" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "trip_companion_beacon_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "trip_companion_beacon_coords_chk" CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
  CONSTRAINT "trip_companion_beacon_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "trip_companion_publication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "trip_companion_beacon_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "trip_companion_beacon_resolvedByUserId_fkey" FOREIGN KEY ("resolvedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "trip_companion_beacon_publicationId_kind_status_idx" ON "trip_companion_beacon"("publicationId", "kind", "status");
CREATE INDEX "trip_companion_beacon_publicationId_createdByUserId_kind_st_idx" ON "trip_companion_beacon"("publicationId", "createdByUserId", "kind", "status");

-- 5. Group Chat Media Attachments
CREATE TABLE "trip_companion_message_attachment" (
  "id" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "kind" "CompanionAttachmentKind" NOT NULL,
  "url" VARCHAR(2000) NOT NULL,
  "mimeType" VARCHAR(100) NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "durationSeconds" INTEGER,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "trip_companion_message_attachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "trip_companion_message_attachment_size_chk" CHECK ("byteSize" > 0 AND "byteSize" <= 4194304),
  CONSTRAINT "trip_companion_message_attachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "trip_companion_message"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "trip_companion_message_attachment_messageId_sortOrder_idx" ON "trip_companion_message_attachment"("messageId", "sortOrder");
