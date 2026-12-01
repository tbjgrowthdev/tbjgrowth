// Run with: npm test
//
// app/(admin)/actions/chatbot.ts: chatbot settings, the chat inbox, and the
// live take over / reply / hand back flow — against a fake database.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma, CHAT_SCHEMA, type Row } from "./helpers/fake-prisma";
import { hasPermission, type Permission } from "@/lib/permissions";

let db = createFakePrisma(CHAT_SCHEMA);
const t = () => db._tables as Record<string, Row[]>;
const proxy = new Proxy({}, { get: (_t, key) => (db as Row)[key as string] });
let role = "ADMIN";
let me = { id: "admin-1", name: "Asif" };
let audits: Row[] = [];

class AuthError extends Error {}
mock.module("@/lib/prisma", { namedExports: { prisma: proxy }, defaultExport: proxy });
mock.module("@/lib/auth-guard", {
  namedExports: {
    AuthError,
    requireSession: async () => ({ user: { ...me, role, sessionId: "s1" } }),
    requirePermission: async (p: Permission) => {
      if (!hasPermission(role as never, p)) throw new AuthError(`Missing required permission: ${p}`);
      return { user: { ...me, role, sessionId: "s1" } };
    },
  },
});
mock.module("@/lib/audit-log", { namedExports: { logAudit: async (entry: Row) => void audits.push(entry) } });
mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });

const actions = await import("@/app/(admin)/actions/chatbot");

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000);
function conv(id: string, extra: Row = {}) {
  t().chatConversation.push({ id, visitorToken: `tok-${id}`, locale: "en-GB", pagePath: "/", mode: "AI", needsHuman: false, humanRequestedAt: null, humanSince: null, assignedAdminId: null, assignedAdminName: null, visitorEmail: null, visitorName: null, leadId: null, lastVisitorSeenAt: null, lastVisitorMsgAt: null, lastAgentMsgAt: null, createdAt: ago(60), updatedAt: ago(60), ...extra });
}
function msg(conversationId: string, role: string, content: string, minutesAgo: number, extra: Row = {}) {
  t().chatMessage.push({ id: `m${t().chatMessage.length + 1}`, conversationId, role, content, authorName: null, provider: null, costUsd: null, error: null, seenByVisitorAt: null, emailedAt: null, createdAt: ago(minutesAgo), ...extra });
}
const validSettings = { enabled: true, provider: null, model: null, welcomeEn: "Hi", welcomeBn: "", welcomeAr: "", extraInstructions: "", dailyMessageCap: 300, officeTimezone: "Asia/Dhaka", officeDays: [0, 1, 2, 3, 4], officeStart: "10:00", officeEnd: "18:00", handbackMinutes: 30 };

beforeEach(() => {
  db = createFakePrisma(CHAT_SCHEMA);
  role = "ADMIN";
  me = { id: "admin-1", name: "Asif" };
  audits = [];
});

test("save rejects an unknown timezone and start >= end", async () => {
  role = "SUPER_ADMIN";
  assert.equal((await actions.saveChatbotSettings({ ...validSettings, officeTimezone: "Mars/Base" })).success, false);
  assert.equal((await actions.saveChatbotSettings({ ...validSettings, officeStart: "18:00", officeEnd: "10:00" })).success, false);
  assert.equal((await actions.saveChatbotSettings({ ...validSettings, provider: "nope" })).success, false);
  assert.equal(t().chatbotSettings.length, 0);
});

test("save requires SETTINGS_MANAGEMENT", async () => {
  role = "EDITOR";
  const r = await actions.saveChatbotSettings(validSettings);
  assert.equal(r.success, false);
  assert.equal(t().chatbotSettings.length, 0);
});

test("save upserts the global row and writes an audit entry", async () => {
  role = "ADMIN";
  assert.equal((await actions.saveChatbotSettings(validSettings)).success, true);
  assert.equal((await actions.saveChatbotSettings({ ...validSettings, dailyMessageCap: 100, welcomeBn: "" })).success, true);
  assert.equal(t().chatbotSettings.length, 1);
  const row = t().chatbotSettings[0];
  assert.equal(row.id, "global");
  assert.equal(row.dailyMessageCap, 100);
  assert.equal(row.welcomeBn, null);
  assert.equal(row.updatedById, "admin-1");
  assert.equal(audits.length, 2);
});

