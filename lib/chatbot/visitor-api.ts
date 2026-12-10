import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendContactNotification } from "@/lib/email";
import { scheduleAdminPush } from "@/lib/push/notify";
import { getLocaleByCode } from "@/lib/i18n";
import { getChatbotSettings, welcomeFor, chatLanguage } from "./settings";
import { isWithinOfficeHours } from "./availability";
import { loadVisitorConversation, newVisitorToken } from "./visitor-auth";
import { contactRequestsExhausted, visitorConversationsExhausted } from "./limits";

// The visitor-facing operations behind app/api/chat/*: polling for new
// messages, "talk to our team", and the in-chat lead form. Route handlers
// only validate the request shape and rate-limit; the rules live here.

const SEEN_WRITE_THROTTLE_MS = 20_000;
const MAX_TRANSCRIPT_CHARS = 8000;

export const HUMAN_REQUEST_SOURCE = "AI Chat – human request";
export const LEAD_SOURCE = "AI Chat";

export type VisitorMessage = { id: string; role: "USER" | "ASSISTANT" | "AGENT"; content: string; authorName: string | null; createdAt: string; feedback: "UP" | "DOWN" | null };

export type PollResult =
  | {
      status: "ok";
      enabled: boolean;
      welcome: string;
      withinOfficeHours: boolean;
      mode: "AI" | "HUMAN";
      needsHuman: boolean;
      agentName: string | null;
      messages: VisitorMessage[];
    }
  | { status: "not_found" };

const emailSchema = z.string().trim().toLowerCase().email().max(320);
const nameSchema = z.string().trim().max(200);

function languageOf(locale: string) {
  return chatLanguage(getLocaleByCode(locale)?.language);
}

type MessageRow = { role: string; content: string; authorName?: string | null; error?: string | null };

/** "Visitor: …" / "Assistant: …" / "TBJ team (Asif): …" lines, newest kept when over the cap. */
export function formatTranscript(messages: MessageRow[], maxChars = MAX_TRANSCRIPT_CHARS): string {
  const lines = messages
    .filter((m) => !m.error)
    .map((m) => `${m.role === "USER" ? "Visitor" : m.role === "AGENT" ? `TBJ team${m.authorName ? ` (${m.authorName})` : ""}` : "Assistant"}: ${m.content}`);
  let out = lines.join("\n");
  if (out.length > maxChars) out = "…" + out.slice(out.length - maxChars + 1);
  return out;
}

export async function pollConversation(input: { id: string | null; token: string | null; after: string | null; locale: string }, now: Date = new Date()): Promise<PollResult> {
  const settings = await getChatbotSettings();
  const base = {
    enabled: settings.enabled,
    welcome: welcomeFor(settings, languageOf(input.locale)),
    withinOfficeHours: isWithinOfficeHours(now, settings),
  };
  if (!input.id) return { status: "ok", ...base, mode: "AI", needsHuman: false, agentName: null, messages: [] };

  const conversation = await loadVisitorConversation(input.id, input.token);
  if (!conversation) return { status: "not_found" };

  let since: Date | null = null;
  if (input.after) {
    const anchor = await prisma.chatMessage.findFirst({ where: { id: input.after, conversationId: conversation.id }, select: { createdAt: true } });
    since = anchor?.createdAt ?? null;
  }
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id, ...(since ? { createdAt: { gt: since } } : {}) },
    orderBy: { createdAt: "asc" },
  });

  // One update per unseen team message: updateMany isn't available on the
  // Neon HTTP adapter (docs/known-limitations.md), and there are only ever a few.
  for (const m of rows) {
    if (m.role === "AGENT" && !m.seenByVisitorAt) {
      await prisma.chatMessage.update({ where: { id: m.id }, data: { seenByVisitorAt: now } });
    }
  }
  if (!conversation.lastVisitorSeenAt || now.getTime() - conversation.lastVisitorSeenAt.getTime() >= SEEN_WRITE_THROTTLE_MS) {
    await prisma.chatConversation.update({ where: { id: conversation.id }, data: { lastVisitorSeenAt: now } });
  }

  return {
    status: "ok",
    ...base,
    mode: conversation.mode,
    needsHuman: conversation.needsHuman,
    agentName: conversation.mode === "HUMAN" ? conversation.assignedAdminName : null,
    messages: rows.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      authorName: m.role === "AGENT" ? m.authorName : null,
      createdAt: m.createdAt.toISOString(),
      feedback: m.role === "ASSISTANT" ? (m.feedback ?? null) : null,
    })),
  };
}

export type HumanRequestInput = { conversationId: string | null; visitorToken: string | null; email: string; name: string | null; locale: string; pagePath: string; visitorKey?: string | null };
export type HumanRequestResult =
  | { status: "ok"; conversationId: string; visitorToken: string; withinOfficeHours: boolean }
  | { status: "invalid" | "disabled" | "limit" };

