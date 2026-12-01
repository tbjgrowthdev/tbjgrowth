import { prisma } from "@/lib/prisma";
import { callAiForJson, AiProviderError } from "@/lib/content-pipeline/ai";
import { getActiveProvider, buildTextProvider } from "@/lib/content-pipeline/providers";
import { resolveAiConfig } from "@/lib/content-pipeline/providers/config";
import { estimateCostUsd } from "@/lib/content-pipeline/pricing";
import { scheduleAdminPush } from "@/lib/push/notify";
import { getLocaleByCode } from "@/lib/i18n";
import { getChatbotSettings, chatLanguage } from "./settings";
import { chatStrings } from "./strings";
import { gatherChatGrounding } from "./context";
import { buildChatSystemPrompt, buildTranscriptPrompt, normalizeModelReply, type ChatTurn } from "./prompt";
import { isWithinOfficeHours, shouldAutoHandBack } from "./availability";
import { loadVisitorConversation, newVisitorToken } from "./visitor-auth";
import { visitorAiRepliesExhausted, visitorConversationsExhausted } from "./limits";
import { findKnowledge, markKnowledgeUsed } from "./knowledge";

// One visitor message, start to finish. In AI mode it gets a grounded AI
// reply; in HUMAN mode (an admin took the chat over) it is only stored and the
// assigned admin is pushed. A HUMAN chat idle past handbackMinutes goes back
// to the AI here, lazily, on the visitor's next message — no cron needed.
// Provider failures never throw: the visitor gets a localized fallback and
// the failure is stored on the message for the admin to see.

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_VISITOR_MESSAGES = 30;
export const AI_MAX_TOKENS = 700;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ChatTurnResult =
  | { status: "ok"; conversationId: string; visitorToken: string; reply: string | null; showLeadForm: boolean; suggestBooking: boolean; requestHuman: boolean; mode: "AI" | "HUMAN" }
  | { status: "disabled" | "limit" | "too_long" | "error"; conversationId: string | null; visitorToken: string | null; reply: string };

/** visitorKey: the daily-rotating hash the per-visitor limits count by (lib/chatbot/visitor-key.ts); null skips them. */
export type ChatTurnInput = { conversationId: string | null; visitorToken: string | null; message: string; locale: string; pagePath: string; visitorKey?: string | null };

const later = (d: Date, ms: number) => new Date(d.getTime() + ms);

/**
 * The model for the chatbot's own provider choice. Left blank, it follows
 * Settings → AI Provider's model when that is the same provider — a
 * provider's built-in default can be retired upstream (Gemini retired
 * gemini-2.5-flash for new keys), while the admin's chosen model is known to work.
 */
async function chatbotModel(provider: string, model: string | null): Promise<string | null> {
  if (model) return model;
  const { text } = await resolveAiConfig();
  return text.provider === provider ? text.model : null;
}

