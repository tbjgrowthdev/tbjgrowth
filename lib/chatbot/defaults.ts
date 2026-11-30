// Chatbot defaults and pure helpers, with no database import, so client
// components (the admin settings form) can use them without pulling Prisma
// into the browser bundle. lib/chatbot/settings.ts re-exports all of it.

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

/** "en" | "bn" | "ar" from a locale's language; anything else reads English. */
export function chatLanguage(language: string | null | undefined): ChatLanguage {
  return language === "bn" || language === "ar" ? language : "en";
}

export function welcomeFor(s: ResolvedChatbotSettings, language: string): string {
  const lang = chatLanguage(language);
  const custom = lang === "bn" ? s.welcomeBn : lang === "ar" ? s.welcomeAr : s.welcomeEn;
  return custom?.trim() || DEFAULT_WELCOME[lang];
}
