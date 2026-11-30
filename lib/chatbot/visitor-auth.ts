import { prisma } from "@/lib/prisma";

// A chat's visitorToken is the visitor's only credential: the widget keeps
// {id, token} in sessionStorage (and the offline email's resume link carries
// it). Every visitor API call needs both, so a guessed or leaked id alone
// reads nothing. A wrong token behaves exactly like an unknown id.

export function newVisitorToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Constant-time string compare (no early exit on the first differing char). */
export function tokensMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function loadVisitorConversation(id: string | null | undefined, token: string | null | undefined) {
  if (!id || !token || id.length > 40 || token.length > 100) return null;
  const conversation = await prisma.chatConversation.findUnique({ where: { id } });
  if (!conversation || !tokensMatch(conversation.visitorToken, token)) return null;
  return conversation;
}
