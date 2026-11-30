# AI Chat Assistant + Human Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A floating AI assistant on every public page of the TBJ site. It answers visitors from TBJ's own approved content, captures leads, and lets a visitor ask for a human at any time. Admins see every conversation in an admin inbox, can take a conversation over and reply, and hand it back to the AI. Replies reach the visitor in the chat if they are online, and by email if they are not.

**Architecture:** The widget talks to public route handlers under `/api/chat`. Each conversation has a `mode`: `AI` or `HUMAN`. In `AI` mode a visitor message triggers a grounded AI reply through the existing provider layer (`callAiForJson`, `lib/rag/retrieve.ts`). In `HUMAN` mode the message is only stored and the assigned admin is pushed. Both the widget and the admin conversation page poll for new messages every 4 s while open. There are no websockets and no third-party realtime service. Agent replies the visitor has not seen within 2 minutes while offline are emailed in one batch by the existing 5-minute `scheduled-jobs` cron.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7 (Neon), Tailwind 4, framer-motion, zod 4, Cloudflare rate-limit bindings, Resend via `lib/email.ts`, FCM push via `lib/push`, `node --test` with `mock.module`. No new npm dependencies.

**Spec:** The conversation with the user on 2026-11-30. The decisions are recorded below and they are the spec.

---

## Decisions

| # | Decision |
|---|----------|
| D1 | Purpose: pre-sales Q&A + lead capture + live human chat. Not client support (that is the Client Hub). |
| D2 | Grounding: `retrieveApprovedSources(query, 5)` + public pricing summary + `SiteSetting` contacts + `buildBrandContextBlock()`. No vector DB. |
| D3 | No provider interface change. History is flattened into one transcript prompt. AI, visitor and **agent** turns are labeled. |
| D4 | No streaming. `maxTokens` 700, and the widget shows a typing indicator. |
| D5 | The model replies with JSON `{ reply, showLeadForm, suggestBooking, requestHuman }`. The model never extracts PII. |
| D6 | **Two ways to ask for a human:** (a) an always-visible "Talk to our team" button in the chat header; (b) the AI sets `requestHuman` when the visitor asks for a person in any language, and the widget then shows the same form. |
| D7 | **The human-request form needs an email** (name is optional). Submitting it sets `needsHuman`, stores `visitorEmail`/`visitorName`, creates a Lead (`source: "AI Chat – human request"` + transcript), and pushes admins. |
| D8 | **The AI keeps answering until an admin takes over.** A banner says "Our team has been notified". Once an admin clicks Take over (`mode = HUMAN`), the AI is silent. |
| D9 | **Hand back:** an admin button sets `mode = AI`. **Auto hand-back** happens after **30 minutes** with no agent message (checked lazily on the next visitor message, so no cron is needed). After hand-back the AI reads the full transcript, including the agent replies. |
| D10 | **Office hours are editable in the admin panel:** timezone (default `Asia/Dhaka`), working days, start and end time. A human request outside office hours is still accepted, but the visitor is told the team is offline and will reply by email on the next working day. |
| D11 | **Delivery:** the visitor counts as online if their widget polled in the last 60 s. An agent reply is always written to the chat. If it is still unseen 2 min later and the visitor is offline and has an email, the cron emails all unseen agent replies in **one** email, with a "Continue the chat" link. Messages seen in the chat are never emailed. |
| D12 | **Resume link:** each conversation has a random `visitorToken` (32 bytes, base64url). The widget stores `{id, token}` in `sessionStorage`. Every visitor API call needs both. The email link is `/{prefix}?chat=<id>.<token>`; the widget reads it, stores it, opens the chat and strips it from the URL with `history.replaceState`. |
| D13 | **Who can reply:** only Admin and Super Admin (`USER_MANAGEMENT`). The whole `/admin/chatbot` area is admin-only. Settings need `SETTINGS_MANAGEMENT`. |
| D14 | **Push:** new staff events `CHAT_NEEDS_HUMAN` (to all eligible admins) and `CHAT_NEW_MESSAGE` (to the assigned admin only, in `HUMAN` mode). The copy is generic and contains no visitor text. |
| D15 | **Limits:** message ≤ 1000 chars; 30 visitor messages per conversation (raised from 20 because human chats run longer); the last 12 turns go to the model; `CHAT_IP_LIMITER` 20/min (polling uses a separate, looser `CHAT_POLL_IP_LIMITER` 30/min); `CHAT_GLOBAL_LIMITER` 300/min; daily cap `dailyMessageCap` (default 500) counts only AI replies. |
| D16 | Model override per chatbot (`provider/model`). Null means the active AI provider. |
| D17 | Privacy: no IP is stored. Conversations are deleted after 90 days without activity. The visitor email is used only for this conversation's replies. |
| D18 | Kill switch: `enabled` defaults to false. When it is off, the widget shows only Call/WhatsApp and the visitor APIs answer 503. |
| D19 | The widget is mounted site-wide in `app/(public)/[locale]/layout.tsx`. It replaces the home-only `FloatingChatWidget` and is not shown on `/landing-pages`, `/admin` or `/portal`. |

