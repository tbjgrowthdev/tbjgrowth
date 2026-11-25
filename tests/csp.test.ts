import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPublicCsp, buildStrictCsp, usesStrictCsp, generateNonce, strictCspMode } from "@/lib/csp";

test("strict policy: nonce + strict-dynamic, no unsafe-inline for scripts", () => {
  const csp = buildStrictCsp("abc123");
  const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src "))!;
  assert.match(scriptSrc, /'nonce-abc123'/);
  assert.match(scriptSrc, /'strict-dynamic'/);
  assert.doesNotMatch(scriptSrc, /unsafe-inline/);
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
});

test("public policy blocks inline event handlers and framing", () => {
  const csp = buildPublicCsp();
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test("strict areas", () => {
  for (const p of ["/admin", "/admin/seo", "/login", "/portal", "/portal/files"]) assert.equal(usesStrictCsp(p), true, p);
  for (const p of ["/", "/administrator", "/blog/x", "/loginx", "/portalx", "/en-bd/admin"]) assert.equal(usesStrictCsp(p), false, p);
});

test("nonces are random 128-bit base64", () => {
  const a = generateNonce();
  assert.notEqual(a, generateNonce());
  assert.equal(Buffer.from(a, "base64").length, 16);
});

test("CSP_STRICT_MODE defaults to enforce", () => {
  delete process.env.CSP_STRICT_MODE;
  assert.equal(strictCspMode(), "enforce");
  process.env.CSP_STRICT_MODE = "report-only";
  assert.equal(strictCspMode(), "report-only");
  process.env.CSP_STRICT_MODE = "garbage";
  assert.equal(strictCspMode(), "enforce");
  delete process.env.CSP_STRICT_MODE;
});
