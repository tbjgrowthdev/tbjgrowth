// Run with: npm test
//
// lib/chatbot/client-utils.ts: the widget's pure helpers — safe links in chat
// text, merging polled messages, and the offline email's resume parameter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkifyChatText, mergeMessages, parseResumeParam, pollDelay } from "@/lib/chatbot/client-utils";

test("linkify keeps site paths as links", () => {
  assert.deepEqual(linkifyChatText("See /pricing for details."), [
    { type: "text", value: "See " },
    { type: "link", href: "/pricing", label: "/pricing" },
    { type: "text", value: " for details." },
  ]);
});

test("linkify allows tel: and wa.me but leaves other sites as text", () => {
  const parts = linkifyChatText("Call tel:+447000 or https://wa.me/447000 not https://evil.com/x");
  const links = parts.filter((p) => p.type === "link").map((p) => (p as { href: string }).href);
  assert.deepEqual(links, ["tel:+447000", "https://wa.me/447000"]);
  assert.ok(parts.some((p) => p.type === "text" && p.value.includes("https://evil.com/x")));
});

test("linkify turns the site's own absolute URLs into site paths", () => {
  const parts = linkifyChatText("Read https://tbjgrowthtech.com/services/seo.", "https://tbjgrowthtech.com");
  assert.deepEqual(parts.find((p) => p.type === "link"), { type: "link", href: "/services/seo", label: "https://tbjgrowthtech.com/services/seo" });
});

test("linkify never treats markup as anything but text", () => {
  const parts = linkifyChatText('<script>alert(1)</script> <a href="javascript:x">x</a>');
  assert.equal(parts.every((p) => p.type === "text"), true);
});

test("linkify ignores protocol-relative //paths and slashes mid-word", () => {
  const parts = linkifyChatText("//evil.com and and/or 24/7");
  assert.equal(parts.every((p) => p.type === "text"), true);
});

test("mergeMessages dedupes by id and keeps time order", () => {
  const a = { id: "1", createdAt: "2026-11-29T05:00:00.000Z" };
  const b = { id: "2", createdAt: "2026-11-29T05:00:01.000Z" };
  const c = { id: "3", createdAt: "2026-11-29T05:00:02.000Z" };
  assert.deepEqual(mergeMessages([a, b], [b, c]).map((m) => m.id), ["1", "2", "3"]);
  assert.deepEqual(mergeMessages([c], [a]).map((m) => m.id), ["1", "3"]);
});

test("mergeMessages replaces an optimistic local message once the server copy arrives", () => {
  const local = { id: "local-1", createdAt: "2026-11-29T05:00:00.000Z", content: "hi", role: "USER", pending: true };
  const server = { id: "srv-9", createdAt: "2026-11-29T05:00:00.500Z", content: "hi", role: "USER" };
  assert.deepEqual(mergeMessages([local], [server]).map((m) => m.id), ["srv-9"]);
});

test("parseResumeParam accepts id.token and rejects anything else", () => {
  assert.deepEqual(parseResumeParam("cmabc123.Zx_9-token"), { id: "cmabc123", token: "Zx_9-token" });
  assert.equal(parseResumeParam(null), null);
  assert.equal(parseResumeParam("no-dot"), null);
  assert.equal(parseResumeParam("a.b.c"), null);
  assert.equal(parseResumeParam("<x>.y"), null);
  assert.equal(parseResumeParam("a." + "x".repeat(200)), null);
});

test("polling backs off when the chat is idle", () => {
  const min = 60_000;
  assert.equal(pollDelay(30_000, false), 4000);
  assert.equal(pollDelay(3 * min, false), 15_000);
  assert.equal(pollDelay(20 * min, false), 30_000);
});

test("polling stays fast while the visitor waits for the team", () => {
  const min = 60_000;
  assert.equal(pollDelay(5 * min, true), 4000);
  assert.equal(pollDelay(20 * min, true), 15_000);
});
