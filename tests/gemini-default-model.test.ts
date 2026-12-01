// Run with: npm test
//
// The Gemini text provider's built-in default model (used when neither
// Settings → AI Provider nor GEMINI_MODEL names one). gemini-2.5-flash was
// retired by Google for new keys ("no longer available to new users"), so a
// blank model must not fall back to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiProvider } from "@/lib/content-pipeline/providers/gemini";

test("the Gemini default model is not the retired gemini-2.5-flash", () => {
  const saved = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  try {
    const model = createGeminiProvider(null).model;
    assert.notEqual(model, "gemini-2.5-flash");
    assert.equal(model, "gemini-3.5-flash-lite");
  } finally {
    if (saved !== undefined) process.env.GEMINI_MODEL = saved;
  }
});

test("an explicit model still wins over the default", () => {
  assert.equal(createGeminiProvider(null, "gemini-3.8-flash").model, "gemini-3.8-flash");
});
