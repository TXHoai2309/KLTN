-- ADR-71: structured visit timing for destinations (admin-entered best/avoid time windows and special calendar rules).
-- CreateEnum
CREATE TYPE "DestinationTimeWindowKind" AS ENUM ('BEST', 'AVOID');

-- CreateEnum
CREATE TYPE "DestinationScheduleRuleKind" AS ENUM ('EVERY_N_DAYS', 'LUNAR_YEARLY', 'SOLAR_YEARLY');

-- CreateEnum
CREATE TYPE "DestinationScheduleRuleEffect" AS ENUM ('ONLY_OPEN', 'HIGHLIGHT');

-- CreateTable
CREATE TABLE "destination_time_window" (
    "id" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "DestinationTimeWindowKind" NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "months" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "reason" VARCHAR(300),

    CONSTRAINT "destination_time_window_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "destination_schedule_rule" (
    "id" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "DestinationScheduleRuleKind" NOT NULL,
    "effect" "DestinationScheduleRuleEffect" NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "intervalDays" INTEGER,
    "anchorDate" DATE,
    "month" INTEGER,
    "day" INTEGER,
    "durationDays" INTEGER NOT NULL DEFAULT 1,
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "note" VARCHAR(500),

    CONSTRAINT "destination_schedule_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "destination_time_window_destinationId_position_key" ON "destination_time_window"("destinationId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "destination_schedule_rule_destinationId_position_key" ON "destination_schedule_rule"("destinationId", "position");

-- AddForeignKey
ALTER TABLE "destination_time_window" ADD CONSTRAINT "destination_time_window_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "destination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "destination_schedule_rule" ADD CONSTRAINT "destination_schedule_rule_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "destination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

