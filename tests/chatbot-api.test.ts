// Run with: npm test
//
// The visitor side of the chat: lib/chatbot/visitor-api.ts (poll, talk-to-
// team, lead form) and the thin route handlers under app/api/chat.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma, CHAT_SCHEMA, type Row } from "./helpers/fake-prisma";

let db = createFakePrisma(CHAT_SCHEMA, { unique: { chatConversation: ["visitorToken"] } });
const t = () => db._tables as Record<string, Row[]>;
const proxy = new Proxy({}, { get: (_t, key) => (db as Row)[key as string] });

let pushes: Array<{ event: string; opts?: Record<string, unknown> }> = [];
let notifications: Array<{ submission: Row; to: string | null | undefined }> = [];
let limiterAllows = true;
let turnCalls: Row[] = [];
let turnResult: Row = { status: "ok", conversationId: "c1", visitorToken: "tok-1", reply: "hi", showLeadForm: false, suggestBooking: false, requestHuman: false, mode: "AI" };

mock.module("@/lib/prisma", { namedExports: { prisma: proxy }, defaultExport: proxy });
mock.module("@/lib/push/notify", { namedExports: { scheduleAdminPush: (event: string, opts?: Record<string, unknown>) => void pushes.push({ event, opts }) } });
mock.module("@/lib/email", {
  namedExports: { sendContactNotification: async (submission: Row, to: string | null | undefined) => void notifications.push({ submission, to }) },
});
mock.module("@/lib/rate-limit", {
  namedExports: { withinIpAndGlobalLimits: async () => limiterAllows, withinRateLimit: async () => limiterAllows, isCrossSiteRequest: () => false },
});
mock.module("@/lib/chatbot/respond", {
  namedExports: {
    MAX_MESSAGE_CHARS: 1000,
    handleChatTurn: async (input: Row) => {
      turnCalls.push(input);
      return turnResult;
    },
  },
});

const { pollConversation, requestHuman, submitChatLead } = await import("@/lib/chatbot/visitor-api");
const chatRoute = await import("@/app/api/chat/route");
const humanRoute = await import("@/app/api/chat/human/route");

// 2026-11-29 05:00Z = Sunday 11:00 in Dhaka (inside default office hours).
const NOW = new Date("2026-11-29T05:00:00Z");
const ago = (s: number) => new Date(NOW.getTime() - s * 1000);

function enable(extra: Row = {}) {
  t().chatbotSettings.push({ id: "global", enabled: true, provider: null, model: null, welcomeEn: null, welcomeBn: null, welcomeAr: null, extraInstructions: null, dailyMessageCap: 500, officeTimezone: "Asia/Dhaka", officeDays: [0, 1, 2, 3, 4], officeStart: "10:00", officeEnd: "18:00", handbackMinutes: 30, ...extra });
}
function seed(extra: Row = {}) {
  t().chatConversation.push({ id: "c1", visitorToken: "tok-1", locale: "en-GB", pagePath: "/", mode: "AI", needsHuman: false, humanRequestedAt: null, humanSince: null, assignedAdminId: null, assignedAdminName: null, visitorEmail: null, visitorName: null, leadId: null, lastVisitorSeenAt: null, lastVisitorMsgAt: null, lastAgentMsgAt: null, createdAt: ago(600), ...extra });
}
function msg(id: string, role: string, content: string, secondsAgo: number, extra: Row = {}) {
  t().chatMessage.push({ id, conversationId: "c1", role, content, authorName: null, error: null, seenByVisitorAt: null, emailedAt: null, createdAt: ago(secondsAgo), ...extra });
}
const post = (url: string, body: unknown) => new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  db = createFakePrisma(CHAT_SCHEMA, { unique: { chatConversation: ["visitorToken"] } });
  t().siteSetting.push({ id: "s", email: "team@tbj.example", phone: null });
  pushes = [];
  notifications = [];
  limiterAllows = true;
  turnCalls = [];
});

