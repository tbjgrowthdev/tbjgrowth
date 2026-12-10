// Run with: npm test
//
// lib/chatbot/context.ts's pure parts: which currency a visitor sees, and the
// compact pricing summary the model is grounded on.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { PublicPricing } from "@/lib/pricing/public";

mock.module("@/lib/prisma", { namedExports: { prisma: {} }, defaultExport: {} });
const { summarizePricing, currencyForLocale } = await import("@/lib/chatbot/context");

const line = (code: "GBP" | "BDT" | "USD", monthly: string, setup: string | null = null) => ({ code, label: code, monthly, monthlyValue: 1, setup, setupValue: null, adCap: null, adCapValue: null });
const pricing = {
  hasContent: true,
  currencies: [
    { code: "BDT", label: "BDT", symbol: "৳" },
    { code: "GBP", label: "GBP", symbol: "£" },
  ],
  packages: [
    { slug: "starter", number: "01", name: "Starter", tagline: "Get found", description: "", isMostPopular: false, stages: [], prices: [line("GBP", "£499", "£200"), line("BDT", "৳45,000")], features: [{ label: "SEO", text: "Local SEO" }], notIncluded: "", moveUpTitle: "", moveUpText: "", ctaLabel: "", ctaLink: "" },
  ],
} as unknown as PublicPricing;

test("currency follows the visitor's market", () => {
  assert.equal(currencyForLocale("en-GB"), "GBP");
  assert.equal(currencyForLocale("bn-BD"), "BDT");
  assert.equal(currencyForLocale("en-BD"), "BDT");
  assert.equal(currencyForLocale("ar-AE"), "USD");
  assert.equal(currencyForLocale("nope"), "GBP");
});

test("summary lists packages in the chosen currency", () => {
  const s = summarizePricing(pricing, "GBP");
  assert.match(s, /Starter/);
  assert.match(s, /£499\/month/);
  assert.match(s, /setup £200/);
  assert.match(s, /Local SEO/);
  assert.doesNotMatch(s, /৳/);
});

test("falls back to the first enabled currency when the market's is off", () => {
  const s = summarizePricing(pricing, "USD");
  assert.match(s, /৳45,000\/month/);
});

test("empty pricing gives an empty summary and the summary is capped", () => {
  assert.equal(summarizePricing({ ...pricing, hasContent: false, packages: [] } as PublicPricing, "GBP"), "");
  const many = { ...pricing, packages: Array.from({ length: 50 }, () => pricing.packages[0]) } as PublicPricing;
  assert.ok(summarizePricing(many, "GBP").length <= 1500);
});
