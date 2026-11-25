import { serializeJsonLd, type JsonLdValue } from "@/lib/json-ld";

type SchemaObject = Record<string, unknown>;

/**
 * Renders one or more schema.org objects as a single <script type="application/ld+json">.
 * Pass one object for a single entity, or an array to combine several into one
 * @graph (e.g. BreadcrumbList + the page's primary entity) under one shared @context.
 * Falsy items in an array are skipped, so callers can inline conditionals, e.g.
 * `schemas={[orgSchema, hasFaqs && faqPageSchema(faqs)]}`.
 */
export default function JsonLd({
  schema,
}: {
  schema: SchemaObject | null | false | undefined | (SchemaObject | null | false | undefined)[];
}) {
  const payload = Array.isArray(schema)
    ? (() => {
        const items = schema.filter((s): s is SchemaObject => Boolean(s));
        if (items.length === 0) return null;
        if (items.length === 1) return items[0];
        return {
          "@context": "https://schema.org",
          "@graph": items.map((item) => {
            const { ...rest } = item;
            delete rest["@context"];
            return rest;
          }),
        };
      })()
    : schema;

  if (!payload) return null;

  return <JsonLdScript value={payload} />;
}

/**
 * Renders an admin's stored schema override exactly as they shaped it (a list
 * stays a list), after lib/json-ld's parseStoredSchema has parsed it. The
 * stored text itself is never written into the page.
 */
export function StoredJsonLd({ schema }: { schema: JsonLdValue | null }) {
  if (!schema) return null;
  return <JsonLdScript value={schema} />;
}

function JsonLdScript({ value }: { value: unknown }) {
  return (
    <script
      type="application/ld+json"
      // serializeJsonLd escapes "<", so no value can close this <script> tag.
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(value) }}
    />
  );
}
