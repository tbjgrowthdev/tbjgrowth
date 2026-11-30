// Run with: npm test
//
// lib/chatbot/settings.ts: the single ChatbotSettings row ("global"), with
// safe defaults when an admin has never saved it (bot off until enabled).
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

let row: Record<string, unknown> | null = null;
const fakePrisma = {
  chatbotSettings: {
    async findUnique({ where }: { where: { id: string } }) {
      return where.id === "global" ? row : null;
    },
  },
};
mock.module("@/lib/prisma", { namedExports: { prisma: fakePrisma }, defaultExport: fakePrisma });

const { getChatbotSettings, DEFAULT_WELCOME } = await import("@/lib/chatbot/settings");

beforeEach(() => {
  row = null;
});

test("returns defaults when no row", async () => {
  const s = await getChatbotSettings();
  assert.equal(s.enabled, false);
  assert.equal(s.dailyMessageCap, 500);
  assert.equal(s.officeTimezone, "Asia/Dhaka");
  assert.deepEqual(s.officeDays, [0, 1, 2, 3, 4]);
  assert.equal(s.officeStart, "10:00");
  assert.equal(s.officeEnd, "18:00");
  assert.equal(s.handbackMinutes, 30);
  assert.equal(s.provider, null);
  assert.equal(s.model, null);
});

test("returns stored row", async () => {
  row = { id: "global", enabled: true, provider: "openai", model: "gpt-5-mini", welcomeEn: null, welcomeBn: null, welcomeAr: null, extraInstructions: "Be brief", dailyMessageCap: 50, officeTimezone: "Europe/London", officeDays: [1, 2], officeStart: "09:00", officeEnd: "17:00", handbackMinutes: 15 };
  const s = await getChatbotSettings();
  assert.equal(s.enabled, true);
  assert.equal(s.dailyMessageCap, 50);
  assert.equal(s.provider, "openai");
  assert.equal(s.officeTimezone, "Europe/London");
  assert.equal(s.handbackMinutes, 15);
});

test("welcomeFor falls back to the default per language", async () => {
  const { welcomeFor } = await import("@/lib/chatbot/settings");
  const s = await getChatbotSettings();
  assert.equal(welcomeFor(s, "bn"), DEFAULT_WELCOME.bn);
  assert.equal(welcomeFor({ ...s, welcomeEn: "Hi there" }, "en"), "Hi there");
  assert.equal(welcomeFor(s, "fr"), DEFAULT_WELCOME.en);
});