test("the inbox needs USER_MANAGEMENT", async () => {
  role = "EDITOR";
  await assert.rejects(actions.listChatConversations({ filter: "all", page: 1 }));
});

test("needs_human lists waiting chats only; live lists taken-over chats", async () => {
  conv("a", { needsHuman: true, mode: "AI", visitorEmail: "a@x.co", updatedAt: ago(1) });
  conv("b", { needsHuman: false, mode: "HUMAN", assignedAdminName: "Asif", updatedAt: ago(2) });
  conv("c", { updatedAt: ago(3) });
  msg("a", "USER", "Can I talk to someone about a big project please?", 1);
  const waiting = await actions.listChatConversations({ filter: "needs_human", page: 1 });
  assert.deepEqual(waiting.rows.map((r) => r.id), ["a"]);
  assert.equal(waiting.rows[0].visitorEmail, "a@x.co");
  assert.match(waiting.rows[0].lastMessagePreview, /^Can I talk to someone/);
  const live = await actions.listChatConversations({ filter: "live", page: 1 });
  assert.deepEqual(live.rows.map((r) => r.id), ["b"]);
  const all = await actions.listChatConversations({ filter: "all", page: 1 });
  assert.deepEqual(all.rows.map((r) => r.id), ["a", "b", "c"]);
  assert.equal(all.total, 3);
  assert.equal(await actions.countNeedsHuman(), 1);
});

test("stats sum AI cost and report null when any AI reply's cost is unknown", async () => {
  conv("a", { humanRequestedAt: ago(10), leadId: "lead-1" });
  msg("a", "USER", "q", 5);
  msg("a", "ASSISTANT", "r", 5, { provider: "anthropic", costUsd: 0.01 });
  msg("a", "ASSISTANT", "r", 4, { provider: "anthropic", costUsd: 0.02 });
  let s = await actions.getChatStats();
  assert.equal(s.today, 1);
  assert.equal(s.humanRequests30Days, 1);
  assert.equal(s.leads30Days, 1);
  assert.ok(Math.abs((s.cost30DaysUsd ?? 0) - 0.03) < 1e-9);
  msg("a", "ASSISTANT", "r", 3, { provider: "custom", costUsd: null });
  s = await actions.getChatStats();
  assert.equal(s.cost30DaysUsd, null);
});

test("take over sets HUMAN mode, assigns me and clears needs-human", async () => {
  conv("a", { needsHuman: true });
  const r = await actions.takeOverConversation("a");
  assert.equal(r.success, true);
  const c = t().chatConversation[0];
  assert.equal(c.mode, "HUMAN");
  assert.equal(c.needsHuman, false);
  assert.equal(c.assignedAdminId, "admin-1");
  assert.equal(c.assignedAdminName, "Asif");
  assert.ok(c.humanSince instanceof Date);
  assert.equal(audits.length, 1);
});

test("take over of a chat another admin holds needs force", async () => {
  conv("a", { mode: "HUMAN", assignedAdminId: "admin-2", assignedAdminName: "Rina" });
  const r = await actions.takeOverConversation("a");
  assert.equal(r.success, false);
  assert.match(r.error ?? "", /Rina/);
  assert.equal((await actions.takeOverConversation("a", true)).success, true);
  assert.equal(t().chatConversation[0].assignedAdminId, "admin-1");
});

test("a reply in AI mode takes the chat over and saves an AGENT message", async () => {
  conv("a");
  const r = await actions.replyToConversation({ id: "a", content: "  Hi, Asif here.  " });
  assert.equal(r.success, true);
  const c = t().chatConversation[0];
  assert.equal(c.mode, "HUMAN");
  assert.equal(c.assignedAdminId, "admin-1");
  assert.ok(c.lastAgentMsgAt instanceof Date);
  const m = t().chatMessage[0];
  assert.equal(m.role, "AGENT");
  assert.equal(m.content, "Hi, Asif here.");
  assert.equal(m.authorName, "Asif");
  assert.equal(m.authorId, "admin-1");
});

