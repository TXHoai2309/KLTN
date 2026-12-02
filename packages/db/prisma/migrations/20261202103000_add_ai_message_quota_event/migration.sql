-- ADR-68: Durable sliding-window AI message quota ledger across user-facing AI endpoints.
CREATE TABLE "ai_message_quota_event" (
  "id" TEXT NOT NULL,
  "principalKind" VARCHAR(16) NOT NULL CHECK ("principalKind" IN ('GUEST', 'USER')),
  "principalId" VARCHAR(128) NOT NULL,
  "networkId" CHAR(64) CHECK ("networkId" IS NULL OR "networkId" ~ '^[a-f0-9]{64}$'),
  "role" VARCHAR(16) NOT NULL CHECK ("role" IN ('GUEST', 'TRAVELER', 'ADMIN')),
  "endpoint" VARCHAR(48) NOT NULL,
  "requestKey" VARCHAR(200),
  "status" VARCHAR(16) NOT NULL CHECK ("status" IN ('RESERVED', 'COMMITTED', 'RELEASED')),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "ai_message_quota_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_message_quota_event_expiry_chk" CHECK ("expiresAt" > "createdAt")
);

CREATE INDEX "ai_message_quota_event_principalKind_principalId_status_cre_idx"
  ON "ai_message_quota_event"("principalKind", "principalId", "status", "createdAt");

CREATE INDEX "ai_message_quota_event_networkId_role_status_createdAt_idx"
  ON "ai_message_quota_event"("networkId", "role", "status", "createdAt");

CREATE INDEX "ai_message_quota_event_role_status_createdAt_idx"
  ON "ai_message_quota_event"("role", "status", "createdAt");

CREATE INDEX "ai_message_quota_event_status_createdAt_idx"
  ON "ai_message_quota_event"("status", "createdAt");

CREATE INDEX "ai_message_quota_event_expiresAt_idx"
  ON "ai_message_quota_event"("expiresAt");

CREATE UNIQUE INDEX "ai_message_quota_event_replay_uidx"
  ON "ai_message_quota_event"("principalKind", "principalId", "endpoint", "requestKey")
  WHERE "requestKey" IS NOT NULL;
