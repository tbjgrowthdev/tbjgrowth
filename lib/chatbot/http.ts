import { z } from "zod";
import { getLocaleByCode } from "@/lib/i18n";
import { isCrossSiteRequest } from "@/lib/rate-limit";
import { getNextAuthSecret } from "@/lib/env";
import { requestIp, visitorKeyFor } from "./visitor-key";

// Shared request plumbing for the public chat routes (app/api/chat/*).

export const MAX_BODY_BYTES = 8 * 1024;

export const idSchema = z.string().trim().min(1).max(40);
export const tokenSchema = z.string().trim().min(1).max(100);
export const localeSchema = z.string().refine((v) => getLocaleByCode(v) !== null, "unknown locale");
export const pagePathSchema = z.string().trim().max(300).regex(/^\//);

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Parses a small same-site JSON body, or returns the error Response to send. */
export async function readJsonBody(req: Request): Promise<{ body: unknown } | { error: Response }> {
  if (isCrossSiteRequest(req)) return { error: json({ error: "forbidden" }, 403) };
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return { error: json({ error: "too_large" }, 413) };
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return { error: json({ error: "too_large" }, 413) };
    return { body: JSON.parse(text) };
  } catch {
    return { error: json({ error: "bad_request" }, 400) };
  }
}

/** The per-visitor limit key for this request (a daily-rotating hash, never the IP). */
export function requestVisitorKey(req: Request): Promise<string | null> {
  return visitorKeyFor(requestIp(req.headers), new Date(), getNextAuthSecret());
}
