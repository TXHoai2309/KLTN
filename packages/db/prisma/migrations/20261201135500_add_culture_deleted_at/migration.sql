-- AlterTable
ALTER TABLE "culture_content" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "culture_content_deletedAt_visibility_title_id_idx" ON "culture_content"("deletedAt", "visibility", "title", "id");
