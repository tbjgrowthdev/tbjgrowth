import { prisma } from "@/lib/prisma";

// The chatbot's single settings row (ChatbotSettings, id "global"), with the
// schema's own defaults when no admin has saved it yet — so a fresh deploy
// has the bot OFF until someone turns it on in /admin/chatbot/settings.

import { DEFAULT_CHATBOT_SETTINGS, type ResolvedChatbotSettings } from "./defaults";

export * from "./defaults";

export async function getChatbotSettings(): Promise<ResolvedChatbotSettings> {
  const row = await prisma.chatbotSettings.findUnique({ where: { id: "global" } });
  if (!row) return { ...DEFAULT_CHATBOT_SETTINGS, officeDays: [...DEFAULT_CHATBOT_SETTINGS.officeDays] };
  return {
    enabled: row.enabled,
    provider: row.provider ?? null,
    model: row.model ?? null,
    welcomeEn: row.welcomeEn ?? null,
    welcomeBn: row.welcomeBn ?? null,
    welcomeAr: row.welcomeAr ?? null,
    extraInstructions: row.extraInstructions ?? null,
    dailyMessageCap: row.dailyMessageCap,
    officeTimezone: row.officeTimezone,
    officeDays: row.officeDays,
    officeStart: row.officeStart,
    officeEnd: row.officeEnd,
    handbackMinutes: row.handbackMinutes,
  };
}