test("poll without an id returns only enabled, welcome and office hours", async () => {
  enable();
  const v = await pollConversation({ id: null, token: null, after: null, locale: "bn-BD" }, NOW);
  assert.equal(v.status, "ok");
  if (v.status !== "ok") return;
  assert.equal(v.enabled, true);
  assert.match(v.welcome, /TBJ/);
  assert.equal(v.withinOfficeHours, true);
  assert.deepEqual(v.messages, []);
});

test("poll with a wrong token is not_found", async () => {
  enable();
  seed();
  assert.deepEqual(await pollConversation({ id: "c1", token: "nope", after: null, locale: "en-GB" }, NOW), { status: "not_found" });
});

test("poll after an id returns only newer messages, without error details", async () => {
  enable();
  seed();
  msg("m1", "USER", "hi", 50);
  msg("m2", "ASSISTANT", "hello", 40, { error: "provider down" });
  msg("m3", "AGENT", "Asif here", 10, { authorName: "Asif" });
  const v = await pollConversation({ id: "c1", token: "tok-1", after: "m1", locale: "en-GB" }, NOW);
  assert.equal(v.status, "ok");
  if (v.status !== "ok") return;
  assert.deepEqual(v.messages.map((m) => m.id), ["m2", "m3"]);
  assert.equal(v.messages[1].authorName, "Asif");
  assert.equal("error" in v.messages[0], false);
});

test("poll marks returned team messages seen and records the visitor as online", async () => {
  enable();
  seed({ mode: "HUMAN", assignedAdminName: "Asif" });
  msg("m3", "AGENT", "Asif here", 10, { authorName: "Asif" });
  const v = await pollConversation({ id: "c1", token: "tok-1", after: null, locale: "en-GB" }, NOW);
  assert.equal(v.status === "ok" && v.agentName, "Asif");
  assert.equal(t().chatMessage[0].seenByVisitorAt?.getTime(), NOW.getTime());
  assert.equal(t().chatConversation[0].lastVisitorSeenAt?.getTime(), NOW.getTime());
});

test("talk-to-team needs a valid email", async () => {
  enable();
  seed();
  const r = await requestHuman({ conversationId: "c1", visitorToken: "tok-1", email: "not-an-email", name: null, locale: "en-GB", pagePath: "/" }, NOW);
  assert.equal(r.status, "invalid");
});

test("talk-to-team creates one lead and one push even when sent twice", async () => {
  enable();
  seed();
  msg("m1", "USER", "Do you do Shopify SEO?", 30);
  const input = { conversationId: "c1", visitorToken: "tok-1", email: "Rahim@Example.com", name: "Rahim", locale: "en-GB", pagePath: "/" };
  const r1 = await requestHuman(input, NOW);
  const r2 = await requestHuman({ ...input, email: "rahim2@example.com" }, NOW);
  assert.equal(r1.status, "ok");
  assert.equal(r2.status, "ok");
  assert.equal(t().formSubmission.length, 1);
  const lead = t().formSubmission[0];
  assert.equal(lead.source, "AI Chat – human request");
  assert.equal(lead.email, "rahim@example.com");
  assert.match(lead.message, /Do you do Shopify SEO\?/);
  assert.deepEqual(pushes.map((p) => p.event), ["CHAT_NEEDS_HUMAN"]);
  assert.equal(pushes[0].opts?.url, "/admin/chatbot/c1");
  assert.equal(notifications.length, 1);
  const conv = t().chatConversation[0];
  assert.equal(conv.needsHuman, true);
  assert.equal(conv.leadId, lead.id);
  assert.equal(conv.visitorEmail, "rahim2@example.com");
});

test("talk-to-team reports office hours and works before any message was sent", async () => {
  enable({ officeDays: [5] });
  const r = await requestHuman({ conversationId: null, visitorToken: null, email: "a@b.co", name: null, locale: "en-GB", pagePath: "/pricing" }, NOW);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.withinOfficeHours, false);
  assert.ok(r.conversationId && r.visitorToken);
  assert.equal(t().chatConversation.length, 1);
});

