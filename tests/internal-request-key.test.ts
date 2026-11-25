import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXTAUTH_SECRET = "test-secret-a";
const { internalRequestKey, isValidInternalKey } = await import("@/lib/internal-request-key");

test("only the derived key is accepted", async () => {
  const key = await internalRequestKey();
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(await isValidInternalKey(key), true);
  assert.equal(await isValidInternalKey(null), false);
  assert.equal(await isValidInternalKey(""), false);
  const flipped = key.slice(0, -1) + (key.endsWith("0") ? "1" : "0");
  assert.equal(await isValidInternalKey(flipped), false);
});

test("the key changes with the secret", async () => {
  const before = await internalRequestKey();
  process.env.NEXTAUTH_SECRET = "test-secret-b";
  assert.notEqual(await internalRequestKey(), before);
});
