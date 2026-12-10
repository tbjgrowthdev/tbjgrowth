import { prisma } from "@/lib/prisma";
import { retrieveApprovedSources } from "@/lib/rag/retrieve";
import { buildBrandContextBlock } from "@/lib/brand-kb/context";
import { loadRawPricing } from "@/lib/pricing/data";
import { buildPublicPricing, type PublicPricing } from "@/lib/pricing/public";
import { getLocaleByCode } from "@/lib/i18n";
import type { ChatGrounding } from "./prompt";
import type { KnowledgeHit } from "./knowledge";

// What the chat model is allowed to know: approved site content relevant to
// the question (lib/rag/retrieve.ts), the published pricing, the brand
// knowledge base and the public contact details. Nothing else.

const MAX_PRICING_CHARS = 1500;
const SOURCE_LIMIT = 5;

/** The site sells in GBP, BDT and USD (lib/pricing/currencies.ts); the Gulf market sees USD. */
export function currencyForLocale(localeCode: string): string {
  const market = getLocaleByCode(localeCode)?.market;
  if (market === "bangladesh") return "BDT";
  if (market === "gulf") return "USD";
  return "GBP";
}

export function summarizePricing(pricing: PublicPricing, preferred: string): string {
  if (!pricing.hasContent || pricing.packages.length === 0 || pricing.currencies.length === 0) return "";
  const enabled = pricing.currencies.map((c) => c.code as string);
  const currency = enabled.includes(preferred) ? preferred : enabled[0];

  const lines: string[] = [];
  for (const p of pricing.packages) {
    const price = p.prices.find((x) => x.code === currency);
    if (!price) continue;
    const setup = price.setup ? `, setup ${price.setup}` : "";
    const features = p.features.slice(0, 4).map((f) => f.text || f.label).filter(Boolean).join("; ");
    lines.push(`- ${p.name} — ${price.monthly}/month${setup}${p.tagline ? ` (${p.tagline})` : ""}${features ? `: ${features}` : ""}`);
  }
  let out = "";
  for (const line of lines) {
    if ((out + line + "\n").length > MAX_PRICING_CHARS) break;
    out += line + "\n";
  }
  return out.trim();
}

function whatsappLink(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/[^\d]/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

/** `knowledge`: the admin-taught answers already found for this question (lib/chatbot/knowledge.ts). */
export async function gatherChatGrounding(query: string, localeCode: string, extraInstructions: string | null, knowledge: KnowledgeHit[] = []): Promise<ChatGrounding> {
  const [sources, brandBlock, raw, settings] = await Promise.all([
    retrieveApprovedSources(query, SOURCE_LIMIT).catch(() => []),
    buildBrandContextBlock().catch(() => ""),
    loadRawPricing().catch(() => null),
    prisma.siteSetting.findFirst().catch(() => null),
  ]);

  let pricingSummary = "";
  if (raw) {
    try {
      pricingSummary = summarizePricing(buildPublicPricing(raw), currencyForLocale(localeCode));
    } catch {
      pricingSummary = "";
    }
  }

  return {
    brandBlock,
    sources: sources.map((s) => ({ title: s.title, url: s.url, excerpt: s.excerpt })),
    pricingSummary,
    contact: { phone: settings?.phone ?? null, email: settings?.email ?? null, whatsapp: whatsappLink(settings?.phone) },
    extraInstructions,
    knowledge: knowledge.map((k) => ({ question: k.question, answer: k.answer })),
  };
}
