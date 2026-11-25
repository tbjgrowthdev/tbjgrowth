// The stored format of an encrypted Google OAuth token, shared by the app
// (lib/google-token-crypto.ts) and scripts/encrypt-google-tokens.mjs:
//
//   "enc:v1:" + "<iv>:<authTag>:<ciphertext>" (each base64, AES-256-GCM,
//   the JSON-encoded token string as plaintext)
//
// The inner part is exactly lib/integrations/crypto.ts's encryptJson output,
// under the same INTEGRATION_ENCRYPTION_KEY. Anything without the prefix is a
// token stored before encryption existed (plaintext).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const TOKEN_PREFIX = "enc:v1:";

export function keyFromBase64(raw) {
  if (!raw) throw new Error("INTEGRATION_ENCRYPTION_KEY is not set");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("INTEGRATION_ENCRYPTION_KEY must decode to exactly 32 bytes (base64-encoded)");
  return key;
}

export function isEncryptedToken(value) {
  return typeof value === "string" && value.startsWith(TOKEN_PREFIX);
}

export function encryptTokenWithKey(plain, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TOKEN_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptTokenWithKey(stored, key) {
  if (!isEncryptedToken(stored)) return stored;
  const [ivB64, tagB64, dataB64] = stored.slice(TOKEN_PREFIX.length).split(":");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("Malformed encrypted token");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  const value = JSON.parse(plain);
  if (typeof value !== "string") throw new Error("Decrypted token is not a string");
  return value;
}
