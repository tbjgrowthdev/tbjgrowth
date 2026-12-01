"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requirePermission, AuthError } from "@/lib/auth-guard";
import { logAudit } from "@/lib/audit-log";
import { getChatbotSettings, type ResolvedChatbotSettings } from "@/lib/chatbot/settings";
import { isVisitorOnline } from "@/lib/chatbot/availability";
import { isTextProvider, isValidModelName } from "@/lib/content-pipeline/providers/catalog";

// The admin side of the website chat (/admin/chatbot). Settings need
// SETTINGS_MANAGEMENT; everything that shows or touches a conversation needs
// USER_MANAGEMENT (Admin / Super Admin), since chats hold visitor emails and
// messages — the same gate as /admin/leads.

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 25;
const MAX_REPLY_CHARS = 2000;

type ActionResult = { success: boolean; error?: string };

function failure(error: unknown, fallback: string): ActionResult {
  if (error instanceof AuthError) return { success: false, error: error.message };
  console.error(fallback, error);
  return { success: false, error: fallback };
}

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const settingsSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.string().trim().nullish().transform((v) => v || null),
    model: z.string().trim().nullish().transform((v) => v || null),
    welcomeEn: optionalText(500),
    welcomeBn: optionalText(500),
    welcomeAr: optionalText(500),
    extraInstructions: optionalText(4000),
    dailyMessageCap: z.number().int().min(0).max(10000),
    officeTimezone: z.string().trim().min(1).max(64).refine(validTimezone, "Unknown timezone"),
    officeDays: z.array(z.number().int().min(0).max(6)).max(7).refine((d) => new Set(d).size === d.length, "Duplicate days"),
    officeStart: hhmm,
    officeEnd: hhmm,
    handbackMinutes: z.number().int().min(5).max(240),
  })
  .refine((s) => s.officeStart < s.officeEnd, { message: "Office hours must end after they start", path: ["officeEnd"] })
  .refine((s) => s.provider === null || isTextProvider(s.provider), { message: "Unknown AI provider", path: ["provider"] })
  .refine((s) => s.model === null || (s.provider !== null && isValidModelName(s.provider, s.model)), { message: "Invalid model name for this provider", path: ["model"] });

export async function getChatbotSettingsForAdmin(): Promise<ResolvedChatbotSettings> {
  await requirePermission("SETTINGS_MANAGEMENT");
  return getChatbotSettings();
}

export async function saveChatbotSettings(data: unknown): Promise<ActionResult> {
  try {
    const session = await requirePermission("SETTINGS_MANAGEMENT");
    const parsed = settingsSchema.safeParse(data);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid settings" };
    const values = { ...parsed.data, officeDays: [...parsed.data.officeDays].sort(), updatedById: session.user.id };

    const before = await prisma.chatbotSettings.findUnique({ where: { id: "global" } });
    if (before) await prisma.chatbotSettings.update({ where: { id: "global" }, data: values });
    else await prisma.chatbotSettings.create({ data: { id: "global", ...values } });

    await logAudit({ action: "Updated chatbot settings", category: "Settings", entityType: "ChatbotSettings", entityId: "global", entityLabel: "AI Chatbot", before: before ?? undefined, after: values });
    revalidatePath("/admin/chatbot");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to save chatbot settings");
  }
}

export type InboxFilter = "needs_human" | "live" | "all";
export type InboxRow = {
  id: string;
  locale: string;
  pagePath: string;
  mode: "AI" | "HUMAN";
  needsHuman: boolean;
  assignedAdminName: string | null;
  visitorEmail: string | null;
  visitorName: string | null;
  hasLead: boolean;
  lastMessagePreview: string;
  lastMessageAt: Date | null;
  visitorOnline: boolean;
  createdAt: Date;
};

function filterWhere(filter: InboxFilter) {
  if (filter === "needs_human") return { needsHuman: true, mode: "AI" as const };
  if (filter === "live") return { mode: "HUMAN" as const };
  return {};
}

