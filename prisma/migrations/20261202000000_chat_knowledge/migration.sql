-- AI chat answer learning (lib/chatbot/knowledge.ts). Additive only.
-- Rollback: DROP TABLE "ChatKnowledge"; ALTER TABLE "ChatMessage" DROP COLUMN "unsure", DROP COLUMN "feedback", DROP COLUMN "flaggedAt", DROP COLUMN "gapResolvedAt", DROP COLUMN "knowledgeId"; DROP TYPE "ChatFeedback";

-- CreateEnum
CREATE TYPE "ChatFeedback" AS ENUM ('UP', 'DOWN');

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "feedback" "ChatFeedback",
ADD COLUMN     "flaggedAt" TIMESTAMP(3),
ADD COLUMN     "gapResolvedAt" TIMESTAMP(3),
ADD COLUMN     "knowledgeId" TEXT,
ADD COLUMN     "unsure" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ChatKnowledge" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "sourceMessageId" TEXT,
    "faqId" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatKnowledge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatKnowledge_isActive_idx" ON "ChatKnowledge"("isActive");

-- CreateIndex
CREATE INDEX "ChatMessage_role_gapResolvedAt_createdAt_idx" ON "ChatMessage"("role", "gapResolvedAt", "createdAt");

