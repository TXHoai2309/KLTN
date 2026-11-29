-- CreateEnum
CREATE TYPE "DestinationEffortLevel" AS ENUM ('EASY', 'MODERATE', 'HARD');

-- AlterTable
ALTER TABLE "destination" ADD COLUMN     "effortLevel" "DestinationEffortLevel",
ADD COLUMN     "experienceTags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "priority" SMALLINT,
ADD COLUMN     "visitWindows" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- RenameForeignKey
ALTER TABLE "assistant_planning_workspace" RENAME CONSTRAINT "assistant_planning_workspace_conversation_fkey" TO "assistant_planning_workspace_conversationId_fkey";

-- RenameForeignKey
ALTER TABLE "assistant_planning_workspace" RENAME CONSTRAINT "assistant_planning_workspace_user_fkey" TO "assistant_planning_workspace_userId_fkey";
