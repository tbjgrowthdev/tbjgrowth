// Pure helpers for the website chat widget (components/Chatbot). No React,
// no DOM — unit-tested in tests/chatbot-client-utils.test.ts.

export type ChatTextPart = { type: "text"; value: string } | { type: "link"; href: string; label: string };

const DEFAULT_SITE_ORIGIN = process.env.NEXT_PUBLIC_BASE_URL || "https://tbjgrowthtech.com";
const TRAILING_PUNCTUATION = /[.,;:!?)\]'"]+$/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits chat text into plain text and the only links a chat message may
 * carry: site-relative paths ("/pricing"), the site's own absolute URLs
 * (rendered as paths), tel: numbers and https://wa.me/ links. Everything
 * else — other sites, javascript:, HTML — stays inert text; the widget
 * renders text nodes only, never HTML.
 */
export function linkifyChatText(text: string, siteOrigin: string = DEFAULT_SITE_ORIGIN): ChatTextPart[] {
  const origin = siteOrigin.replace(/\/+$/, "");
  const pattern = new RegExp(
    [
      `(${escapeRegExp(origin)}(?:/[^\\s<>"']*)?)`, // 1: the site's own absolute URL
      `(https://wa\\.me/\\d+(?:\\?[^\\s<>"']*)?)`, // 2: WhatsApp
      `(tel:\\+?\\d[\\d-]{2,})`, // 3: phone
      `((?:^|(?<=[\\s(]))/[A-Za-z0-9][A-Za-z0-9\\-_/#?=&.%]*)`, // 4: site path, only at a word start
    ].join("|"),
    "g",
  );

  const parts: ChatTextPart[] = [];
  let last = 0;
  const pushText = (value: string) => {
    if (!value) return;
    const prev = parts[parts.length - 1];
    if (prev?.type === "text") prev.value += value;
    else parts.push({ type: "text", value });
  };

  for (const match of text.matchAll(pattern)) {
    let raw = match[0];
    const start = match.index ?? 0;
    const trailing = raw.match(TRAILING_PUNCTUATION)?.[0] ?? "";
    raw = raw.slice(0, raw.length - trailing.length);
    if (!raw || raw === origin + "/") {
      continue;
    }
    pushText(text.slice(last, start));
    let href = raw;
    if (match[1]) href = raw.slice(origin.length) || "/";
    parts.push({ type: "link", href, label: raw });
    last = start + raw.length;
  }
  pushText(text.slice(last));
  return parts;
}

type Mergeable = { id: string; createdAt: string; content?: string; role?: string; pending?: boolean };

/**
 * Adds polled messages to the list: no duplicates by id, oldest first. An
 * optimistic local message (pending) is dropped once the server returns the
 * same visitor text, so a sent message never shows twice.
 */
export function mergeMessages<T extends Mergeable>(existing: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) {
    byId.set(m.id, m);
    for (const [id, old] of byId) {
      if (old.pending && id !== m.id && old.role === m.role && old.content === m.content) byId.delete(id);
    }
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The offline email's "?chat=<id>.<token>" parameter. */
export function parseResumeParam(value: string | null | undefined): { id: string; token: string } | null {
  if (!value || value.length > 160) return null;
  const pieces = value.split(".");
  if (pieces.length !== 2) return null;
  const [id, token] = pieces;
  if (!/^[A-Za-z0-9]{1,40}$/.test(id) || !/^[A-Za-z0-9_-]{1,100}$/.test(token)) return null;
  return { id, token };
}

/**
 * How long the widget waits before its next poll. Fast while something is
 * happening or the visitor is waiting for the team; slower once the chat has
 * been idle, so an open-but-forgotten tab (or several visitors behind one
 * office IP) doesn't hammer the server or hit the per-IP poll limit.
 */
export function pollDelay(idleMs: number, waitingForTeam: boolean): number {
  const minute = 60_000;
  if (waitingForTeam) return idleMs < 10 * minute ? 4000 : 15_000;
  if (idleMs < 2 * minute) return 4000;
  if (idleMs < 10 * minute) return 15_000;
  return 30_000;
}