export async function listChatConversations(input: { filter: InboxFilter; page: number }): Promise<{ rows: InboxRow[]; total: number; pageSize: number }> {
  await requirePermission("USER_MANAGEMENT");
  const where = filterWhere(input.filter);
  const page = Math.max(1, Math.floor(input.page) || 1);
  const now = new Date();
  const [conversations, total] = await Promise.all([
    prisma.chatConversation.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        locale: true,
        pagePath: true,
        mode: true,
        needsHuman: true,
        assignedAdminName: true,
        visitorEmail: true,
        visitorName: true,
        leadId: true,
        lastVisitorSeenAt: true,
        createdAt: true,
        messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, createdAt: true } },
      },
    }),
    prisma.chatConversation.count({ where }),
  ]);

  return {
    total,
    pageSize: PAGE_SIZE,
    rows: conversations.map((c) => ({
      id: c.id,
      locale: c.locale,
      pagePath: c.pagePath,
      mode: c.mode,
      needsHuman: c.needsHuman,
      assignedAdminName: c.assignedAdminName,
      visitorEmail: c.visitorEmail,
      visitorName: c.visitorName,
      hasLead: !!c.leadId,
      lastMessagePreview: (c.messages[0]?.content ?? "").slice(0, 80),
      lastMessageAt: c.messages[0]?.createdAt ?? null,
      visitorOnline: isVisitorOnline(c.lastVisitorSeenAt, now),
      createdAt: c.createdAt,
    })),
  };
}

/** For the sidebar label. Never throws: the layout renders for every admin page. */
export async function countNeedsHuman(): Promise<number> {
  try {
    await requirePermission("USER_MANAGEMENT");
    return await prisma.chatConversation.count({ where: filterWhere("needs_human") });
  } catch {
    return 0;
  }
}

export async function getChatStats(): Promise<{ today: number; last30Days: number; humanRequests30Days: number; leads30Days: number; cost30DaysUsd: number | null }> {
  await requirePermission("USER_MANAGEMENT");
  const now = Date.now();
  const dayAgo = new Date(now - DAY_MS);
  const monthAgo = new Date(now - 30 * DAY_MS);
  const aiReplies = { role: "ASSISTANT" as const, provider: { not: null }, createdAt: { gte: monthAgo } };
  const [today, last30Days, humanRequests30Days, leads30Days, cost, unknownCost] = await Promise.all([
    prisma.chatMessage.count({ where: { role: "USER", createdAt: { gte: dayAgo } } }),
    prisma.chatMessage.count({ where: { role: "USER", createdAt: { gte: monthAgo } } }),
    prisma.chatConversation.count({ where: { humanRequestedAt: { gte: monthAgo } } }),
    prisma.chatConversation.count({ where: { leadId: { not: null }, createdAt: { gte: monthAgo } } }),
    prisma.chatMessage.aggregate({ where: aiReplies, _sum: { costUsd: true } }),
    prisma.chatMessage.count({ where: { ...aiReplies, costUsd: null } }),
  ]);
  // Same rule as the AI pipeline's cost page: one reply with an unknown
  // price makes the total unknown, never a silently low number.
  return { today, last30Days, humanRequests30Days, leads30Days, cost30DaysUsd: unknownCost > 0 ? null : (cost._sum.costUsd ?? 0) };
}

export type AdminChatMessage = {
  id: string;
  role: "USER" | "ASSISTANT" | "AGENT";
  content: string;
  authorName: string | null;
  provider: string | null;
  model: string | null;
  costUsd: number | null;
  error: string | null;
  seenByVisitorAt: Date | null;
  emailedAt: Date | null;
  unsure: boolean;
  feedback: "UP" | "DOWN" | null;
  flaggedAt: Date | null;
  gapResolvedAt: Date | null;
  createdAt: Date;
};

export async function getChatConversation(id: string, afterId?: string) {
  await requirePermission("USER_MANAGEMENT");
  const conversation = await prisma.chatConversation.findUnique({ where: { id } });
  if (!conversation) return null;
  let since: Date | null = null;
  if (afterId) {
    const anchor = await prisma.chatMessage.findFirst({ where: { id: afterId, conversationId: id }, select: { createdAt: true } });
    since = anchor?.createdAt ?? null;
  }
  const messages: AdminChatMessage[] = await prisma.chatMessage.findMany({
    where: { conversationId: id, ...(since ? { createdAt: { gt: since } } : {}) },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, content: true, authorName: true, provider: true, model: true, costUsd: true, error: true, seenByVisitorAt: true, emailedAt: true, unsure: true, feedback: true, flaggedAt: true, gapResolvedAt: true, createdAt: true },
  });
  const { visitorToken: _secret, ...safe } = conversation; // the visitor's credential never leaves the server
  void _secret;
  return { conversation: { ...safe, visitorOnline: isVisitorOnline(conversation.lastVisitorSeenAt, new Date()) }, messages };
}

