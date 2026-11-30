// Run with: npm test
//
// lib/chatbot/offline-email.ts: team replies a visitor never saw in the chat
// are emailed — once, batched per conversation, only when the visitor has
// left — by the 5-minute scheduled-jobs cron.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma, CHAT_SCHEMA, type Row } from "./helpers/fake-prisma";

let db = createFakePrisma(CHAT_SCHEMA);
const t = () => db._tables as Record<string, Row[]>;
const proxy = new Proxy({}, { get: (_t, key) => (db as Row)[key as string] });
let sent: Row[] = [];
let sendOk = true;

mock.module("@/lib/prisma", { namedExports: { prisma: proxy }, defaultExport: proxy });
mock.module("@/lib/email", {
  namedExports: {
    sendChatReplyEmail: async (params: Row) => {
      sent.push(params);
      return sendOk ? { success: true } : { success: false, error: "resend down" };
    },
  },
});

process.env.NEXT_PUBLIC_BASE_URL = "https://tbj.example";
const { sendPendingChatEmails } = await import("@/lib/chatbot/offline-email");
const { buildChatReplyEmail } = await import("@/lib/chatbot/email-template");

const NOW = new Date("2026-11-29T05:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

function conv(extra: Row = {}) {
  t().chatConversation.push({ id: "c1", visitorToken: "tok1", locale: "en-GB", pagePath: "/", mode: "HUMAN", visitorEmail: "v@x.co", visitorName: "Rahim", lastVisitorSeenAt: ago(10), createdAt: ago(60), ...extra });
}
function agent(content: string, minutesAgo: number, extra: Row = {}) {
  t().chatMessage.push({ id: `m${t().chatMessage.length + 1}`, conversationId: "c1", role: "AGENT", content, authorName: "Asif", seenByVisitorAt: null, emailedAt: null, createdAt: ago(minutesAgo), ...extra });
}

beforeEach(() => {
  db = createFakePrisma(CHAT_SCHEMA);
  t().siteSetting.push({ id: "s", email: "team@tbj.example" });
  sent = [];
  sendOk = true;
});

test("three unseen replies go out as one email and are marked emailed", async () => {
  conv();
  agent("First", 6);
  agent("Second", 5);
  agent("Third", 3);
  const r = await sendPendingChatEmails(NOW);
  assert.deepEqual(r, { conversations: 1, emailed: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "v@x.co");
  assert.equal(sent[0].replyTo, "team@tbj.example");
  for (const word of ["First", "Second", "Third"]) assert.match(sent[0].html as string, new RegExp(word));
  assert.match(sent[0].html as string, /https:\/\/tbj\.example\/\?chat=c1\.tok1/);
  assert.ok(t().chatMessage.every((m) => m.emailedAt instanceof Date));
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
});

test("an online visitor gets no email", async () => {
  conv({ lastVisitorSeenAt: new Date(NOW.getTime() - 30_000) });
  agent("Hi", 5);
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
  assert.equal(sent.length, 0);
});

test("waits until the newest reply is 2 minutes old", async () => {
  conv();
  agent("Hi", 5);
  agent("One more thing", 1);
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
  assert.equal((await sendPendingChatEmails(new Date(NOW.getTime() + 61_000))).emailed, 1);
});

test("replies already seen in the chat are not emailed", async () => {
  conv();
  agent("Seen", 5, { seenByVisitorAt: ago(4) });
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
});

test("no visitor email means nothing is sent", async () => {
  conv({ visitorEmail: null });
  agent("Hi", 5);
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
});

test("a failed send leaves the messages to retry", async () => {
  conv();
  agent("Hi", 5);
  sendOk = false;
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 0);
  assert.equal(t().chatMessage[0].emailedAt, null);
  sendOk = true;
  assert.equal((await sendPendingChatEmails(NOW)).emailed, 1);
});

test("a Bangla chat gets the Bangla email with the locale's resume link", async () => {
  conv({ locale: "bn-BD" });
  agent("ধন্যবাদ", 5);
  await sendPendingChatEmails(NOW);
  assert.match(sent[0].subject as string, /উত্তর/);
  assert.match(sent[0].html as string, /https:\/\/tbj\.example\/bn-bd\?chat=c1\.tok1/);
});

test("the email escapes team text", () => {
  const e = buildChatReplyEmail({ language: "en", replies: [{ authorName: "<b>Asif</b>", content: "<script>alert(1)</script>" }], resumeUrl: "https://tbj.example/?chat=a.b", visitorName: null });
  assert.doesNotMatch(e.html, /<script>/);
  assert.match(e.html, /&lt;script&gt;/);
  assert.match(e.text, /<script>alert\(1\)<\/script>/);
});