test("a reply must be 1-2000 chars and not steal another admin's chat", async () => {
  conv("a");
  assert.equal((await actions.replyToConversation({ id: "a", content: "   " })).success, false);
  assert.equal((await actions.replyToConversation({ id: "a", content: "x".repeat(2001) })).success, false);
  conv("b", { mode: "HUMAN", assignedAdminId: "admin-2", assignedAdminName: "Rina" });
  assert.equal((await actions.replyToConversation({ id: "b", content: "hi" })).success, false);
  assert.equal(t().chatMessage.length, 0);
});

test("hand back returns the chat to the AI", async () => {
  conv("a", { mode: "HUMAN", assignedAdminId: "admin-1", assignedAdminName: "Asif", humanSince: ago(5) });
  assert.equal((await actions.handBackToAi("a")).success, true);
  const c = t().chatConversation[0];
  assert.equal(c.mode, "AI");
  assert.equal(c.assignedAdminId, null);
  assert.equal(c.humanSince, null);
});

test("every live action needs USER_MANAGEMENT", async () => {
  conv("a");
  role = "EDITOR";
  assert.equal((await actions.takeOverConversation("a")).success, false);
  assert.equal((await actions.replyToConversation({ id: "a", content: "hi" })).success, false);
  assert.equal((await actions.handBackToAi("a")).success, false);
  await assert.rejects(actions.getChatConversation("a"));
  assert.equal(t().chatConversation[0].mode, "AI");
});

test("conversation detail returns messages, or only newer ones after an id", async () => {
  conv("a");
  msg("a", "USER", "one", 3);
  msg("a", "ASSISTANT", "two", 2, { provider: "anthropic", costUsd: 0.01, error: null });
  const full = await actions.getChatConversation("a");
  assert.equal(full?.messages.length, 2);
  const newer = await actions.getChatConversation("a", full!.messages[0].id);
  assert.deepEqual(newer?.messages.map((m) => m.content), ["two"]);
  assert.equal(await actions.getChatConversation("missing"), null);
});

// ---------- answer learning ----------

function gapSetup() {
  conv("a");
  msg("a", "USER", "Do you do Shopify SEO?", 10);
  msg("a", "ASSISTANT", "I'm not sure.", 9, { provider: "anthropic", unsure: true, feedback: null, flaggedAt: null, gapResolvedAt: null });
  msg("a", "USER", "And Amazon?", 8);
  msg("a", "ASSISTANT", "Maybe.", 7, { provider: "anthropic", unsure: false, feedback: "DOWN", flaggedAt: null, gapResolvedAt: null });
  msg("a", "ASSISTANT", "Fine answer.", 6, { provider: "anthropic", unsure: false, feedback: "UP", flaggedAt: null, gapResolvedAt: null });
  msg("a", "AGENT", "Team reply", 5, { authorName: "Asif", unsure: false, feedback: null, flaggedAt: null, gapResolvedAt: null });
  msg("a", "ASSISTANT", "Solved one", 4, { provider: "anthropic", unsure: true, feedback: null, flaggedAt: null, gapResolvedAt: ago(1) });
}

test("answer gaps list unsure and thumbs-down AI replies with the visitor question before them", async () => {
  gapSetup();
  const { rows, total } = await actions.listAnswerGaps(1);
  assert.equal(total, 2);
  assert.deepEqual(rows.map((r) => r.reply), ["Maybe.", "I'm not sure."]);
  assert.equal(rows[0].question, "And Amazon?");
  assert.deepEqual(rows[0].reasons, ["down"]);
  assert.equal(rows[1].question, "Do you do Shopify SEO?");
  assert.deepEqual(rows[1].reasons, ["unsure"]);
  assert.equal(await actions.countOpenAnswerGaps(), 2);
});

test("flagReply adds an AI reply to the gaps and refuses visitor or team rows", async () => {
  gapSetup();
  const fine = t().chatMessage.find((m) => m.content === "Fine answer.")!;
  assert.equal((await actions.flagReply(fine.id)).success, true);
  const { rows } = await actions.listAnswerGaps(1);
  assert.ok(rows.some((r) => r.messageId === fine.id && r.reasons.includes("flagged")));
  const team = t().chatMessage.find((m) => m.role === "AGENT")!;
  const visitor = t().chatMessage.find((m) => m.role === "USER")!;
  assert.equal((await actions.flagReply(team.id)).success, false);
  assert.equal((await actions.flagReply(visitor.id)).success, false);
});

