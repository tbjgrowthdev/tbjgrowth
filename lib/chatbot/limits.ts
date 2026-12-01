import { prisma } from "@/lib/prisma";

// Per-visitor daily limits for the website chat, counted by visitorKey
// (lib/chatbot/visitor-key.ts — a daily-rotating hash, never an IP). They sit
// under the site-wide daily AI cap (ChatbotSettings.dailyMessageCap) so one
// visitor, or one script, can't use up the whole day's budget for everyone,
// or flood the lead inbox. A request without a key (no IP header) skips them;
// the Cloudflare rate limiters still apply.

const DAY_MS = 24 * 60 * 60 * 1000;

export const MAX_AI_REPLIES_PER_VISITOR_DAY = 60;
export const MAX_CONVERSATIONS_PER_VISITOR_DAY = 15;
export const MAX_CONTACT_REQUESTS_PER_VISITOR_DAY = 3;
export const MAX_CONTACT_REQUESTS_PER_EMAIL_DAY = 3;

const since = (now: Date) => ({ gte: new Date(now.getTime() - DAY_MS) });

export async function visitorAiRepliesExhausted(visitorKey: string | null, now: Date): Promise<boolean> {
  if (!visitorKey) return false;
  const used = await prisma.chatMessage.count({
    where: { role: "ASSISTANT", provider: { not: null }, createdAt: since(now), conversation: { visitorKey } },
  });
  return used >= MAX_AI_REPLIES_PER_VISITOR_DAY;
}

export async function visitorConversationsExhausted(visitorKey: string | null, now: Date): Promise<boolean> {
  if (!visitorKey) return false;
  const started = await prisma.chatConversation.count({ where: { visitorKey, createdAt: since(now) } });
  return started >= MAX_CONVERSATIONS_PER_VISITOR_DAY;
}

/** Leads from the chat (talk-to-team + lead form): per visitor and per email address, per day. */
export async function contactRequestsExhausted(visitorKey: string | null, email: string, sources: string[], now: Date): Promise<boolean> {
  const [byVisitor, byEmail] = await Promise.all([
    visitorKey ? prisma.chatConversation.count({ where: { visitorKey, leadId: { not: null }, updatedAt: since(now) } }) : Promise.resolve(0),
    prisma.formSubmission.count({ where: { email, source: { in: sources }, createdAt: since(now) } }),
  ]);
  return byVisitor >= MAX_CONTACT_REQUESTS_PER_VISITOR_DAY || byEmail >= MAX_CONTACT_REQUESTS_PER_EMAIL_DAY;
}