export async function requestHuman(input: HumanRequestInput, now: Date = new Date()): Promise<HumanRequestResult> {
  const email = emailSchema.safeParse(input.email);
  const name = nameSchema.safeParse(input.name ?? "");
  if (!email.success || !name.success) return { status: "invalid" };

  const settings = await getChatbotSettings();
  if (!settings.enabled) return { status: "disabled" };

  const visitorKey = input.visitorKey ?? null;
  let conversation = await loadVisitorConversation(input.conversationId, input.visitorToken);
  // A repeat request on a chat that already asked only updates the email, so
  // only a first request counts against the daily contact limits.
  if (!conversation?.humanRequestedAt && (await contactRequestsExhausted(visitorKey, email.data, [HUMAN_REQUEST_SOURCE, LEAD_SOURCE], now))) {
    return { status: "limit" };
  }
  if (!conversation) {
    if (await visitorConversationsExhausted(visitorKey, now)) return { status: "limit" };
    conversation = await prisma.chatConversation.create({
      data: { visitorToken: newVisitorToken(), visitorKey, locale: input.locale, pagePath: input.pagePath, mode: "AI", needsHuman: false, createdAt: now },
    });
  }
  const visitorName = name.data || null;
  const withinOfficeHours = isWithinOfficeHours(now, settings);
  const ok = { status: "ok" as const, conversationId: conversation.id, visitorToken: conversation.visitorToken, withinOfficeHours };

  // Asked before: just keep the newest contact details. One lead, one push per chat.
  if (conversation.humanRequestedAt) {
    await prisma.chatConversation.update({ where: { id: conversation.id }, data: { visitorEmail: email.data, visitorName: visitorName ?? conversation.visitorName, lastVisitorSeenAt: now } });
    return ok;
  }

  const messages = await prisma.chatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" } });
  const lead = await prisma.formSubmission.create({
    data: {
      name: visitorName || email.data,
      email: email.data,
      message: `Asked to talk to the team in the website chat${withinOfficeHours ? "" : " (outside office hours)"}.\n\n--- Chat transcript ---\n${formatTranscript(messages) || "(no messages yet)"}`,
      source: HUMAN_REQUEST_SOURCE,
    },
  });
  await prisma.chatConversation.update({
    where: { id: conversation.id },
    data: { needsHuman: true, humanRequestedAt: now, visitorEmail: email.data, visitorName, leadId: lead.id, lastVisitorSeenAt: now },
  });

  // The lead email goes out like a contact-form lead; the push is the chat
  // one (not NEW_LEAD too), so an admin's phone buzzes once per request.
  const site = await prisma.siteSetting.findFirst();
  await sendContactNotification(lead, site?.email).catch((error) => console.error("Chat lead email failed:", error));
  scheduleAdminPush("CHAT_NEEDS_HUMAN", { url: `/admin/chatbot/${conversation.id}` });
  return ok;
}

export type ChatLeadInput = { conversationId: string; visitorToken: string; name: string; email: string; phone: string | null; note: string | null; visitorKey?: string | null };
export type ChatLeadResult = { status: "ok" } | { status: "invalid" | "not_found" | "disabled" | "limit" };

const leadSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: emailSchema,
  phone: z.string().trim().max(50).nullable(),
  note: z.string().trim().max(2000).nullable(),
});

export async function submitChatLead(input: ChatLeadInput, now: Date = new Date()): Promise<ChatLeadResult> {
  const parsed = leadSchema.safeParse({ name: input.name, email: input.email, phone: input.phone ?? null, note: input.note ?? null });
  if (!parsed.success) return { status: "invalid" };
  const settings = await getChatbotSettings();
  if (!settings.enabled) return { status: "disabled" };

  const conversation = await loadVisitorConversation(input.conversationId, input.visitorToken);
  if (!conversation) return { status: "not_found" };

  const { name, email, phone, note } = parsed.data;
  if (await contactRequestsExhausted(input.visitorKey ?? null, email, [HUMAN_REQUEST_SOURCE, LEAD_SOURCE], now)) return { status: "limit" };
  const messages = await prisma.chatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" } });
  const lead = await prisma.formSubmission.create({
    data: {
      name,
      email,
      phone: phone || null,
      message: `${note || "Asked to be contacted from the website chat."}\n\n--- Chat transcript ---\n${formatTranscript(messages) || "(no messages)"}`,
      source: LEAD_SOURCE,
    },
  });
  await prisma.chatConversation.update({
    where: { id: conversation.id },
    data: { leadId: lead.id, visitorEmail: conversation.visitorEmail ?? email, visitorName: conversation.visitorName ?? name, lastVisitorSeenAt: now },
  });

  const site = await prisma.siteSetting.findFirst();
  await sendContactNotification(lead, site?.email).catch((error) => console.error("Chat lead email failed:", error));
  scheduleAdminPush("NEW_LEAD");
  return { status: "ok" };
}

export type FeedbackInput = { conversationId: string; visitorToken: string; messageId: string; value: "UP" | "DOWN" | null };

/**
 * A visitor's 👍/👎 on one of the AI's replies in their own chat. A 👎 puts
 * the reply on the admin's "Needs better answer" list (app/(admin)/actions/chatbot.ts).
 * Anything that isn't an AI reply of this conversation reads as not found.
 */
export async function setFeedback(input: FeedbackInput): Promise<{ status: "ok" | "not_found" }> {
  const conversation = await loadVisitorConversation(input.conversationId, input.visitorToken);
  if (!conversation) return { status: "not_found" };
  const message = await prisma.chatMessage.findFirst({ where: { id: input.messageId, conversationId: conversation.id, role: "ASSISTANT" }, select: { id: true } });
  if (!message) return { status: "not_found" };
  await prisma.chatMessage.update({ where: { id: message.id }, data: { feedback: input.value } });
  return { status: "ok" };
}
