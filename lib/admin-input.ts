import { z } from "zod";

// Zod schemas for admin Server Actions that used to take `data: any` and pass
// it to Prisma as-is. A Server Action can be called with any payload, not just
// what its form sends, so without this a caller could set columns the form
// never shows (id, createdAt, ...), store `javascript:` URLs, or save
// arbitrarily large text.
//
// Every schema uses Zod's default "strip" mode: keys that aren't listed are
// dropped, not stored. Listed keys are type-, length- and format-checked.

export const LIMITS = {
  short: 300, // titles, names, labels
  medium: 2_000, // descriptions, meta text
  url: 2_048,
  json: 50_000, // JSON-in-a-text-column fields
  richText: 500_000, // long-form HTML bodies
  robotsTxt: 20_000,
} as const;

const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

/** True for an absolute http(s) URL or a site-relative path ("/img/x.png"). */
export function isSafeUrlOrPath(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//") && !/[\s\\]/.test(value);
  try {
    const url = new URL(value);
    return SAFE_PROTOCOLS.has(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** True for an absolute https URL with a real hostname (outbound calls). */
export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

const text = (max: number) => z.string().max(max, `Must be at most ${max} characters`);
// Must be a string (Prisma needs a value), but may be empty, as before.
const requiredText = (max: number) => text(max);
const optionalText = (max: number) => text(max).nullish();

/** Optional URL field: empty string or null clears it; anything else must be http(s) or a "/path". */
const optionalUrl = () =>
  text(LIMITS.url)
    .trim()
    .refine((v) => v === "" || isSafeUrlOrPath(v), "Must be an http(s) URL or a path starting with /")
    .nullish();

/** A text column that holds JSON: empty/null allowed, otherwise must parse. */
const optionalJsonText = (max: number = LIMITS.json) =>
  text(max)
    .refine((v) => {
      if (v.trim() === "") return true;
      try {
        JSON.parse(v);
        return true;
      } catch {
        return false;
      }
    }, "Must be valid JSON")
    .nullish();

// Numeric form inputs sometimes arrive as strings ("3"); those are converted.
const intField = (min: number, max: number) =>
  z.preprocess((v) => (typeof v === "string" && /^-?\d+$/.test(v.trim()) ? Number(v) : v), z.number().int().min(min).max(max));
const order = () => intField(-100_000, 100_000);

// Avatar is "an image URL or initials", so short non-URL text is allowed too.
const avatar = () =>
  text(LIMITS.url)
    .trim()
    .refine((v) => v === "" || v.length <= 4 || isSafeUrlOrPath(v), "Must be an image URL, a /path, or initials")
    .nullish();

export const faqInput = z.object({
  question: requiredText(LIMITS.medium),
  answer: requiredText(LIMITS.richText),
  order: order().optional(),
});

export const partnerInput = z.object({
  name: requiredText(LIMITS.short),
  logoUrl: optionalUrl(),
  order: order().optional(),
});

export const systemInput = z.object({
  title: requiredText(LIMITS.short),
  subtitle: optionalText(LIMITS.short),
  description: requiredText(LIMITS.medium * 5),
  iconName: requiredText(100),
  previewIcon: optionalText(100),
  features: optionalJsonText(),
  status: optionalText(100),
  progress: intField(0, 100).optional(),
  tagline: optionalText(LIMITS.short),
  gradient: optionalText(200),
  quarterly: optionalText(100),
  availability: optionalText(100),
  shapeName: optionalText(100),
  order: order().optional(),
});

export const testimonialInput = z.object({
  clientName: requiredText(LIMITS.short),
  role: optionalText(LIMITS.short),
  company: optionalText(LIMITS.short),
  industry: optionalText(LIMITS.short),
  avatar: avatar(),
  rating: intField(1, 5).optional(),
  quote: requiredText(LIMITS.medium * 5),
  metrics: optionalJsonText(),
  gradient: optionalText(200),
  order: order().optional(),
});

/** SEO fields shared by services (and the same shape on posts/pages/cases). */
const seoFields = {
  metaTitle: optionalText(LIMITS.short),
  metaDescription: optionalText(LIMITS.medium),
  focusKeyword: optionalText(LIMITS.short),
  secondaryKeywords: optionalJsonText(LIMITS.medium * 5),
  canonicalUrl: optionalUrl(),
  // schemaJson is checked separately by lib/json-ld.ts's normalizeSchemaJsonInput.
  schemaJson: z.string().max(LIMITS.json).nullish(),
  ogImage: optionalUrl(),
  twitterCard: optionalText(50),
  isIndexable: z.boolean().optional(),
  allowFollow: z.boolean().optional(),
  maxSnippet: intField(-1, 100_000).optional(),
  maxImagePreview: z.enum(["none", "standard", "large"]).optional(),
  maxVideoPreview: intField(-1, 100_000).optional(),
  ogTitle: optionalText(LIMITS.short),
  ogDescription: optionalText(LIMITS.medium),
  twitterTitle: optionalText(LIMITS.short),
  twitterDescription: optionalText(LIMITS.medium),
  twitterImage: optionalUrl(),
};

export const serviceInput = z.object({
  title: requiredText(LIMITS.short),
  slug: optionalText(LIMITS.short),
  subtitle: optionalText(LIMITS.short),
  description: requiredText(LIMITS.medium * 5),
  detailTitle: optionalText(LIMITS.short),
  detailIntro: optionalText(LIMITS.medium * 5),
  content: optionalText(LIMITS.richText),
  iconName: requiredText(100),
  features: optionalJsonText(),
  process: optionalJsonText(),
  deliverables: optionalJsonText(),
  statValue: optionalText(100),
  statLabel: optionalText(LIMITS.short),
  gradient: optionalText(200),
  order: order().optional(),
  ...seoFields,
});

export const siteSettingsInput = z.object({
  phone: optionalText(100),
  email: z.union([z.literal(""), z.email().max(320)]).nullish(),
  address: optionalText(LIMITS.medium),
  facebookUrl: optionalUrl(),
  twitterUrl: optionalUrl(),
  linkedinUrl: optionalUrl(),
  instagramUrl: optionalUrl(),
  youtubeUrl: optionalUrl(),
  behanceUrl: optionalUrl(),
  dribbbleUrl: optionalUrl(),
  gbpName: optionalText(LIMITS.short),
  gbpAddress: optionalText(LIMITS.medium),
  gbpPhone: optionalText(100),
  gbpWebsite: optionalUrl(),
  robotsTxt: optionalText(LIMITS.robotsTxt),
  defaultOgImage: optionalUrl(),
  indexNowEnabled: z.boolean().optional(),
  indexNowKey: optionalText(128),
  usdPerGbp: z.number().positive().max(1_000_000).nullish(),
  bdtPerGbp: z.number().positive().max(1_000_000).nullish(),
  headingFont: optionalText(100),
  bodyFont: optionalText(100),
  headingFontBn: optionalText(100),
  bodyFontBn: optionalText(100),
  newsletterAutoSend: z.boolean().optional(),
});

export type InputResult<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Validates a Server Action payload. `partial` for updates (only the keys
 * sent are checked and written). Unknown keys are dropped.
 */
export function parseAdminInput<S extends z.ZodObject>(
  schema: S,
  raw: unknown,
  options: { partial?: boolean } = {},
): InputResult<z.infer<S>> {
  const result = (options.partial ? schema.partial() : schema).safeParse(raw);
  if (result.success) return { ok: true, data: result.data as z.infer<S> };
  const issue = result.error.issues[0];
  const field = issue?.path.join(".");
  return { ok: false, error: field ? `${field}: ${issue.message}` : issue?.message || "Invalid input" };
}

/**
 * Posts, pages, case studies and locations already copy named fields into
 * Prisma one by one (no mass assignment), so this only checks the fields that
 * matter for safety and size; other keys pass through to the action's own
 * handling.
 */
export const contentInput = z.looseObject({
  title: optionalText(LIMITS.short),
  slug: optionalText(LIMITS.short),
  excerpt: optionalText(LIMITS.medium * 2),
  content: optionalText(LIMITS.richText),
  results: optionalText(LIMITS.richText),
  clientName: optionalText(LIMITS.short),
  industry: optionalText(LIMITS.short),
  serviceType: optionalText(LIMITS.short),
  featuredImage: optionalUrl(),
  featuredImageAlt: optionalText(LIMITS.medium),
  websiteUrl: optionalUrl(),
  changeSummary: optionalText(LIMITS.medium),
  ...seoFields,
  // Posts send secondaryKeywords as a list; services as JSON text.
  secondaryKeywords: z.union([z.array(text(LIMITS.short)).max(100), text(LIMITS.medium * 5)]).nullish(),
});

/** Checks a content payload; returns an error message, or null when it's fine. */
export function contentInputError(raw: unknown, options: { partial?: boolean } = {}): string | null {
  const result = parseAdminInput(contentInput, raw, options);
  return result.ok ? null : result.error;
}
