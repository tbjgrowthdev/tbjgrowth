import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeJsonLd, parseStoredSchema, normalizeSchemaJsonInput } from "@/lib/json-ld";

const BREAKOUT = '</script><script>alert(1)</script>';
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

test("serializeJsonLd never emits a tag-closing sequence", () => {
  const out = serializeJsonLd({ "@type": "Article", headline: BREAKOUT, note: `a & b <!-- c --> ${LS}${PS}` });
  assert.doesNotMatch(out, /</);
  assert.doesNotMatch(out, />/);
  assert.doesNotMatch(out, /&/);
  assert.equal(out.includes(LS) || out.includes(PS), false);
});

test("serializeJsonLd keeps the same data", () => {
  const value = { "@type": "Article", headline: BREAKOUT, note: `a & b ${LS}${PS}`, n: 3, list: [1, "x"] };
  assert.deepEqual(JSON.parse(serializeJsonLd(value)), value);
});

test("parseStoredSchema accepts objects and lists of objects", () => {
  assert.deepEqual(parseStoredSchema('{"@type":"Article"}'), { "@type": "Article" });
  assert.deepEqual(parseStoredSchema('[{"@type":"A"},{"@type":"B"}]'), [{ "@type": "A" }, { "@type": "B" }]);
});

test("parseStoredSchema rejects anything that isn't JSON objects", () => {
  for (const bad of [null, undefined, "", "   ", "{not json", "42", '"text"', "null", "[]", "[1,2]", `${BREAKOUT}`]) {
    assert.equal(parseStoredSchema(bad as string | null | undefined), null, String(bad));
  }
});

test("a stored breakout value comes out escaped", () => {
  const stored = JSON.stringify({ "@type": "Article", headline: BREAKOUT });
  const out = serializeJsonLd(parseStoredSchema(stored));
  assert.doesNotMatch(out, /<\/script/i);
  assert.equal((JSON.parse(out) as { headline: string }).headline, BREAKOUT);
});

test("normalizeSchemaJsonInput: undefined leaves the field alone, empty clears it", () => {
  assert.deepEqual(normalizeSchemaJsonInput(undefined), { ok: true, value: undefined });
  assert.deepEqual(normalizeSchemaJsonInput(null), { ok: true, value: null });
  assert.deepEqual(normalizeSchemaJsonInput("  "), { ok: true, value: null });
});

test("normalizeSchemaJsonInput stores formatted JSON", () => {
  const r = normalizeSchemaJsonInput('{"@type":"Article","headline":"Hi"}');
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(JSON.parse(r.value as string), { "@type": "Article", headline: "Hi" });
});

test("normalizeSchemaJsonInput rejects bad input", () => {
  for (const bad of ["{not json", "42", '"x"', "[]", "[1]", `<script>alert(1)</script>`, 42, {}, "x".repeat(20_001)]) {
    assert.equal(normalizeSchemaJsonInput(bad).ok, false, String(bad).slice(0, 40));
  }
});

// Regression guard: JSON-LD may only reach a page through components/JsonLd.tsx
// or components/SchemaRenderer.tsx (both use serializeJsonLd). A new raw
// <script type="application/ld+json"> anywhere else, or stored schemaJson
// printed as HTML, would reopen the stored-XSS hole.
test("no page writes JSON-LD or stored schemaJson as raw HTML", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const allowed = new Set([join("components", "JsonLd.tsx"), join("components", "SchemaRenderer.tsx")]);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "node_modules" && name !== "generated") walk(path);
      } else if (/\.(tsx|ts)$/.test(name) && !allowed.has(path)) {
        const src = readFileSync(path, "utf8");
        if (/application\/ld\+json/.test(src) || /__html:\s*[\w.?]*schemaJson/.test(src)) offenders.push(path);
      }
    }
  };
  walk("app");
  walk("components");
  assert.deepEqual(offenders, []);
});
