// JSON-LD helpers. Every <script type="application/ld+json"> on the site must
// get its text from serializeJsonLd(): the browser's HTML parser ends a
// <script> element at the first "</script" no matter what the script's type
// is, and plain JSON.stringify leaves "<" alone. A post title or a stored
// schemaJson value containing "</script><script>…" would otherwise break out
// of the tag and run as JavaScript for every visitor (the CSP allows
// 'unsafe-inline' scripts, so it would not stop this).

export type JsonLdValue = Record<string, unknown> | Record<string, unknown>[];

// Same limit the case-study import already applies to schemaJson.
export const MAX_SCHEMA_JSON_LENGTH = 20_000;

/**
 * JSON.stringify, then escape the characters that matter to the HTML parser
 * ("<", ">", "&") and the two line separators that older JS engines treat as
 * line breaks. "<" etc. are ordinary JSON escapes, so search engines
 * read exactly the same data.
 */
// Built from char codes so the source file stays plain ASCII.
const LINE_SEPARATOR = new RegExp(String.fromCharCode(0x2028), "g");
const PARAGRAPH_SEPARATOR = new RegExp(String.fromCharCode(0x2029), "g");

export function serializeJsonLd(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(LINE_SEPARATOR, "\\u2028")
    .replace(PARAGRAPH_SEPARATOR, "\\u2029");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asJsonLdValue(parsed: unknown): JsonLdValue | null {
  if (isPlainObject(parsed)) return parsed;
  if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isPlainObject)) return parsed;
  return null;
}

/**
 * Parses a stored schemaJson override for rendering. Returns null for empty,
 * malformed or non-object values, so the caller falls back to the
 * auto-generated schema rather than printing whatever text is stored.
 */
export function parseStoredSchema(text: string | null | undefined): JsonLdValue | null {
  if (!text || !text.trim()) return null;
  try {
    return asJsonLdValue(JSON.parse(text));
  } catch {
    return null;
  }
}

export type SchemaJsonInputResult =
  | { ok: true; value: string | null | undefined }
  | { ok: false; error: string };

/**
 * Validates a schemaJson value on save. undefined means the field wasn't sent
 * (stays undefined, so Prisma leaves the column alone); empty means "no
 * override" (null).
 * Anything else must be a JSON object, or a list of objects, within the size
 * limit. The value is stored re-formatted from the parsed data, so it is
 * always well-formed JSON.
 */
export function normalizeSchemaJsonInput(raw: unknown): SchemaJsonInputResult {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "Schema must be JSON text" };
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  if (text.length > MAX_SCHEMA_JSON_LENGTH) {
    return { ok: false, error: `Schema is too long (limit ${MAX_SCHEMA_JSON_LENGTH} characters)` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "Schema is not valid JSON" };
  }
  const value = asJsonLdValue(parsed);
  if (!value) return { ok: false, error: "Schema must be a JSON object or a list of objects" };
  return { ok: true, value: JSON.stringify(value, null, 2) };
}