function heldByOther(c: { mode: string; assignedAdminId: string | null; assignedAdminName: string | null }, myId: string): string | null {
  return c.mode === "HUMAN" && c.assignedAdminId && c.assignedAdminId !== myId ? c.assignedAdminName || "another admin" : null;
}

export async function takeOverConversation(id: string, force = false): Promise<ActionResult> {
  try {
    const session = await requirePermission("USER_MANAGEMENT");
    const c = await prisma.chatConversation.findUnique({ where: { id } });
    if (!c) return { success: false, error: "Conversation not found" };
    const holder = heldByOther(c, session.user.id);
    if (holder && !force) return { success: false, error: `${holder} is handling this chat` };

    const now = new Date();
    await prisma.chatConversation.update({
      where: { id },
      data: { mode: "HUMAN", needsHuman: false, assignedAdminId: session.user.id, assignedAdminName: session.user.name || "TBJ team", humanSince: now },
    });
    await logAudit({ action: holder ? `Took over chat from ${holder}` : "Took over chat", category: "Users", entityType: "ChatConversation", entityId: id, entityLabel: c.visitorEmail || id });
    revalidatePath("/admin/chatbot");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to take over the chat");
  }
}

export async function replyToConversation(data: { id: string; content: string }): Promise<ActionResult> {
  try {
    const session = await requirePermission("USER_MANAGEMENT");
    const content = typeof data?.content === "string" ? data.content.trim() : "";
    if (!content) return { success: false, error: "Write a reply first" };
    if (content.length > MAX_REPLY_CHARS) return { success: false, error: `Replies are limited to ${MAX_REPLY_CHARS} characters` };

    const c = await prisma.chatConversation.findUnique({ where: { id: String(data.id) } });
    if (!c) return { success: false, error: "Conversation not found" };
    const holder = heldByOther(c, session.user.id);
    if (holder) return { success: false, error: `${holder} is handling this chat — take it over first` };

    const now = new Date();
    const name = session.user.name || "TBJ team";
    // Replying is taking over: the AI must not answer over a team member.
    await prisma.chatConversation.update({
      where: { id: c.id },
      data: {
        mode: "HUMAN",
        needsHuman: false,
        assignedAdminId: session.user.id,
        assignedAdminName: name,
        humanSince: c.mode === "HUMAN" && c.humanSince ? c.humanSince : now,
        lastAgentMsgAt: now,
      },
    });
    await prisma.chatMessage.create({ data: { conversationId: c.id, role: "AGENT", content, authorName: name, authorId: session.user.id, createdAt: now } });
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to send the reply");
  }
}

export async function handBackToAi(id: string): Promise<ActionResult> {
  try {
    await requirePermission("USER_MANAGEMENT");
    const c = await prisma.chatConversation.findUnique({ where: { id } });
    if (!c) return { success: false, error: "Conversation not found" };
    await prisma.chatConversation.update({ where: { id }, data: { mode: "AI", needsHuman: false, assignedAdminId: null, assignedAdminName: null, humanSince: null } });
    await logAudit({ action: "Handed chat back to AI", category: "Users", entityType: "ChatConversation", entityId: id, entityLabel: c.visitorEmail || id });
    revalidatePath("/admin/chatbot");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to hand the chat back");
  }
}

// ------------------------------------------------------------------
// Answer learning: AI replies that need a better answer, and the admin-taught
// answers (ChatKnowledge) the chat AI uses from then on (lib/chatbot/knowledge.ts).
// Nothing here is ever written from visitor or model text without an admin
// saving it.
// ------------------------------------------------------------------

const GAP_WINDOW_MS = 90 * DAY_MS;
const GAPS_PAGE_SIZE = 20;
const MAX_QUESTION_CHARS = 500;
const MAX_ANSWER_CHARS = 2000;