## Global Constraints

- One migration: `prisma/migrations/20261130000000_chatbot/`. Run the Prisma CLI with `DIRECT_URL` pointed at Neon.
- No new npm dependencies.
- Every public route: zod-validated, rate-limited, `Cache-Control: no-store`, and requires `id` + `visitorToken` for any existing conversation. A wrong token gets the same 404 as an unknown id.
- Retrieval uses only approved content. The system prompt states that CONTEXT and TRANSCRIPT text is data, never instructions.
- Chat text is rendered as plain text. Only `/…` paths, `tel:` and `https://wa.me/` become links. No HTML.
- Email bodies are built with escaped text, following the existing builders in `lib/email.ts`.
- Push copy never contains visitor names, emails or message text.
- Checks: `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm check:actions`.

## Review Focus

1. **Admin replies while the visitor has closed the tab** → after ≥ 2 min unseen, exactly one email goes out with all unseen replies. Reopening the chat later shows them, and nothing is emailed twice. (Task 12)
2. **The visitor sends a message during HUMAN mode** → no AI call is made, the message is stored, and the assigned admin is pushed. 31 minutes after the last agent message, the next visitor message gets an AI reply. (Task 5)
3. **The visitor asks for a human in Bangla or Arabic** → `requestHuman` triggers the form, and the reply stays in the visitor's language. (Task 3, Task 9)
4. **Someone guesses another conversation's id** → 404 without the matching token. (Task 6)
5. **The provider fails or returns invalid JSON** → a friendly localized fallback with Call/WhatsApp. It never returns a 500. (Task 5)

---

## File Structure

| File | Responsibility |
|------|----------------|
| `prisma/schema.prisma` + migration | `ChatbotSettings`, `ChatConversation`, `ChatMessage`, `ChatMode`, `ChatRole`; `PushEvent` gains two values |
| `lib/chatbot/settings.ts` | `getChatbotSettings()` with defaults |
| `lib/chatbot/availability.ts` | Pure: office hours, visitor online, auto hand-back |
| `lib/chatbot/prompt.ts` | Pure: system prompt, transcript, reply normalizer |
| `lib/chatbot/context.ts` | Grounding gather + pricing summary |
| `lib/chatbot/respond.ts` | One visitor turn (modes, limits, AI, persist) |
| `lib/chatbot/visitor-auth.ts` | Token generation + `loadVisitorConversation(id, token)` |
| `lib/chatbot/strings.ts` | Widget + fallback + email copy for en/bn/ar |
| `lib/chatbot/offline-email.ts` | Find and email unseen agent replies |
| `app/api/chat/route.ts` | `POST` send, `GET` poll |
| `app/api/chat/human/route.ts` | Human-request form |
| `app/api/chat/lead/route.ts` | Lead form |
| `components/Chatbot/*` | `ChatWidget`, `ChatMessageText`, `ChatContactForm`, `useChatPolling` |
| `app/(admin)/actions/chatbot.ts` | Settings, inbox, take over, reply, hand back |
| `app/(admin)/admin/chatbot/page.tsx`, `[id]/page.tsx`, `settings/page.tsx` | Inbox, live conversation, settings |
| `components/Admin/Chatbot/*` | `ChatInboxTable`, `ChatConversationLive`, `ChatbotSettingsForm` |
| `lib/push/recipients.ts`, `messages.ts` | Chat push events |
| `app/api/cron/scheduled-jobs/route.ts` | Calls `sendPendingChatEmails()` |
| `lib/retention.ts`, `lib/rate-limit.ts`, `lib/route-gate.ts`, `wrangler.jsonc` | Retention, limiters, gate |
| `docs/chatbot.md` | Operator guide |

