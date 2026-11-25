import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideLoginGate,
  countRecentFailures,
  verifyTurnstileToken,
  normalizeLoginEmail,
  CAPTCHA_AFTER_FAILURES,
  PAIR_BLOCK_FAILURES,
  IP_BLOCK_FAILURES,
  EMAIL_LOCK_FAILURES,
} from "@/lib/login-protection";

const c = (email: number, ip: number, pair: number) => ({ email, ip, pair });

test("no failures: allowed", () => {
  assert.deepEqual(decideLoginGate(c(0, 0, 0), true), { kind: "allow" });
});

test("failures for an account from many IPs never lock it when Turnstile is on (no lockout abuse)", () => {
  assert.deepEqual(decideLoginGate(c(500, 0, 0), true), { kind: "captcha" });
  assert.deepEqual(decideLoginGate(c(CAPTCHA_AFTER_FAILURES, 1, 1), true), { kind: "captcha" });
});

test("one source guessing one account is blocked", () => {
  assert.deepEqual(decideLoginGate(c(PAIR_BLOCK_FAILURES, PAIR_BLOCK_FAILURES, PAIR_BLOCK_FAILURES), true), {
    kind: "blocked",
    reason: "pair",
  });
});

test("one IP spraying many accounts is blocked", () => {
  assert.deepEqual(decideLoginGate(c(0, IP_BLOCK_FAILURES, 0), true), { kind: "blocked", reason: "ip" });
  assert.deepEqual(decideLoginGate(c(0, CAPTCHA_AFTER_FAILURES, 0), true), { kind: "captcha" });
});

test("without Turnstile the old per-email lockout still applies (never weaker)", () => {
  assert.deepEqual(decideLoginGate(c(CAPTCHA_AFTER_FAILURES, 0, 0), false), { kind: "allow" });
  assert.deepEqual(decideLoginGate(c(EMAIL_LOCK_FAILURES, 0, 0), false), { kind: "blocked", reason: "email" });
});

test("counts use the email, the IP (or 'unknown') and the pair", async () => {
  const wheres: Record<string, unknown>[] = [];
  const fake = {
    count: async ({ where }: { where: Record<string, unknown> }) => {
      wheres.push(where);
      return 2;
    },
  };
  const counts = await countRecentFailures(fake, "a@b.co", null, 1_000_000_000);
  assert.deepEqual(counts, { email: 2, ip: 2, pair: 2 });
  assert.equal(wheres[0].email, "a@b.co");
  assert.equal(wheres[1].ip, "unknown");
  assert.equal(wheres[2].email, "a@b.co");
  assert.equal(wheres[2].ip, "unknown");
  for (const w of wheres) assert.equal(w.success, false);
});

test("a database error while counting propagates (the caller fails closed)", async () => {
  const broken = {
    count: async () => {
      throw new Error("db down");
    },
  };
  await assert.rejects(countRecentFailures(broken, "a@b.co", "1.2.3.4"), /db down/);
});

test("normalizeLoginEmail lower-cases and trims", () => {
  assert.equal(normalizeLoginEmail("  Admin@Example.COM "), "admin@example.com");
});

test("Turnstile verification fails closed", async () => {
  process.env.TURNSTILE_SECRET_KEY = "secret";
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
  assert.equal(await verifyTurnstileToken("tok", "1.2.3.4", ok({ success: true })), true);
  assert.equal(await verifyTurnstileToken("tok", null, ok({ success: false })), false);
  assert.equal(await verifyTurnstileToken("tok", null, ok({ success: "true" })), false);
  assert.equal(await verifyTurnstileToken(undefined, null, ok({ success: true })), false);
  assert.equal(await verifyTurnstileToken("x".repeat(3000), null, ok({ success: true })), false);
  const throwing = (async () => {
    throw new Error("network");
  }) as unknown as typeof fetch;
  assert.equal(await verifyTurnstileToken("tok", null, throwing), false);
  const http500 = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
  assert.equal(await verifyTurnstileToken("tok", null, http500), false);
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.equal(await verifyTurnstileToken("tok", null, ok({ success: true })), false);
});