test("lead form forwards source AI Chat with the transcript and links the lead", async () => {
  enable();
  seed();
  msg("m1", "USER", "I need a new website", 30);
  const r = await submitChatLead({ conversationId: "c1", visitorToken: "tok-1", name: "Karim", email: "k@x.co", phone: "0170", note: "Budget 2k" }, NOW);
  assert.equal(r.status, "ok");
  const lead = t().formSubmission[0];
  assert.equal(lead.source, "AI Chat");
  assert.match(lead.message, /Budget 2k/);
  assert.match(lead.message, /I need a new website/);
  assert.equal(t().chatConversation[0].leadId, lead.id);
  assert.equal(t().chatConversation[0].visitorEmail, "k@x.co");
  assert.deepEqual(pushes.map((p) => p.event), ["NEW_LEAD"]);
});

test("lead form with a wrong token is not_found", async () => {
  enable();
  seed();
  const r = await submitChatLead({ conversationId: "c1", visitorToken: "bad", name: "K", email: "k@x.co", phone: null, note: null }, NOW);
  assert.equal(r.status, "not_found");
});

test("POST /api/chat: 400 on an empty message", async () => {
  const res = await chatRoute.POST(post("http://localhost/api/chat", { message: "   ", locale: "en-GB", pagePath: "/" }));
  assert.equal(res.status, 400);
  assert.equal(turnCalls.length, 0);
});

test("POST /api/chat: 429 when the limiter denies", async () => {
  limiterAllows = false;
  const res = await chatRoute.POST(post("http://localhost/api/chat", { message: "hi", locale: "en-GB", pagePath: "/" }));
  assert.equal(res.status, 429);
  assert.equal(turnCalls.length, 0);
});

test("POST /api/chat: 503 when disabled, 200 passes the result through, never cached", async () => {
  turnResult = { status: "disabled", conversationId: null, visitorToken: null, reply: "off" };
  const off = await chatRoute.POST(post("http://localhost/api/chat", { message: "hi", locale: "en-GB", pagePath: "/" }));
  assert.equal(off.status, 503);
  turnResult = { status: "ok", conversationId: "c1", visitorToken: "tok-1", reply: "hi", showLeadForm: false, suggestBooking: false, requestHuman: false, mode: "AI" };
  const ok = await chatRoute.POST(post("http://localhost/api/chat", { message: "hi", locale: "en-GB", pagePath: "/pricing" }));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal((await ok.json()).reply, "hi");
  assert.equal(turnCalls.at(-1)?.pagePath, "/pricing");
});

test("GET /api/chat: 404 for a wrong token", async () => {
  enable();
  seed();
  const res = await chatRoute.GET(new Request("http://localhost/api/chat?id=c1&token=bad&locale=en-GB"));
  assert.equal(res.status, 404);
});

test("POST /api/chat/human: 400 on a bad email", async () => {
  enable();
  const res = await humanRoute.POST(post("http://localhost/api/chat/human", { email: "x", locale: "en-GB", pagePath: "/" }));
  assert.equal(res.status, 400);
});

test("talk-to-team: one visitor gets at most 3 contact requests a day", async () => {
  enable();
  for (let i = 0; i < 3; i++) t().chatConversation.push({ id: `x${i}`, visitorToken: `tx${i}`, visitorKey: "vk1", locale: "en-GB", pagePath: "/", mode: "AI", needsHuman: true, leadId: `lead${i}`, createdAt: NOW, updatedAt: NOW });
  const r = await requestHuman({ conversationId: null, visitorToken: null, email: "new@x.co", name: null, locale: "en-GB", pagePath: "/", visitorKey: "vk1" }, NOW);
  assert.equal(r.status, "limit");
  assert.equal(t().formSubmission.length, 0);
  assert.equal(pushes.length, 0);
});