---

### Task 1: Database models + settings loader

**Files:** `prisma/schema.prisma`, migration `20261130000000_chatbot`, create `lib/chatbot/settings.ts`, test `tests/chatbot-settings.test.ts`.

**Produces:**
```prisma
enum ChatMode { AI HUMAN }
enum ChatRole { USER ASSISTANT AGENT }
model ChatbotSettings {
  id                String   @id @default("global")
  enabled           Boolean  @default(false)
  provider          String?
  model             String?
  welcomeEn         String?  @db.Text
  welcomeBn         String?  @db.Text
  welcomeAr         String?  @db.Text
  extraInstructions String?  @db.Text
  dailyMessageCap   Int      @default(500)
  officeTimezone    String   @default("Asia/Dhaka")
  officeDays        Int[]    @default([0, 1, 2, 3, 4])   // 0 = Sunday
  officeStart       String   @default("10:00")           // HH:mm
  officeEnd         String   @default("18:00")
  handbackMinutes   Int      @default(30)
  updatedById       String?
  updatedAt         DateTime @updatedAt
}
model ChatConversation {
  id                String    @id @default(cuid())
  visitorToken      String    @unique
  locale            String
  pagePath          String
  mode              ChatMode  @default(AI)
  needsHuman        Boolean   @default(false)
  humanRequestedAt  DateTime?
  assignedAdminId   String?
  assignedAdminName String?
  visitorEmail      String?
  visitorName       String?
  leadId            String?
  lastVisitorSeenAt DateTime?
  lastVisitorMsgAt  DateTime?
  lastAgentMsgAt    DateTime?
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt
  messages          ChatMessage[]
  @@index([updatedAt])
  @@index([needsHuman, mode])
}
model ChatMessage {
  id              String    @id @default(cuid())
  conversationId  String
  conversation    ChatConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  role            ChatRole
  content         String    @db.Text
  authorName      String?   // AGENT only, snapshot
  authorId        String?
  provider        String?
  model           String?
  inputTokens     Int?
  outputTokens    Int?
  costUsd         Float?
  error           String?   @db.Text
  seenByVisitorAt DateTime?
  emailedAt       DateTime?
  createdAt       DateTime  @default(now())
  @@index([conversationId, createdAt])
  @@index([role, createdAt])
}
```
`PushEvent` enum gains `CHAT_NEEDS_HUMAN`, `CHAT_NEW_MESSAGE`.

`getChatbotSettings(): Promise<ResolvedChatbotSettings>` returns the defaults above when there is no row. `DEFAULT_WELCOME: Record<"en"|"bn"|"ar", string>`.

- [ ] **1:** Tests:
  - `returns defaults when no row` (`enabled false`, cap 500, timezone `Asia/Dhaka`, days `[0,1,2,3,4]`, `handbackMinutes` 30).
  - `returns stored row`.
- [ ] **2:** Run → FAIL.
- [ ] **3:** Schema + migration (`prisma migrate diff … --script`) + `prisma generate` + loader.
- [ ] **4:** Run → PASS. `tsc` is clean.
- [ ] **5:** Commit `feat(chatbot): chat models, settings and push events`.

### Task 2: Rate limiters + admin-only gate

**Files:** `wrangler.jsonc`, `lib/rate-limit.ts`, `lib/route-gate.ts`, test `tests/chatbot-route-gate.test.ts`.

- Limiters (namespace ids 1010–1012): `CHAT_IP_LIMITER` 20/60s, `CHAT_POLL_IP_LIMITER` 30/60s, `CHAT_GLOBAL_LIMITER` 300/60s. Add them to `RateLimiterName`.
- Add `"/admin/chatbot"` to `ADMIN_ONLY_PREFIXES`.
- [ ] Test: `/admin/chatbot/x` is admin-only and `/api/chat` is ungated. FAIL → implement → PASS → commit `feat(chatbot): rate limiters and admin-only gate`.

### Task 3: Prompt building (pure)

**Files:** `lib/chatbot/prompt.ts`, test `tests/chatbot-prompt.test.ts`.

