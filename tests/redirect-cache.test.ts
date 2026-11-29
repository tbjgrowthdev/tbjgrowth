// Run with: npm test
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.NEXTAUTH_SECRET ??= "test-secret-for-redirect-cache";

const { getRedirectMap, invalidateRedirectCache } = await import("../lib/redirect-cache");
const { INTERNAL_KEY_HEADER, internalRequestKey } = await import("../lib/internal-request-key");

beforeEach(() => invalidateRedirectCache());

test("loads the redirect map through the given fetcher with the internal key", async () => {
  const calls: { url: string; key: string | null }[] = [];
  const fetcher = async (input: URL | string, init?: RequestInit) => {
    calls.push({ url: String(input), key: new Headers(init?.headers).get(INTERNAL_KEY_HEADER) });
    return Response.json([{ source: "/old", destination: "/new", statusCode: 301 }]);
  };
  const map = await getRedirectMap("https://tbjgrowthtech.com/old?x=1", fetcher);
  assert.deepEqual(map.get("/old"), { destination: "/new", statusCode: 301 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://tbjgrowthtech.com/api/internal/redirects");
  assert.equal(calls[0].key, await internalRequestKey());
});

test("a failed lookup (e.g. Cloudflare 522) falls back to an empty map instead of throwing", async () => {
  const fetcher = async () => new Response(null, { status: 522 });
  const map = await getRedirectMap("https://tbjgrowthtech.com/x", fetcher);
  assert.equal(map.size, 0);
});