test("talk-to-team: one email address gets at most 3 chat leads a day", async () => {
  enable();
  for (let i = 0; i < 3; i++) t().formSubmission.push({ id: `f${i}`, email: "spam@x.co", source: "AI Chat – human request", createdAt: NOW });
  const r = await requestHuman({ conversationId: null, visitorToken: null, email: "SPAM@x.co", name: null, locale: "en-GB", pagePath: "/", visitorKey: "vk2" }, NOW);
  assert.equal(r.status, "limit");
  assert.equal(t().formSubmission.length, 3);
});

test("lead form is limited the same way", async () => {
  enable();
  seed({ visitorKey: "vk1" });
  for (let i = 0; i < 3; i++) t().formSubmission.push({ id: `f${i}`, email: "k@x.co", source: "AI Chat", createdAt: NOW });
  const r = await submitChatLead({ conversationId: "c1", visitorToken: "tok-1", name: "K", email: "k@x.co", phone: null, note: null, visitorKey: "vk1" }, NOW);
  assert.equal(r.status, "limit");
});

test("POST /api/chat/human: 429 when the daily contact limit is reached", async () => {
  enable();
  for (let i = 0; i < 3; i++) t().formSubmission.push({ id: `f${i}`, email: "spam@x.co", source: "AI Chat – human request", createdAt: new Date() });
  const res = await humanRoute.POST(post("http://localhost/api/chat/human", { email: "spam@x.co", locale: "en-GB", pagePath: "/" }));
  assert.equal(res.status, 429);
});

const { setFeedback } = await import("@/lib/chatbot/visitor-api");
const feedbackRoute = await import("@/app/api/chat/feedback/route");

test("feedback: DOWN is stored on the visitor's own AI reply, and null clears it", async () => {
  enable();
  seed();
  msg("m1", "ASSISTANT", "answer", 10);
  assert.deepEqual(await setFeedback({ conversationId: "c1", visitorToken: "tok-1", messageId: "m1", value: "DOWN" }), { status: "ok" });
  assert.equal(t().chatMessage[0].feedback, "DOWN");
  await setFeedback({ conversationId: "c1", visitorToken: "tok-1", messageId: "m1", value: null });
  assert.equal(t().chatMessage[0].feedback, null);
});

test("feedback: only AI replies of this chat, with the right token", async () => {
  enable();
  seed();
  msg("m1", "USER", "q", 10);
  msg("m2", "ASSISTANT", "a", 9);
  t().chatMessage.push({ id: "other", conversationId: "c2", role: "ASSISTANT", content: "x", createdAt: NOW });
  assert.equal((await setFeedback({ conversationId: "c1", visitorToken: "tok-1", messageId: "m1", value: "UP" })).status, "not_found");
  assert.equal((await setFeedback({ conversationId: "c1", visitorToken: "bad", messageId: "m2", value: "UP" })).status, "not_found");
  assert.equal((await setFeedback({ conversationId: "c1", visitorToken: "tok-1", messageId: "other", value: "UP" })).status, "not_found");
  assert.equal(t().chatMessage.find((m) => m.id === "other")?.feedback, undefined);
});

test("POST /api/chat/feedback: 200 ok, 404 not found, 400 bad value", async () => {
  enable();
  seed();
  msg("m1", "ASSISTANT", "a", 9);
  assert.equal((await feedbackRoute.POST(post("http://localhost/api/chat/feedback", { conversationId: "c1", visitorToken: "tok-1", messageId: "m1", value: "UP" }))).status, 200);
  assert.equal((await feedbackRoute.POST(post("http://localhost/api/chat/feedback", { conversationId: "c1", visitorToken: "nope", messageId: "m1", value: "UP" }))).status, 404);
  assert.equal((await feedbackRoute.POST(post("http://localhost/api/chat/feedback", { conversationId: "c1", visitorToken: "tok-1", messageId: "m1", value: "MEH" }))).status, 400);
});