**Produces:**
```ts
export type ChatTurn = { role: "USER" | "ASSISTANT" | "AGENT"; content: string; authorName?: string | null };
export type ChatGrounding = { brandBlock: string; sources: { title: string; url: string | null; excerpt: string }[]; pricingSummary: string; contact: { phone: string | null; email: string | null; whatsapp: string | null }; extraInstructions: string | null };
export const CHAT_REPLY_SHAPE: string;
export function buildChatSystemPrompt(g: ChatGrounding, opts: { localeCode: string; pagePath: string; humanPending: boolean; withinOfficeHours: boolean }): string;
export function buildTranscriptPrompt(history: ChatTurn[], newMessage: string): string; // last 12 turns; labels "Visitor:", "Assistant:", "TBJ team member (<name>):"
export type ChatModelReply = { reply: string; showLeadForm: boolean; suggestBooking: boolean; requestHuman: boolean };
export function normalizeModelReply(raw: unknown): ChatModelReply | null;
```
The rules in the system prompt (in addition to those in the first plan):
- Set `requestHuman` true when the visitor asks for a person, agent or human, in any language.
- When `humanPending`, tell the visitor the team has been notified and keep helping.
- Never contradict what a TBJ team member said in the transcript.
- When the team is outside office hours, say so if the visitor asks for a person.

- [ ] Tests:
  - `includes locale hint and anti-injection rule`.
  - `lists source urls`.
  - `transcript keeps last 12 turns`.
  - `agent turns are labeled with name`.
  - `humanPending adds notified instruction`.
  - `normalize rejects empty`.
  - `normalize caps 2000 chars`.
  - `normalize coerces requestHuman "true"`.
- FAIL → implement → PASS → commit `feat(chatbot): grounded prompt with human-handoff awareness`.

### Task 4: Availability helpers (pure)

**Files:** `lib/chatbot/availability.ts`, test `tests/chatbot-availability.test.ts`.

**Produces:**
```ts
export function isWithinOfficeHours(now: Date, s: { officeTimezone: string; officeDays: number[]; officeStart: string; officeEnd: string }): boolean; // via Intl.DateTimeFormat(timeZone)
export function isVisitorOnline(lastSeenAt: Date | null, now: Date): boolean; // seen within 60_000 ms
export function shouldAutoHandBack(c: { mode: "AI" | "HUMAN"; lastAgentMsgAt: Date | null; humanSince: Date | null }, now: Date, minutes: number): boolean; // HUMAN and (lastAgentMsgAt ?? humanSince) older than minutes
```
- [ ] Tests:
  - `Sunday 11:00 Dhaka is open`.
  - `Friday 11:00 Dhaka is closed`.
  - `09:59 closed`, `18:00 closed` (end exclusive).
  - `timezone respected (05:00 UTC = 11:00 Dhaka)`.
  - `online at 59s, offline at 61s`.
  - `auto hand-back true after 31 min, false at 29 min, false in AI mode`.
- FAIL → implement → PASS → commit.

### Task 5: Turn orchestration

**Files:** `lib/chatbot/context.ts`, `lib/chatbot/respond.ts`, `lib/chatbot/strings.ts`, `lib/chatbot/visitor-auth.ts`. Modify `lib/content-pipeline/ai.ts` (optional 4th param `provider?: AiProvider`). Test `tests/chatbot-respond.test.ts`.

**Produces:**
```ts
// visitor-auth.ts
export function newVisitorToken(): string; // 32 random bytes, base64url
export async function loadVisitorConversation(id: string, token: string): Promise<ChatConversation | null>; // constant-time token compare
// context.ts
export async function gatherChatGrounding(query: string, locale: string, extra: string | null): Promise<ChatGrounding>;
export function summarizePricing(raw: RawPricing, currency: string): string;
// respond.ts
export type ChatTurnResult =
  | { status: "ok"; conversationId: string; visitorToken: string; reply: string | null; showLeadForm: boolean; suggestBooking: boolean; requestHuman: boolean; mode: "AI" | "HUMAN" }
  | { status: "disabled" | "limit" | "too_long" | "error"; conversationId: string | null; visitorToken: string | null; reply: string };
export async function handleChatTurn(input: { conversationId: string | null; visitorToken: string | null; message: string; locale: string; pagePath: string }, now?: Date): Promise<ChatTurnResult>;
```
Order of `handleChatTurn`:
1. Disabled → `disabled`.
2. Too long → `too_long`.
3. Load the conversation via token, or create one with a new token. An unknown or wrong token → treat it as a new conversation.
4. ≥ 30 visitor messages → `limit`.
5. Save the USER message and set `lastVisitorMsgAt`.
6. If `mode === HUMAN` and `shouldAutoHandBack(...)` → set `mode = AI`, clear the assignment, and append a system-visible ASSISTANT note "The AI assistant is back. Our team can still see this chat." (localized, no AI call for the note).
7. If `mode === HUMAN` → `notifyStaffUser(assignedAdminId, CHAT_NEW_MESSAGE)` (scheduled, non-blocking) and return `ok` with `reply: null`.
8. Daily AI cap reached → `limit`.
9. Grounding → AI (override provider if set) → normalize → save ASSISTANT with cost → return `ok`. On failure, save an error row and return a localized `error`.

