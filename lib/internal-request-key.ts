import { getNextAuthSecret } from "@/lib/env";

// A key only this Worker can compute, for internal requests it makes to
// itself (middleware.ts -> /api/internal/redirects). HMAC-SHA256 of a fixed
// label under NEXTAUTH_SECRET, so no extra secret has to be configured.
// Edge-safe (Web Crypto).

export const INTERNAL_KEY_HEADER = "x-internal-key";

let cached: { secret: string; key: string } | null = null;

export async function internalRequestKey(): Promise<string> {
  const secret = getNextAuthSecret();
  if (cached?.secret === secret) return cached.key;
  const enc = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, enc.encode("tbj-internal-redirects-v1")));
  const key = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  cached = { secret, key };
  return key;
}

/** Constant-time comparison against the expected key. */
export async function isValidInternalKey(value: string | null): Promise<boolean> {
  if (!value) return false;
  const expected = await internalRequestKey();
  if (value.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= value.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
