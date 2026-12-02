-- ADR-71: every time window must carry a reason (why the time is good or to be avoided).
-- AlterTable
ALTER TABLE "destination_time_window" ALTER COLUMN "reason" SET NOT NULL;
