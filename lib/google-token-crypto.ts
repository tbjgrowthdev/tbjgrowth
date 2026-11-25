import { decryptJson, encryptJson } from "@/lib/integrations/crypto";

// Google OAuth access/refresh tokens are stored encrypted (AES-256-GCM, the
// Integration Hub's INTEGRATION_ENCRYPTION_KEY) as "enc:v1:<encryptJson>".
// Same format as scripts/lib/token-format.mjs, which the one-off migration
// script uses (tests/google-token-crypto.test.ts checks they agree).
//
// A value without the prefix is a token stored before this existed. It is
// still read as-is, and lib/google-oauth.ts re-saves it encrypted the next
// time it's used, so nothing breaks before scripts/encrypt-google-tokens.mjs
// has run.

export const TOKEN_PREFIX = "enc:v1:";

export function isEncryptedToken(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(TOKEN_PREFIX);
}

export function encryptToken(plain: string): string {
  return TOKEN_PREFIX + encryptJson(plain);
}

/** Throws if the key is wrong or the value was tampered with. */
export function decryptToken(stored: string): string {
  if (!isEncryptedToken(stored)) return stored;
  const value = decryptJson<unknown>(stored.slice(TOKEN_PREFIX.length));
  if (typeof value !== "string") throw new Error("Decrypted token is not a string");
  return value;
}