export type AnswerGapReason = "unsure" | "down" | "flagged";
export type AnswerGapRow = { messageId: string; conversationId: string; question: string; reply: string; reasons: AnswerGapReason[]; createdAt: Date };

function openGapsWhere(now: Date) {
  return {
    role: "ASSISTANT" as const,
    provider: { not: null },
    gapResolvedAt: null,
    createdAt: { gte: new Date(now.getTime() - GAP_WINDOW_MS) },
    OR: [{ unsure: true }, { feedback: "DOWN" as const }, { flaggedAt: { not: null } }],
  };
}

export async function listAnswerGaps(page: number): Promise<{ rows: AnswerGapRow[]; total: number; pageSize: number }> {
  await requirePermission("USER_MANAGEMENT");
  const where = openGapsWhere(new Date());
  const p = Math.max(1, Math.floor(page) || 1);
  const [messages, total] = await Promise.all([
    prisma.chatMessage.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (p - 1) * GAPS_PAGE_SIZE,
      take: GAPS_PAGE_SIZE,
      select: { id: true, conversationId: true, content: true, unsure: true, feedback: true, flaggedAt: true, createdAt: true },
    }),
    prisma.chatMessage.count({ where }),
  ]);

  const rows: AnswerGapRow[] = [];
  for (const m of messages) {
    // The visitor question this reply answered: the latest visitor message before it.
    const asked = await prisma.chatMessage.findFirst({
      where: { conversationId: m.conversationId, role: "USER", createdAt: { lt: m.createdAt } },
      orderBy: { createdAt: "desc" },
      select: { content: true },
    });
    const reasons: AnswerGapReason[] = [];
    if (m.unsure) reasons.push("unsure");
    if (m.feedback === "DOWN") reasons.push("down");
    if (m.flaggedAt) reasons.push("flagged");
    rows.push({ messageId: m.id, conversationId: m.conversationId, question: asked?.content ?? "", reply: m.content, reasons, createdAt: m.createdAt });
  }
  return { rows, total, pageSize: GAPS_PAGE_SIZE };
}

/** For the sidebar label and the inbox tab. Never throws. */
export async function countOpenAnswerGaps(): Promise<number> {
  try {
    await requirePermission("USER_MANAGEMENT");
    return await prisma.chatMessage.count({ where: openGapsWhere(new Date()) });
  } catch {
    return 0;
  }
}

async function aiReply(messageId: string) {
  const m = await prisma.chatMessage.findUnique({ where: { id: String(messageId) }, select: { id: true, role: true, provider: true, content: true } });
  return m && m.role === "ASSISTANT" && m.provider ? m : null;
}

export async function flagReply(messageId: string): Promise<ActionResult> {
  try {
    await requirePermission("USER_MANAGEMENT");
    const m = await aiReply(messageId);
    if (!m) return { success: false, error: "Only AI replies can be flagged" };
    await prisma.chatMessage.update({ where: { id: m.id }, data: { flaggedAt: new Date(), gapResolvedAt: null } });
    await logAudit({ action: "Flagged chat reply as weak", category: "Content", entityType: "ChatMessage", entityId: m.id, entityLabel: m.content.slice(0, 80) });
    revalidatePath("/admin/chatbot");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to flag the reply");
  }
}

export async function dismissAnswerGap(messageId: string): Promise<ActionResult> {
  try {
    await requirePermission("USER_MANAGEMENT");
    const m = await aiReply(messageId);
    if (!m) return { success: false, error: "Reply not found" };
    await prisma.chatMessage.update({ where: { id: m.id }, data: { gapResolvedAt: new Date() } });
    await logAudit({ action: "Dismissed weak chat answer", category: "Content", entityType: "ChatMessage", entityId: m.id, entityLabel: m.content.slice(0, 80) });
    revalidatePath("/admin/chatbot");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to dismiss");
  }
}

const knowledgeSchema = z.object({
  question: z.string().trim().min(1, "Write the question").max(MAX_QUESTION_CHARS, `Questions are limited to ${MAX_QUESTION_CHARS} characters`),
  answer: z.string().trim().min(1, "Write the answer").max(MAX_ANSWER_CHARS, `Answers are limited to ${MAX_ANSWER_CHARS} characters`),
});

