// The key the website chat's per-visitor daily limits count by
// (lib/chatbot/limits.ts): HMAC-SHA256(secret, IP + UTC day), cut to 22
// base64url chars. It is stable for one visitor for one day, changes every
// day, and can't be turned back into the IP without the server secret — so
// the chat can stop one visitor from burning the whole day's AI budget or
// flooding the lead inbox without ever storing an IP address. Edge-safe
// (Web Crypto only).

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function visitorKeyFor(ip: string | null | undefined, now: Date, secret: string): Promise<string | null> {
  if (!ip) return null;
  const day = now.toISOString().slice(0, 10);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`chat-visitor|${day}|${ip}`)));
  return base64url(mac).slice(0, 22);
}

/** The client IP Cloudflare reports, else the first X-Forwarded-For hop (local dev / other proxies). */
export function requestIp(headers: Headers): string | null {
  return headers.get("cf-connecting-ip") || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}