test("teachAnswer creates knowledge, resolves the gap and logs it", async () => {
  gapSetup();
  const gap = t().chatMessage.find((m) => m.content === "Maybe.")!;
  const r = await actions.teachAnswer({ question: "Do you sell on Amazon?", answer: "Yes, we manage Amazon listings.", sourceMessageId: gap.id, alsoFaq: false });
  assert.equal(r.success, true);
  const k = t().chatKnowledge[0];
  assert.equal(k.question, "Do you sell on Amazon?");
  assert.equal(k.isActive, true);
  assert.equal(k.createdById, "admin-1");
  assert.equal(k.sourceMessageId, gap.id);
  assert.ok(gap.gapResolvedAt instanceof Date);
  assert.equal(gap.knowledgeId, k.id);
  assert.equal(t().faq.length, 0);
  assert.ok(audits.length >= 1);
});

test("teachAnswer can also publish a site FAQ", async () => {
  const r = await actions.teachAnswer({ question: "Office hours?", answer: "Sunday to Thursday, 10 to 6.", alsoFaq: true });
  assert.equal(r.success, true);
  assert.equal(t().faq.length, 1);
  assert.equal(t().faq[0].question, "Office hours?");
  assert.equal(t().chatKnowledge[0].faqId, t().faq[0].id);
});

test("teachAnswer validates lengths", async () => {
  assert.equal((await actions.teachAnswer({ question: " ", answer: "a", alsoFaq: false })).success, false);
  assert.equal((await actions.teachAnswer({ question: "q".repeat(501), answer: "a", alsoFaq: false })).success, false);
  assert.equal((await actions.teachAnswer({ question: "q", answer: "a".repeat(2001), alsoFaq: false })).success, false);
  assert.equal(t().chatKnowledge.length, 0);
});

test("dismiss resolves a gap without knowledge", async () => {
  gapSetup();
  const gap = t().chatMessage.find((m) => m.content === "Maybe.")!;
  assert.equal((await actions.dismissAnswerGap(gap.id)).success, true);
  assert.ok(gap.gapResolvedAt instanceof Date);
  assert.equal(t().chatKnowledge.length, 0);
  assert.equal((await actions.listAnswerGaps(1)).total, 1);
});

test("knowledge can be listed, searched, edited, switched off and deleted", async () => {
  await actions.teachAnswer({ question: "Do you build Shopify stores?", answer: "Yes.", alsoFaq: false });
  await actions.teachAnswer({ question: "Office hours?", answer: "10 to 6.", alsoFaq: false });
  assert.equal((await actions.listKnowledge({ search: "", page: 1 })).total, 2);
  const found = await actions.listKnowledge({ search: "shopify", page: 1 });
  assert.equal(found.total, 1);
  const id = found.rows[0].id;
  assert.equal((await actions.updateKnowledge(id, { question: "Shopify stores?", answer: "Yes, we do.", isActive: false })).success, true);
  const k = t().chatKnowledge.find((x) => x.id === id)!;
  assert.equal(k.answer, "Yes, we do.");
  assert.equal(k.isActive, false);
  assert.equal((await actions.deleteKnowledge(id)).success, true);
  assert.equal(t().chatKnowledge.length, 1);
});

test("answer-learning actions need USER_MANAGEMENT", async () => {
  gapSetup();
  role = "EDITOR";
  await assert.rejects(actions.listAnswerGaps(1));
  assert.equal((await actions.teachAnswer({ question: "q", answer: "a", alsoFaq: false })).success, false);
  assert.equal((await actions.dismissAnswerGap("m2")).success, false);
  assert.equal((await actions.flagReply("m2")).success, false);
  await assert.rejects(actions.listKnowledge({ search: "", page: 1 }));
  assert.equal(await actions.countOpenAnswerGaps(), 0);
  assert.equal(t().chatKnowledge.length, 0);
});
