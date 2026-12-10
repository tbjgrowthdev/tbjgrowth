-- AI chat: per-visitor daily limits (lib/chatbot/limits.ts). Additive only.
-- visitorKey is a keyed hash of IP + UTC day, never the IP itself.
-- Rollback: DROP INDEX "ChatConversation_visitorKey_createdAt_idx"; ALTER TABLE "ChatConversation" DROP COLUMN "visitorKey";

-- AlterTable
ALTER TABLE "ChatConversation" ADD COLUMN     "visitorKey" TEXT;
-- CreateIndex
CREATE INDEX "ChatConversation_visitorKey_createdAt_idx" ON "ChatConversation"("visitorKey", "createdAt");
