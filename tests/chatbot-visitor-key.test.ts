// Run with: npm test
//
// lib/chatbot/visitor-key.ts: the per-visitor key the chat's daily limits
// count by. A keyed hash of IP + UTC day: stable within a day, different the
// next day, and never the IP itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { visitorKeyFor, requestIp } from "@/lib/chatbot/visitor-key";

const SECRET = "test-secret-0123456789";
const day1 = new Date("2026-12-01T03:00:00Z");
const day1Later = new Date("2026-12-01T22:00:00Z");
const day2 = new Date("2026-12-02T01:00:00Z");

test("same IP on the same UTC day gives the same key", async () => {
  assert.equal(await visitorKeyFor("203.0.113.9", day1, SECRET), await visitorKeyFor("203.0.113.9", day1Later, SECRET));
});

test("the key changes the next day, for another IP and for another secret", async () => {
  const k = await visitorKeyFor("203.0.113.9", day1, SECRET);
  assert.notEqual(k, await visitorKeyFor("203.0.113.9", day2, SECRET));
  assert.notEqual(k, await visitorKeyFor("203.0.113.10", day1, SECRET));
  assert.notEqual(k, await visitorKeyFor("203.0.113.9", day1, "another-secret"));
});

test("the key never contains the IP and is short", async () => {
  const k = (await visitorKeyFor("203.0.113.9", day1, SECRET))!;
  assert.doesNotMatch(k, /203|113/);
  assert.match(k, /^[A-Za-z0-9_-]{22}$/);
});

test("no IP means no key", async () => {
  assert.equal(await visitorKeyFor(null, day1, SECRET), null);
  assert.equal(await visitorKeyFor("", day1, SECRET), null);
});

test("requestIp prefers Cloudflare's header, then the first forwarded address", () => {
  assert.equal(requestIp(new Headers({ "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" })), "1.1.1.1");
  assert.equal(requestIp(new Headers({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" })), "2.2.2.2");
  assert.equal(requestIp(new Headers()), null);
});