export async function teachAnswer(data: { question: string; answer: string; sourceMessageId?: string | null; alsoFaq: boolean }): Promise<ActionResult & { knowledgeId?: string }> {
  try {
    const session = await requirePermission("USER_MANAGEMENT");
    const parsed = knowledgeSchema.safeParse(data);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid answer" };
    const { question, answer } = parsed.data;

    let faqId: string | null = null;
    if (data.alsoFaq) {
      const faq = await prisma.faq.create({ data: { question, answer } });
      faqId = faq.id;
      revalidatePath("/");
      revalidatePath("/admin/faqs");
    }

    const source = data.sourceMessageId ? await prisma.chatMessage.findUnique({ where: { id: String(data.sourceMessageId) }, select: { id: true } }) : null;
    const knowledge = await prisma.chatKnowledge.create({
      data: { question, answer, isActive: true, usedCount: 0, sourceMessageId: source?.id ?? null, faqId, createdById: session.user.id, createdByName: session.user.name || null },
    });
    if (source) await prisma.chatMessage.update({ where: { id: source.id }, data: { gapResolvedAt: new Date(), knowledgeId: knowledge.id } });

    await logAudit({
      action: data.alsoFaq ? "Taught chatbot answer (also site FAQ)" : "Taught chatbot answer",
      category: "Content",
      entityType: "ChatKnowledge",
      entityId: knowledge.id,
      entityLabel: question.slice(0, 80),
      after: { question, answer },
    });
    revalidatePath("/admin/chatbot");
    return { success: true, knowledgeId: knowledge.id };
  } catch (error) {
    return failure(error, "Failed to save the answer");
  }
}

export type KnowledgeRow = { id: string; question: string; answer: string; isActive: boolean; usedCount: number; lastUsedAt: Date | null; faqId: string | null; createdByName: string | null; updatedAt: Date };

export async function listKnowledge(input: { search: string; page: number }): Promise<{ rows: KnowledgeRow[]; total: number; pageSize: number }> {
  await requirePermission("USER_MANAGEMENT");
  const q = input.search.trim().slice(0, 100);
  const where = q ? { OR: [{ question: { contains: q, mode: "insensitive" as const } }, { answer: { contains: q, mode: "insensitive" as const } }] } : {};
  const p = Math.max(1, Math.floor(input.page) || 1);
  const [rows, total] = await Promise.all([
    prisma.chatKnowledge.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (p - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: { id: true, question: true, answer: true, isActive: true, usedCount: true, lastUsedAt: true, faqId: true, createdByName: true, updatedAt: true },
    }),
    prisma.chatKnowledge.count({ where }),
  ]);
  return { rows, total, pageSize: PAGE_SIZE };
}

export async function updateKnowledge(id: string, data: { question: string; answer: string; isActive: boolean }): Promise<ActionResult> {
  try {
    await requirePermission("USER_MANAGEMENT");
    const parsed = knowledgeSchema.safeParse(data);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid answer" };
    const before = await prisma.chatKnowledge.findUnique({ where: { id: String(id) } });
    if (!before) return { success: false, error: "Answer not found" };
    const after = { ...parsed.data, isActive: data.isActive === true };
    await prisma.chatKnowledge.update({ where: { id: before.id }, data: after });
    await logAudit({
      action: "Updated chatbot answer",
      category: "Content",
      entityType: "ChatKnowledge",
      entityId: before.id,
      entityLabel: after.question.slice(0, 80),
      before: { question: before.question, answer: before.answer, isActive: before.isActive },
      after,
    });
    revalidatePath("/admin/chatbot/knowledge");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to update the answer");
  }
}

export async function deleteKnowledge(id: string): Promise<ActionResult> {
  try {
    await requirePermission("USER_MANAGEMENT");
    const before = await prisma.chatKnowledge.findUnique({ where: { id: String(id) } });
    if (!before) return { success: false, error: "Answer not found" };
    await prisma.chatKnowledge.delete({ where: { id: before.id } });
    await logAudit({
      action: "Deleted chatbot answer",
      category: "Content",
      entityType: "ChatKnowledge",
      entityId: before.id,
      entityLabel: before.question.slice(0, 80),
      before: { question: before.question, answer: before.answer },
    });
    revalidatePath("/admin/chatbot/knowledge");
    return { success: true };
  } catch (error) {
    return failure(error, "Failed to delete the answer");
  }
}