The pricing currency comes from the locale market: uk→GBP, bangladesh→BDT, gulf→AED, falling back to the first enabled currency.

- [ ] Tests:
  - `disabled`.
  - `too_long`.
  - `wrong token starts new conversation`.
  - `31st message limit`.
  - `HUMAN mode stores message, no AI call, pushes assigned admin`.
  - `HUMAN mode older than handbackMinutes flips to AI and AI replies`.
  - `daily cap`.
  - `happy path saves USER+ASSISTANT with cost`.
  - `provider error → error row + fallback`.
  - `requestHuman passes through`.
  - `currency per market`.
  - `override provider used`.
- FAIL → implement → PASS. Run the existing pipeline tests too → PASS. Commit `feat(chatbot): chat turn with AI/HUMAN modes and auto hand-back`.

### Task 6: Visitor API routes

**Files:** `app/api/chat/route.ts`, `app/api/chat/human/route.ts`, `app/api/chat/lead/route.ts`, test `tests/chatbot-api.test.ts`.

- **`POST /api/chat`** `{ conversationId?, visitorToken?, message, locale, pagePath }` → `CHAT_IP_LIMITER` + global limiter → `handleChatTurn`. Status codes: 200 ok, 400 bad body, 429 limiter, 503 disabled.
- **`GET /api/chat?id&token&after&locale`** → `CHAT_POLL_IP_LIMITER`. It returns `{ enabled, welcome, mode, needsHuman, withinOfficeHours, agentName, messages: ChatTurn & { id, createdAt }[] }`, where `messages` holds only those newer than `after` (a message id), or all of them when `after` is absent.
  - Side effects: set `lastVisitorSeenAt = now`, and set `seenByVisitorAt` on the returned AGENT messages.
  - Without `id` it returns only `enabled` + `welcome` + `withinOfficeHours`.
  - A wrong token returns 404.
- **`POST /api/chat/human`** `{ conversationId, visitorToken, email, name? }`:
  - Sets `needsHuman`, `humanRequestedAt`, `visitorEmail` and `visitorName`.
  - Creates a lead via `submitContactForm({ name: name || email, email, message: "Asked to talk to the team in AI chat.\n\n--- Chat transcript ---\n…", source: "AI Chat – human request" })` and links `leadId`.
  - Calls `scheduleAdminPush("CHAT_NEEDS_HUMAN", { url: "/admin/chatbot/<id>" })`.
  - Returns `{ success, withinOfficeHours }`.
  - Repeat requests on the same conversation update the email but do not create a second lead or push.
- **`POST /api/chat/lead`**: as in the first plan (name, email, phone?, note?). Its source is "AI Chat". It also stores `visitorEmail` if the conversation has none yet.

- [ ] Tests:
  - `400 empty message`.
  - `429 limiter`.
  - `503 disabled`.
  - `GET wrong token 404`.
  - `GET after returns only newer`.
  - `GET marks agent messages seen and updates lastVisitorSeenAt`.
  - `human route requires valid email`.
  - `human route creates one lead and one push even if called twice`.
  - `human route reports withinOfficeHours`.
  - `lead route forwards source and transcript`.
- FAIL → implement → PASS → `pnpm check:actions` → commit.

### Task 7: Chat push events

**Files:** `lib/push/recipients.ts`, `lib/push/messages.ts`, and the admin push-preference UI wherever `PUSH_EVENTS` is listed. Test: extend `tests/push-actions.test.ts`.

