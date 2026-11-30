import { prisma } from "@/lib/prisma";

// The chatbot's single settings row (ChatbotSettings, id "global"), with the
// schema's own defaults when no admin has saved it yet — so a fresh deploy
// has the bot OFF until someone turns it on in /admin/chatbot/settings.

export type ChatLanguage = "en" | "bn" | "ar";

export type ResolvedChatbotSettings = {
  enabled: boolean;
  provider: string | null;
  model: string | null;
  welcomeEn: string | null;
  welcomeBn: string | null;
  welcomeAr: string | null;
  extraInstructions: string | null;
  dailyMessageCap: number;
  officeTimezone: string;
  officeDays: number[];
  officeStart: string;
  officeEnd: string;
  handbackMinutes: number;
};

export const DEFAULT_CHATBOT_SETTINGS: ResolvedChatbotSettings = {
  enabled: false,
  provider: null,
  model: null,
  welcomeEn: null,
  welcomeBn: null,
  welcomeAr: null,
  extraInstructions: null,
  dailyMessageCap: 500,
  officeTimezone: "Asia/Dhaka",
  officeDays: [0, 1, 2, 3, 4],
  officeStart: "10:00",
  officeEnd: "18:00",
  handbackMinutes: 30,
};

export const DEFAULT_WELCOME: Record<ChatLanguage, string> = {
  en: "Hi! I'm TBJ's assistant. Ask me about our services, pricing or results — or tap \"Talk to our team\" any time.",
  bn: "হ্যালো! আমি TBJ-এর সহকারী। আমাদের সার্ভিস, প্রাইসিং বা কাজের ফলাফল নিয়ে যা খুশি জিজ্ঞেস করুন — অথবা যেকোনো সময় \"টিমের সাথে কথা বলুন\" চাপুন।",
  ar: "مرحبًا! أنا مساعد TBJ. اسألني عن خدماتنا أو أسعارنا أو نتائجنا — أو اضغط \"تحدث مع فريقنا\" في أي وقت.",
};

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

/** "en" | "bn" | "ar" from a locale's language; anything else reads English. */
export function chatLanguage(language: string | null | undefined): ChatLanguage {
  return language === "bn" || language === "ar" ? language : "en";
}

export function welcomeFor(s: ResolvedChatbotSettings, language: string): string {
  const lang = chatLanguage(language);
  const custom = lang === "bn" ? s.welcomeBn : lang === "ar" ? s.welcomeAr : s.welcomeEn;
  return custom?.trim() || DEFAULT_WELCOME[lang];
}
