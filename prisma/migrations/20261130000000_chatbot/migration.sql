-- AI Chat Assistant (lib/chatbot). Additive only: two enums, two PushEvent
-- values, three new tables. Nothing existing changes.
-- Rollback: DROP TABLE "ChatMessage", "ChatConversation", "ChatbotSettings";
-- DROP TYPE "ChatMode", "ChatRole"; (enum values cannot be dropped from
-- PushEvent; unused values are harmless).

-- CreateEnum
CREATE TYPE "ChatMode" AS ENUM ('AI', 'HUMAN');

-- CreateEnum
CREATE TYPE "ChatRole" AS ENUM ('USER', 'ASSISTANT', 'AGENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PushEvent" ADD VALUE 'CHAT_NEEDS_HUMAN';
ALTER TYPE "PushEvent" ADD VALUE 'CHAT_NEW_MESSAGE';

-- CreateTable
CREATE TABLE "ChatbotSettings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT,
    "model" TEXT,
    "welcomeEn" TEXT,
    "welcomeBn" TEXT,
    "welcomeAr" TEXT,
    "extraInstructions" TEXT,
    "dailyMessageCap" INTEGER NOT NULL DEFAULT 500,
    "officeTimezone" TEXT NOT NULL DEFAULT 'Asia/Dhaka',
    "officeDays" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4]::INTEGER[],
    "officeStart" TEXT NOT NULL DEFAULT '10:00',
    "officeEnd" TEXT NOT NULL DEFAULT '18:00',
    "handbackMinutes" INTEGER NOT NULL DEFAULT 30,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatbotSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatConversation" (
    "id" TEXT NOT NULL,
    "visitorToken" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "pagePath" TEXT NOT NULL,
    "mode" "ChatMode" NOT NULL DEFAULT 'AI',
    "needsHuman" BOOLEAN NOT NULL DEFAULT false,
    "humanRequestedAt" TIMESTAMP(3),
    "humanSince" TIMESTAMP(3),
    "assignedAdminId" TEXT,
    "assignedAdminName" TEXT,
    "visitorEmail" TEXT,
    "visitorName" TEXT,
    "leadId" TEXT,
    "lastVisitorSeenAt" TIMESTAMP(3),
    "lastVisitorMsgAt" TIMESTAMP(3),
    "lastAgentMsgAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" "ChatRole" NOT NULL,
    "content" TEXT NOT NULL,
    "authorName" TEXT,
    "authorId" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DOUBLE PRECISION,
    "error" TEXT,
    "seenByVisitorAt" TIMESTAMP(3),
    "emailedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatConversation_visitorToken_key" ON "ChatConversation"("visitorToken");

-- CreateIndex
CREATE INDEX "ChatConversation_updatedAt_idx" ON "ChatConversation"("updatedAt");

-- CreateIndex
CREATE INDEX "ChatConversation_needsHuman_mode_idx" ON "ChatConversation"("needsHuman", "mode");

-- CreateIndex
CREATE INDEX "ChatMessage_conversationId_createdAt_idx" ON "ChatMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessage_role_createdAt_idx" ON "ChatMessage"("role", "createdAt");

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