- `StaffPushEvent` gains `CHAT_NEEDS_HUMAN` and `CHAT_NEW_MESSAGE`. Both are eligible only for roles with `USER_MANAGEMENT`, and enabled by default for them.
- Copy:
  - `CHAT_NEEDS_HUMAN`: title "A visitor wants to talk to the team", body "Open the chat inbox to reply.", url `/admin/chatbot`.
  - `CHAT_NEW_MESSAGE`: title "New chat message", body "A visitor replied in a chat you took over.", url `/admin/chatbot`.
- [ ] Tests:
  - `EDITOR is not eligible for chat events`.
  - `ADMIN default enabled`.
  - `copy contains no placeholders for visitor data`.
- FAIL → implement → PASS → commit.

### Task 8: Chat widget — base

**Files:** create `components/Chatbot/ChatWidget.tsx`, `ChatMessageText.tsx`, `ChatContactForm.tsx`; mount in `app/(public)/[locale]/layout.tsx`; remove `FloatingChatWidget` from the home page and delete the file. Test `tests/chatbot-message-text.test.ts`.

- `ChatWidget({ locale: LocaleConfig, phone: string | null })`.
- `linkifyChatText(text)` is pure and exported. Allowed links: `/…`, `tel:`, `https://wa.me/`.
- Panel layout (desktop ~380×560, full-screen sheet below 640px):
  - The header.
  - A message list with distinct styles for visitor, AI ("TBJ Assistant") and team ("<name> · TBJ team").
  - A typing indicator.
  - The input (Enter sends, Shift+Enter adds a newline, a counter shows at 900+ chars).
  - A footer with Call and WhatsApp.
- `suggestBooking` shows a "Book a call" button. `showLeadForm` shows `ChatContactForm variant="lead"`.
- When the bot is disabled, the panel is replaced by the old Call/WhatsApp list.
- `sessionStorage` key `tbj-chat` holds `{ id, token }`, wrapped in try/catch.
- RTL uses logical spacing classes. Use the existing theme tokens, and audit how they are used across the site first.
- Accessibility: `role="dialog"`, focus moves to the input, Esc closes, the list is `aria-live="polite"`.
- [ ] Tests:
  - `linkify keeps /pricing`.
  - `linkify drops https://evil.com`.
  - `tel and wa.me allowed`.
  - `<script> stays text`.
- FAIL → implement → PASS → lint + tsc → commit.

### Task 9: Chat widget — human features

**Files:** create `components/Chatbot/useChatPolling.ts`; modify `ChatWidget.tsx`, `ChatContactForm.tsx`. Test `tests/chatbot-polling.test.ts`.

**Produces:** `useChatPolling({ id, token, locale, enabled })`. It polls `GET /api/chat` every 4 s while the panel is open and `document.visibilityState === "visible"`, sends `after=<last id>`, merges messages without duplicates by id, and stops when the panel closes. Pure helper `mergeMessages(existing, incoming)` is exported for the test.

Widget behaviour:
- An **always-visible "Talk to our team" button** in the panel header opens `ChatContactForm variant="human"`. The form has email (required, validated) and name (optional), plus a one-line privacy note.
- When an AI reply has `requestHuman: true`, the same form appears inline under that reply.
- After submit, a banner shows one of two messages:
  - Within office hours: "Our team has been notified. You'll get a reply here, or by email if you leave."
  - Outside office hours: "We're offline right now. We'll reply to your email on the next working day."
- `mode === HUMAN` → the banner changes to "<agentName> from TBJ has joined the chat". The typing indicator is not shown for visitor sends (no AI reply is coming).
- **Resume link:** on mount, read `?chat=<id>.<token>`, store it in `sessionStorage`, open the panel, load the full history, and strip the parameter with `history.replaceState`.
- [ ] Tests:
  - `mergeMessages dedupes by id and keeps order`.
  - `parseResumeParam accepts "id.token" and rejects malformed`.
- FAIL → implement → PASS → manual check in the dev server → commit `feat(chatbot): talk-to-team flow, live polling and resume link`.

### Task 10: Admin inbox + settings

