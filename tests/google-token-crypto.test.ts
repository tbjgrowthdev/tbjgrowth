import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const KEY = randomBytes(32).toString("base64");
process.env.INTEGRATION_ENCRYPTION_KEY = KEY;

const { encryptToken, decryptToken, isEncryptedToken } = await import("@/lib/google-token-crypto");

const script = await import("../scripts/lib/token-format.mjs");

test("tokens round-trip and are not stored readable", () => {
  const stored = encryptToken("ya29.secret-access-token");
  assert.equal(isEncryptedToken(stored), true);
  assert.equal(stored.includes("ya29"), false);
  assert.equal(decryptToken(stored), "ya29.secret-access-token");
});

test("legacy plaintext values are read as-is", () => {
  assert.equal(isEncryptedToken("1//legacy-refresh"), false);
  assert.equal(decryptToken("1//legacy-refresh"), "1//legacy-refresh");
});

test("the migration script's format matches the app's, both ways", () => {
  const key = script.keyFromBase64(KEY);
  assert.equal(decryptToken(script.encryptTokenWithKey("from-script", key)), "from-script");
  assert.equal(script.decryptTokenWithKey(encryptToken("from-app"), key), "from-app");
});

test("tampered or wrong-key values throw instead of returning garbage", () => {
  const stored = encryptToken("abc");
  const tampered = stored.slice(0, -4) + (stored.endsWith("AAAA") ? "BBBB" : "AAAA");
  assert.throws(() => decryptToken(tampered));
  const otherKey = script.keyFromBase64(randomBytes(32).toString("base64"));
  assert.throws(() => script.decryptTokenWithKey(stored, otherKey));
});