export async function handleChatTurn(input: ChatTurnInput, now: Date = new Date()): Promise<ChatTurnResult> {
  const settings = await getChatbotSettings();
  const strings = chatStrings(chatLanguage(getLocaleByCode(input.locale)?.language));
  const message = input.message.trim();

  if (!settings.enabled) return { status: "disabled", conversationId: null, visitorToken: null, reply: strings.disabledReply };
  if (message.length > MAX_MESSAGE_CHARS) {
    return { status: "too_long", conversationId: input.conversationId, visitorToken: input.visitorToken, reply: strings.tooLongReply };
  }

  const visitorKey = input.visitorKey ?? null;
  let conversation = await loadVisitorConversation(input.conversationId, input.visitorToken);
  if (!conversation) {
    if (await visitorConversationsExhausted(visitorKey, now)) {
      return { status: "limit", conversationId: null, visitorToken: null, reply: strings.limitReply };
    }
    conversation = await prisma.chatConversation.create({
      data: { visitorToken: newVisitorToken(), visitorKey, locale: input.locale, pagePath: input.pagePath, mode: "AI", needsHuman: false, createdAt: now },
    });
  }
  const ids = { conversationId: conversation.id, visitorToken: conversation.visitorToken };

  const visitorCount = await prisma.chatMessage.count({ where: { conversationId: conversation.id, role: "USER" } });
  if (visitorCount >= MAX_VISITOR_MESSAGES) return { status: "limit", ...ids, reply: strings.limitReply };

  await prisma.chatMessage.create({ data: { conversationId: conversation.id, role: "USER", content: message, createdAt: now } });
  const visitorUpdate = { lastVisitorMsgAt: now, lastVisitorSeenAt: now };

  if (conversation.mode === "HUMAN" && shouldAutoHandBack(conversation, now, settings.handbackMinutes)) {
    conversation = await prisma.chatConversation.update({
      where: { id: conversation.id },
      data: { ...visitorUpdate, mode: "AI", assignedAdminId: null, assignedAdminName: null, humanSince: null },
    });
    await prisma.chatMessage.create({ data: { conversationId: conversation.id, role: "ASSISTANT", content: strings.handbackNote, createdAt: later(now, 1) } });
  } else {
    conversation = await prisma.chatConversation.update({ where: { id: conversation.id }, data: visitorUpdate });
  }

  if (conversation.mode === "HUMAN") {
    if (conversation.assignedAdminId) {
      scheduleAdminPush("CHAT_NEW_MESSAGE", { userId: conversation.assignedAdminId, url: `/admin/chatbot/${conversation.id}` });
    }
    return { status: "ok", ...ids, reply: null, showLeadForm: false, suggestBooking: false, requestHuman: false, mode: "HUMAN" };
  }

  const aiRepliesToday = await prisma.chatMessage.count({
    where: { role: "ASSISTANT", provider: { not: null }, createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
  });
  if (aiRepliesToday >= settings.dailyMessageCap) return { status: "limit", ...ids, reply: strings.limitReply };
  if (await visitorAiRepliesExhausted(visitorKey, now)) return { status: "limit", ...ids, reply: strings.limitReply };

  const all = await prisma.chatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" } });
  const earlier = all.slice(0, -1).filter((m) => !m.error && m.content !== strings.handbackNote);
  const history: ChatTurn[] = earlier.map((m) => ({ role: m.role, content: m.content, authorName: m.authorName }));
  const recentVisitorText = [...earlier.filter((m) => m.role === "USER").slice(-1).map((m) => m.content), message].join(" ");

  let providerName: string | null = null;
  let providerModel: string | null = null;
  try {
    const provider = settings.provider ? await buildTextProvider(settings.provider, await chatbotModel(settings.provider, settings.model)) : await getActiveProvider();
    providerName = provider.name;
    providerModel = provider.model;

    const knowledge = await findKnowledge(recentVisitorText).catch(() => []);
    const grounding = await gatherChatGrounding(recentVisitorText, input.locale, settings.extraInstructions, knowledge);
    const system = buildChatSystemPrompt(grounding, {
      localeCode: input.locale,
      pagePath: input.pagePath,
      humanPending: conversation.needsHuman,
      withinOfficeHours: isWithinOfficeHours(now, settings),
    });
    const { data, usage } = await callAiForJson<unknown>(system, buildTranscriptPrompt(history, message), AI_MAX_TOKENS, provider);
    const costUsd = usage.usageUnknown ? null : estimateCostUsd(provider.name, provider.model, usage.inputTokens, usage.outputTokens);
    const reply = normalizeModelReply(data);
    const tokens = { provider: provider.name, model: provider.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd };

    if (!reply) {
      await prisma.chatMessage.create({
        data: { conversationId: conversation.id, role: "ASSISTANT", content: strings.errorReply, error: "The model returned no usable reply", createdAt: later(now, 2), ...tokens },
      });
      return { status: "error", ...ids, reply: strings.errorReply };
    }

    await prisma.chatMessage.create({ data: { conversationId: conversation.id, role: "ASSISTANT", content: reply.reply, unsure: reply.unsure, createdAt: later(now, 2), ...tokens } });
    if (knowledge.length) await markKnowledgeUsed(knowledge.map((k) => k.id), now).catch(() => {});
    return { status: "ok", ...ids, reply: reply.reply, showLeadForm: reply.showLeadForm, suggestBooking: reply.suggestBooking, requestHuman: reply.requestHuman, mode: "AI" };
  } catch (error) {
    const usage = error instanceof AiProviderError ? error.usage : undefined;
    await prisma.chatMessage.create({
      data: {
        conversationId: conversation.id,
        role: "ASSISTANT",
        content: strings.errorReply,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
        provider: usage ? providerName : null,
        model: usage ? providerModel : null,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        createdAt: later(now, 2),
      },
    });
    return { status: "error", ...ids, reply: strings.errorReply };
  }
}