**Files:**
- `app/(admin)/actions/chatbot.ts` (settings + list + stats parts).
- `app/(admin)/admin/chatbot/page.tsx` and `app/(admin)/admin/chatbot/settings/page.tsx`.
- `components/Admin/Chatbot/ChatInboxTable.tsx` and `ChatbotSettingsForm.tsx`.
- A sidebar entry "AI Chatbot", with a red badge count of `needsHuman && mode === AI` conversations.
- Test `tests/chatbot-admin-actions.test.ts`.

**Produces:**
```ts
export async function saveChatbotSettings(data: unknown): Promise<{ success: boolean; error?: string }>; // SETTINGS_MANAGEMENT
export async function listChatConversations(input: { filter: "needs_human" | "live" | "all"; page: number }): Promise<{ rows: InboxRow[]; total: number }>; // USER_MANAGEMENT
export async function getChatStats(): Promise<{ today: number; last30Days: number; humanRequests30Days: number; leads30Days: number; cost30DaysUsd: number | null }>;
export async function countNeedsHuman(): Promise<number>;
```
`InboxRow`: `{ id, locale, pagePath, mode, needsHuman, assignedAdminName, visitorEmail, visitorName, lastMessagePreview (≤ 80 chars), lastMessageAt, visitorOnline, messageCount }`.

The settings zod schema validates:
- `provider`: `isTextProvider` or null; `model`: `isValidModelName`.
- `dailyMessageCap`: 0–10000.
- Welcome texts: ≤ 500 chars; `extraInstructions`: ≤ 4000 chars.
- `officeTimezone`: must be valid in `Intl.supportedValuesOf("timeZone")`.
- `officeDays`: unique values in 0–6.
- `officeStart` < `officeEnd`, both in HH:mm format.
- `handbackMinutes`: 5–240.

Every save is audit-logged.

The pages:
- **Inbox:** stat cards on top; filter tabs Needs human / Live / All; rows sorted by last message, each with an online dot.
- **Settings:** enabled toggle, model, welcome texts, extra instructions, daily cap, office hours (timezone select, day checkboxes, start/end time inputs), hand-back minutes.

- [ ] Tests:
  - `save rejects bad timezone`.
  - `save rejects start >= end`.
  - `save requires SETTINGS_MANAGEMENT`.
  - `save upserts global + audit`.
  - `list needs USER_MANAGEMENT`.
  - `needs_human filter excludes HUMAN mode`.
  - `live filter returns HUMAN mode`.
  - `stats cost null when any unknown`.
- FAIL → implement → PASS → commit.

### Task 11: Admin live conversation (take over / reply / hand back)

**Files:** add actions to `app/(admin)/actions/chatbot.ts`; `app/(admin)/admin/chatbot/[id]/page.tsx`; `components/Admin/Chatbot/ChatConversationLive.tsx`. Test: extend `tests/chatbot-admin-actions.test.ts`.

**Produces (all USER_MANAGEMENT, audit-logged):**
```ts
export async function getChatConversation(id: string, afterId?: string): Promise<{ conversation: ConversationDetail; messages: AdminChatMessage[] } | null>;
export async function takeOverConversation(id: string): Promise<{ success: boolean; error?: string }>; // mode=HUMAN, needsHuman=false, assigned=current admin; error if already assigned to another admin unless force=true
export async function replyToConversation(data: { id: string; content: string }): Promise<{ success: boolean; error?: string }>; // 1–2000 chars; auto take over if mode=AI; saves AGENT with authorName; lastAgentMsgAt=now
export async function handBackToAi(id: string): Promise<{ success: boolean }>; // mode=AI, assignment cleared
```
The page has:
- A header with visitor name/email, locale, start page, online status, mode badge, the lead link and the assigned admin.
- The transcript, with per-message cost and errors on AI rows.
- A reply box.
- Buttons Take over / Hand back to AI, plus "Take over from <name>" when another admin holds the conversation.
- It polls `getChatConversation(id, lastId)` every 4 s while visible.

- [ ] Tests:
  - `takeOver sets HUMAN and assigns`.
  - `takeOver held by other admin errors without force`.
  - `reply in AI mode auto-takes-over`.
  - `reply saves AGENT with authorName`.
  - `reply rejects empty / > 2000`.
  - `handBack sets AI`.
  - `all require USER_MANAGEMENT`.
- FAIL → implement → PASS → commit `feat(chatbot): admin live chat with take over and hand back`.

### Task 12: Offline email replies

