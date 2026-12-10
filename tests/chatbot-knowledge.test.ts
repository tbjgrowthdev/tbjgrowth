// Run with: npm test
//
// lib/chatbot/knowledge.ts: finding admin-taught answers for a visitor's
// question (keyword overlap, question words weighted 3x), and counting use.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma, CHAT_SCHEMA, type Row } from "./helpers/fake-prisma";

let db = createFakePrisma(CHAT_SCHEMA);
const t = () => db._tables as Record<string, Row[]>;
const proxy = new Proxy({}, { get: (_t, key) => (db as Row)[key as string] });
mock.module("@/lib/prisma", { namedExports: { prisma: proxy }, defaultExport: proxy });

const { scoreKnowledge, findKnowledge, markKnowledgeUsed } = await import("@/lib/chatbot/knowledge");

function entry(id: string, question: string, answer: string, isActive = true) {
  t().chatKnowledge.push({ id, question, answer, isActive, usedCount: 0, lastUsedAt: null });
}

beforeEach(() => {
  db = createFakePrisma(CHAT_SCHEMA);
});

test("question words count three times as much as answer words", () => {
  const q = scoreKnowledge({ question: "Do you build Shopify stores?", answer: "Yes." }, "shopify");
  const a = scoreKnowledge({ question: "Do you build stores?", answer: "Yes, on Shopify." }, "shopify");
  assert.equal(q, 3);
  assert.equal(a, 1);
  assert.equal(scoreKnowledge({ question: "x", answer: "y" }, "an of"), 0);
});

test("findKnowledge returns active matches, best first, at most 3", async () => {
  entry("k1", "Do you build Shopify stores?", "Yes, Shopify and WooCommerce.");
  entry("k2", "How long does a website take?", "Usually 3 to 6 weeks for a Shopify store.");
  entry("k3", "Shopify maintenance plans?", "We offer monthly Shopify care.", false);
  entry("k4", "Office hours", "Sunday to Thursday.");
  entry("k5", "Shopify apps?", "We install Shopify apps.");
  entry("k6", "Shopify themes?", "Custom Shopify themes.");
  const hits = await findKnowledge("Can you build my Shopify store?");
  assert.ok(hits.length <= 3);
  assert.equal(hits[0].id, "k1");
  assert.ok(!hits.some((h) => h.id === "k3"), "inactive entry was returned");
  assert.ok(!hits.some((h) => h.id === "k4"), "zero-score entry was returned");
});

test("markKnowledgeUsed bumps the count and the last-used time", async () => {
  entry("k1", "q", "a");
  const now = new Date("2026-12-02T10:00:00Z");
  await markKnowledgeUsed(["k1"], now);
  await markKnowledgeUsed(["k1"], now);
  assert.equal(t().chatKnowledge[0].usedCount, 2);
  assert.equal(t().chatKnowledge[0].lastUsedAt.getTime(), now.getTime());
});
