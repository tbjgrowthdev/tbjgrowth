// Run with: npm test
//
// The chatbot's admin area holds visitor emails and chat text (PII), so it is
// admin-only like /admin/leads. The visitor API under /api/chat stays public.
import { test } from "node:test";
import assert from "node:assert/strict";

const { decideGate } = await import("@/lib/route-gate");
const gate = (pathname: string, role: string | null) =>
  decideGate({ pathname, staffToken: role ? { role } : null, hasClientSession: false });

test("/admin/chatbot is admin-only", () => {
  assert.deepEqual(gate("/admin/chatbot", "EDITOR"), { kind: "redirect", to: "/admin?error=AdminOnly" });
  assert.deepEqual(gate("/admin/chatbot/abc", "EDITOR"), { kind: "redirect", to: "/admin?error=AdminOnly" });
  assert.deepEqual(gate("/admin/chatbot/settings", "CONTRIBUTOR"), { kind: "redirect", to: "/admin?error=AccessDenied" });
  assert.deepEqual(gate("/admin/chatbot", "ADMIN"), { kind: "next" });
  assert.deepEqual(gate("/admin/chatbot/abc", "SUPER_ADMIN"), { kind: "next" });
});

test("/api/chat is not gated", () => {
  assert.deepEqual(gate("/api/chat", null), { kind: "public" });
  assert.deepEqual(gate("/api/chat/human", null), { kind: "public" });
});