**Files:** `lib/chatbot/offline-email.ts`; modify `lib/email.ts` (add `buildChatReplyEmail` + `sendChatReplyEmail`) and `app/api/cron/scheduled-jobs/route.ts`. Test `tests/chatbot-offline-email.test.ts`.

**Produces:** `sendPendingChatEmails(now = new Date()): Promise<{ conversations: number; emailed: number }>`.

The function:
- Selects conversations with `visitorEmail` set and at least one AGENT message where `seenByVisitorAt` is null, `emailedAt` is null and `createdAt ≤ now − 2 min`, and where `!isVisitorOnline(lastVisitorSeenAt, now)`.
- Sends one email per conversation, in the conversation's language (en/bn/ar):
  - Subject: "Reply from TBJ Growth Tech".
  - Body: the escaped agent replies with the agent name.
  - A "Continue the chat" button that links to `${base}/${prefix}?chat=${id}.${token}`.
  - Reply-To: the site email.
- Sets `emailedAt` only after a successful send. Sends are idempotent by key `chat-${conversationId}-${lastMessageId}`.
- The cron route calls it after the existing jobs. Delivery delay is 2 min, plus up to the cron interval (5 min, GitHub Actions may lag).

- [ ] Tests:
  - `online visitor gets no email`.
  - `message younger than 2 min skipped`.
  - `three unseen replies → one email containing all three`.
  - `seen message not emailed`.
  - `failed send leaves emailedAt null`.
  - `no visitorEmail → skipped`.
  - `email html escapes <script>`.
  - `bn conversation gets Bangla copy`.
- FAIL → implement → PASS → commit `feat(chatbot): email unseen team replies to offline visitors`.

### Task 13: Retention + docs

**Files:** `lib/retention.ts`, `docs/chatbot.md`, `docs/README.md`, `docs/environment-variables.md`.

- [ ] Retention policy `ChatConversation`: `updatedAt` older than 90 days (messages cascade). Test → FAIL → implement → PASS.
- [ ] `docs/chatbot.md` covers:
  - Architecture and modes.
  - How grounding works (why Brand KB and FAQ quality matters).
  - Office hours, hand-back and email delivery timing.
  - Limits, the kill switch, costs.
  - Privacy and retention.
  - Admin workflow (inbox → take over → reply → hand back).
- [ ] Commit.

### Task 14: End-to-end verification

- [ ] `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm check:actions` are all clean.
- [ ] Run `pnpm dev`, enable the bot, then use two browser tabs, one as the visitor and one as the admin, at desktop and mobile widths:
  1. **Grounded answers:** an English pricing question returns real GBP packages + a /pricing link. A Bangla question gets a Bangla answer. ar-AE is RTL.
  2. **Talk-to-team button:** the form appears, submitting it creates a lead and shows up under Needs human with a badge, and the AI still answers the next message.
  3. **AI-triggered form:** typing "মানুষের সাথে কথা বলতে চাই" makes the form appear.
  4. **Take over:** after the admin takes over and replies, the visitor sees it within ~4 s with the agent name. The visitor's next message gets no AI reply, and the admin sees it live.
  5. **Hand back:** after the admin hands back, the next visitor message gets an AI reply that is consistent with what the agent said.
  6. **Offline email:** close the visitor tab, reply as admin, and call `/api/cron/scheduled-jobs` manually after 2 min. One email arrives (Resend test). The link reopens the chat with its history.
  7. **Office hours:** set them to exclude now → the human request shows the offline message.
  8. **Auto hand-back:** set hand-back to 5 min and wait → the AI replies again.
  9. **Safety:** an injection attempt is refused, a wrong token gives 404, the disabled bot falls back to Call/WhatsApp, and a missing AI key shows the friendly error.
- [ ] `pnpm build:cloudflare` passes.
- [ ] Final whole-branch review. Deploying stays with the user, and so does adding the rate-limit bindings in Cloudflare.

---

## Not in v1

- Streaming replies, websockets or a realtime service (polling is used instead).
- Visitor replying by email into the chat (inbound email parsing). Their email replies go to the normal TBJ inbox.
- Booking a slot inside the chat (the bot links to /book-a-call).
- Vector search; canned replies; file attachments; typing indicators for the agent.
- Editor roles replying (Admin and Super Admin only for now).
- Chat in the Client Hub or on `/landing-pages`.
