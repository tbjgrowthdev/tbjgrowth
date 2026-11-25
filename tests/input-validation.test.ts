import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseAdminInput,
  faqInput,
  serviceInput,
  siteSettingsInput,
  testimonialInput,
  contentInputError,
  isSafeUrlOrPath,
} from "@/lib/admin-input";
import { normalizeNotFoundPath, clampHeader, MAX_NOT_FOUND_PATH_LENGTH } from "@/lib/not-found-log";
import { outboundUrlError } from "@/lib/outbound-url";

test("unknown keys are dropped (no mass assignment of id/createdAt)", () => {
  const r = parseAdminInput(faqInput, { question: "Q", answer: "A", order: 1, id: "evil", createdAt: "2000-01-01" });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(Object.keys(r.data).sort(), ["answer", "order", "question"]);
});

test("numeric strings from form inputs are accepted", () => {
  const r = parseAdminInput(testimonialInput, { clientName: "A", quote: "B", rating: "5", order: "2" });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.data.rating, 5);
});

test("URL fields reject javascript:, data: and protocol-relative URLs", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.com/x", "ftp://x.com", "not a url"]) {
    assert.equal(parseAdminInput(serviceInput, { ogImage: bad }, { partial: true }).ok, false, bad);
    assert.equal(isSafeUrlOrPath(bad), false, bad);
  }
  for (const good of ["https://res.cloudinary.com/a.png", "/og.png", ""]) {
    assert.equal(parseAdminInput(serviceInput, { ogImage: good }, { partial: true }).ok, true, good);
  }
});

test("JSON text fields must parse; lengths are bounded", () => {
  assert.equal(parseAdminInput(serviceInput, { features: '["a"]' }, { partial: true }).ok, true);
  assert.equal(parseAdminInput(serviceInput, { features: "[oops" }, { partial: true }).ok, false);
  assert.equal(parseAdminInput(serviceInput, { title: "x".repeat(301) }, { partial: true }).ok, false);
  assert.equal(parseAdminInput(siteSettingsInput, { robotsTxt: "x".repeat(20_001) }, { partial: true }).ok, false);
  assert.equal(parseAdminInput(siteSettingsInput, { facebookUrl: "javascript:alert(1)" }, { partial: true }).ok, false);
  assert.equal(parseAdminInput(siteSettingsInput, { email: "" }, { partial: true }).ok, true);
});

test("content payloads: URLs checked, other keys pass through", () => {
  assert.equal(
    contentInputError({ title: "T", featuredImage: "javascript:x", categoryIds: ["a"] }),
    "featuredImage: Must be an http(s) URL or a path starting with /",
  );
  assert.equal(contentInputError({ title: "T", featuredImage: "/a.png", secondaryKeywords: '["k"]', blocks: [] }), null);
  assert.equal(contentInputError({ secondaryKeywords: ["a", "b"] }, { partial: true }), null);
});

test("404 logger path validation", () => {
  assert.equal(normalizeNotFoundPath("/missing-page"), "/missing-page");
  assert.equal(normalizeNotFoundPath("/a?b=c#d"), "/a");
  const bad: unknown[] = [42, null, {}, "", "relative", "//evil.com", "/x".repeat(MAX_NOT_FOUND_PATH_LENGTH), "/a\u0000b", "/_next/static/x.js", "/api/x"];
  for (const value of bad) {
    assert.equal(normalizeNotFoundPath(value), null, String(value).slice(0, 30));
  }
  assert.equal(clampHeader("a\u0000b\u0001c"), "abc");
  assert.equal(clampHeader("x".repeat(2000))?.length, 512);
  assert.equal(clampHeader(""), null);
});

test("outbound URLs: https and public hosts only", () => {
  assert.equal(outboundUrlError("https://hooks.example.com/x"), null);
  const bad = [
    "http://hooks.example.com",
    "https://localhost/x",
    "https://127.0.0.1/",
    "https://10.0.0.5/",
    "https://192.168.1.1",
    "https://169.254.169.254/latest",
    "https://[::1]/",
    "https://user:pw@example.com",
    "https://printer.local",
    "https://intranet",
    "https://2130706433/",
    "javascript:alert(1)",
    "",
  ];
  for (const value of bad) assert.notEqual(outboundUrlError(value), null, value);
});
