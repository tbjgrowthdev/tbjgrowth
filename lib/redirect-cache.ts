import { getCloudflareContext } from "@opennextjs/cloudflare";
import { INTERNAL_KEY_HEADER, internalRequestKey } from "@/lib/internal-request-key";

type Fetcher = (input: URL | string, init?: RequestInit) => Promise<Response>;

// On Cloudflare a Worker that fetch()es its own custom domain does not reach
// itself: the request goes to the zone origin, which doesn't exist, and fails
// with 522. So every DB redirect was silently skipped in production. The
// WORKER_SELF_REFERENCE service binding (wrangler.jsonc) calls this Worker
// directly. `next dev` / `next start` have no Cloudflare context and use the
// global fetch, which reaches the local server fine.
function selfFetch(): Fetcher {
  try {
    const binding = (getCloudflareContext().env as unknown as { WORKER_SELF_REFERENCE?: { fetch: Fetcher } })
      .WORKER_SELF_REFERENCE;
    if (binding) return (input, init) => binding.fetch(input, init);
  } catch {
    // No Cloudflare context.
  }
  return (input, init) => fetch(input, init);
}

type RedirectEntry = { destination: string | null; statusCode: number };

let cache: { map: Map<string, RedirectEntry>; expiresAt: number } | null = null;
const TTL_MS = 60_000;
// After a failed lookup, serve the previous map (or an empty one) for this
// long before trying again — otherwise every request retries the failing
// fetch and waits on it, which makes every page slow while it's failing.
const FAILURE_TTL_MS = 60_000;

// middleware.ts runs on the Edge runtime (Cloudflare's OpenNext adapter
// doesn't support Node.js middleware), so it can't use the Prisma/pg
// client directly here — fetch() is the one DB-adjacent primitive Edge
// middleware and Node both support, so this calls the Route Handler at
// /api/internal/redirects (a normal Node function) instead of querying
// Prisma in-process.
export async function getRedirectMap(requestUrl: string, fetcher: Fetcher = selfFetch()): Promise<Map<string, RedirectEntry>> {
  if (cache && cache.expiresAt > Date.now()) {
    return cache.map;
  }

  try {
    const res = await fetcher(new URL("/api/internal/redirects", requestUrl).toString(), {
      headers: { [INTERNAL_KEY_HEADER]: await internalRequestKey() },
    });
    if (!res.ok) throw new Error(`redirects fetch failed: ${res.status}`);
    const redirects: { source: string; destination: string | null; statusCode: number }[] = await res.json();
    const map = new Map(redirects.map((r) => [r.source, { destination: r.destination, statusCode: r.statusCode }]));
    cache = { map, expiresAt: Date.now() + TTL_MS };
    return map;
  } catch (error) {
    console.error("Failed to load redirects:", error);
    const fallback = cache?.map ?? new Map<string, RedirectEntry>();
    cache = { map: fallback, expiresAt: Date.now() + FAILURE_TTL_MS };
    return fallback;
  }
}

/** Called after admin create/delete/import so new redirects take effect immediately instead of waiting on TTL. */
export function invalidateRedirectCache() {
  cache = null;
}
