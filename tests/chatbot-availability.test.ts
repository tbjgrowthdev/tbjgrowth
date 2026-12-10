// Run with: npm test
//
// lib/chatbot/availability.ts: office hours in the admin-chosen timezone,
// "is the visitor still in the chat", and the HUMAN → AI auto hand-back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isWithinOfficeHours, isVisitorOnline, shouldAutoHandBack } from "@/lib/chatbot/availability";

const dhaka = { officeTimezone: "Asia/Dhaka", officeDays: [0, 1, 2, 3, 4], officeStart: "10:00", officeEnd: "18:00" };
// Dhaka is UTC+6 with no DST. 2026-11-29 is a Sunday, 2026-12-04 a Friday.
const at = (iso: string) => new Date(iso);

test("Sunday 11:00 Dhaka is open", () => {
  assert.equal(isWithinOfficeHours(at("2026-11-29T05:00:00Z"), dhaka), true);
});

test("Friday 11:00 Dhaka is closed", () => {
  assert.equal(isWithinOfficeHours(at("2026-12-04T05:00:00Z"), dhaka), false);
});

test("start is inclusive and end is exclusive", () => {
  assert.equal(isWithinOfficeHours(at("2026-11-29T03:59:00Z"), dhaka), false); // 09:59
  assert.equal(isWithinOfficeHours(at("2026-11-29T04:00:00Z"), dhaka), true); // 10:00
  assert.equal(isWithinOfficeHours(at("2026-11-29T11:59:00Z"), dhaka), true); // 17:59
  assert.equal(isWithinOfficeHours(at("2026-11-29T12:00:00Z"), dhaka), false); // 18:00
});

test("the timezone decides the day, not UTC", () => {
  // Saturday 20:00 UTC = Sunday 02:00 Dhaka (closed by hour, but it is Sunday there).
  const london = { officeTimezone: "Europe/London", officeDays: [6], officeStart: "19:00", officeEnd: "21:00" };
  assert.equal(isWithinOfficeHours(at("2026-11-28T20:00:00Z"), london), true);
  assert.equal(isWithinOfficeHours(at("2026-11-28T20:00:00Z"), { ...dhaka, officeDays: [0], officeStart: "01:00", officeEnd: "03:00" }), true);
});

test("an invalid timezone counts as closed instead of throwing", () => {
  assert.equal(isWithinOfficeHours(at("2026-11-29T05:00:00Z"), { ...dhaka, officeTimezone: "Mars/Base" }), false);
});

test("visitor online within 60 seconds", () => {
  const now = at("2026-11-29T05:00:00Z");
  assert.equal(isVisitorOnline(new Date(now.getTime() - 59_000), now), true);
  assert.equal(isVisitorOnline(new Date(now.getTime() - 61_000), now), false);
  assert.equal(isVisitorOnline(null, now), false);
});

test("auto hand-back after the configured minutes", () => {
  const now = at("2026-11-29T05:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  assert.equal(shouldAutoHandBack({ mode: "HUMAN", lastAgentMsgAt: ago(31), humanSince: ago(60) }, now, 30), true);
  assert.equal(shouldAutoHandBack({ mode: "HUMAN", lastAgentMsgAt: ago(29), humanSince: ago(60) }, now, 30), false);
  assert.equal(shouldAutoHandBack({ mode: "HUMAN", lastAgentMsgAt: null, humanSince: ago(31) }, now, 30), true);
  assert.equal(shouldAutoHandBack({ mode: "HUMAN", lastAgentMsgAt: null, humanSince: ago(5) }, now, 30), false);
  assert.equal(shouldAutoHandBack({ mode: "AI", lastAgentMsgAt: ago(90), humanSince: null }, now, 30), false);
});
