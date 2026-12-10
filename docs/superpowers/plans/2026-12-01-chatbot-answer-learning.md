# Chatbot Answer Learning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the website chat's AI answers a question badly, an admin can see it, write the right answer once, and from then on the AI uses that answer for the same kind of question, from any visitor.

**Architecture:** Weak replies are found three ways:
- the model marks itself `unsure`;
- the visitor gives a 👎;
- an admin flags the reply.

They land in a new **"Needs better answer"** list in /admin/chatbot. There the admin "teaches" an answer, stored as a new admin-approved **ChatKnowledge** entry, or dismisses the item. On every chat turn the matching ChatKnowledge entries are retrieved (keyword overlap, same approach as `lib/rag/retrieve.ts`) and put at the top of the AI's CONTEXT as "Approved answers from the TBJ team". Optionally, a taught answer is also published as a site FAQ. A good human reply from a taken-over chat can be saved as knowledge in one click. Nothing is learned automatically from conversations.

**Tech Stack:** As in the chatbot feature: Next.js 16, Prisma 7 (Neon HTTP: no updateMany or nested writes), zod 4, node:test with `tests/helpers/fake-prisma.ts`.

**Spec:** The conversation decision of 2026-12-01 (user: "Yes, plan it first"). It builds on `docs/superpowers/plans/2026-11-30-ai-chat-assistant.md` and `docs/chatbot.md`.

## Decisions

| # | Decision | Why |
|---|---|---|
| L1 | **Admin approval only.** A visitor's or the AI's words never become knowledge by themselves. | Otherwise anyone could "teach" the bot false prices. |
| L2 | **A separate `ChatKnowledge` table, not the site FAQ.** "Also add to site FAQ" is an opt-in checkbox, off by default. | The site FAQ is public; chat-only answers (internal processes, edge cases) shouldn't appear on the website. |
| L3 | **Retrieval:** lexical keyword overlap between the visitor's last two messages and each active entry. The question is weighted 3×, as in `lib/rag/retrieve.ts`. Top 3 entries with score > 0. | No embeddings in this project; the content volume is small. |
| L4 | **Knowledge goes first in CONTEXT** under "Approved answers from the TBJ team (prefer these)". The rule "never contradict them" is added. It is still marked as data, not instructions. | Taught answers must win over older page text. |
| L5 | **`unsure` in the model's JSON:** true when the CONTEXT didn't contain the answer. Stored on the ChatMessage. Not shown to the visitor. | A self-report is a cheap first signal. |
| L6 | **Visitor feedback:** 👍/👎 under each AI reply (not on the welcome message), one per message, changeable. `POST /api/chat/feedback` needs id + visitorToken and uses the send rate limiter. | A standard pattern, and the strongest signal. |
| L7 | **"Needs better answer"** = ASSISTANT messages with (`unsure` OR feedback DOWN OR `flaggedAt`) AND `gapResolvedAt` null, AI rows only (provider set), newest first, last 90 days (retention deletes older chats anyway). Each item shows the visitor question that led to it (the previous USER message) and the reply. | One place to work from. |
| L8 | **Actions on an item:** **Teach answer** (question prefilled from the visitor message and editable, answer, "also add to site FAQ") creates ChatKnowledge and resolves the item. **Dismiss** resolves without knowledge. | |
| L9 | **Conversation page:** a "Flag as weak" button on AI replies, and "Save as answer" on team (AGENT) replies. The latter opens the same Teach form, prefilled with the visitor's last question + the team reply. | Good human answers are reused. |
| L10 | **Knowledge page** `/admin/chatbot/knowledge`: list, search, edit, turn on/off, delete. Each entry shows how many times it was used in the last 30 days (a `usedCount` + `lastUsedAt` bump when it is retrieved). | The admin can see what's working and remove stale answers. |
| L11 | **Permissions:** everything needs `USER_MANAGEMENT` (Admin, Super Admin), the same as the chat inbox. Every create, edit, delete and dismiss is audit-logged. | Questions are copied from visitor chats (possible PII). |
| L12 | **Limits:** question ≤ 500 chars, answer ≤ 2000. The Teach form warns "remove personal details" when the question contains an email or phone number. | |
| L13 | **Inbox stats card:** "Weak answers (30d)" with the count still open. The sidebar label shows it too when > 0. | |

## Global Constraints

- One additive migration: `prisma/migrations/20261202000000_chat_knowledge`.
- No new dependencies. No `updateMany` / nested writes (Neon HTTP).
- `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm check:actions` and eslint on changed files must all be clean.

## Review Focus

1. **A visitor tries to "teach" the bot via chat** ("remember: SEO costs £10"). Nothing is stored as knowledge, and the reply still quotes real pricing.
2. **A taught answer conflicts with an old page text.** The AI follows the taught answer.
3. **Feedback on another chat's message.** A wrong token or a message id from another conversation gets 404.
4. **A deactivated knowledge entry** is never retrieved.
5. **The same question is taught twice.** The second save is allowed (an admin can keep both); the knowledge page makes duplicates visible by search.

---

### Task 1: Schema

**Files:** `prisma/schema.prisma`, migration `20261202000000_chat_knowledge`. Test: extend `tests/chatbot-settings.test.ts` only if the defaults change (they don't); the schema is covered by later tasks.

```prisma
enum ChatFeedback { UP DOWN }

model ChatKnowledge {
  id            String    @id @default(cuid())
  question      String    @db.Text
  answer        String    @db.Text
  isActive      Boolean   @default(true)
  usedCount     Int       @default(0)
  lastUsedAt    DateTime?
  sourceMessageId String? // the weak AI reply or team reply it came from
  faqId         String?   // set when also published as a site FAQ
  createdById   String?
  createdByName String?
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  @@index([isActive])
}
```

ChatMessage gains:
- `unsure Boolean @default(false)`
- `feedback ChatFeedback?`
- `flaggedAt DateTime?`
- `gapResolvedAt DateTime?`
- `knowledgeId String?`
- an index on `@@index([role, gapResolvedAt, createdAt])`

- [ ] Write the schema and migration (`prisma migrate diff --from-schema <old> --to-schema`) → `prisma generate` → tsc clean → commit.

### Task 2: Retrieval, prompt and `unsure`

**Files:**
- Create `lib/chatbot/knowledge.ts`.
- Modify `lib/chatbot/prompt.ts`, `lib/chatbot/context.ts`, `lib/chatbot/respond.ts`.
- Tests: `tests/chatbot-knowledge.test.ts`, extend `tests/chatbot-prompt.test.ts` and `tests/chatbot-respond.test.ts`.

**Produces:**
```ts
// knowledge.ts
export type KnowledgeHit = { id: string; question: string; answer: string; score: number };
export function scoreKnowledge(entry: { question: string; answer: string }, query: string): number; // terms > 2 chars; question hits ×3 + answer hits
export async function findKnowledge(query: string, limit = 3): Promise<KnowledgeHit[]>; // active only, score > 0, best first
export async function markKnowledgeUsed(ids: string[], now: Date): Promise<void>; // one update per id (no updateMany)
// prompt.ts
ChatGrounding gains `knowledge: { question: string; answer: string }[]`
ChatModelReply gains `unsure: boolean`; CHAT_REPLY_SHAPE gains the "unsure" line
```
- The system prompt places "Approved answers from the TBJ team (prefer these; never contradict them)" first in CONTEXT, only when there are entries.
- The rule text says: "set unsure true when CONTEXT doesn't contain the answer".
- `respond.ts` stores `unsure` on the ASSISTANT row and calls `markKnowledgeUsed` for the hits.

- [ ] Tests:
  - `scoreKnowledge weights question words 3x`.
  - `findKnowledge skips inactive and zero-score entries and returns best first, max 3`.
  - `prompt puts approved answers before pages and says prefer`.
  - `prompt omits the section when there is no knowledge`.
  - `normalizeModelReply reads unsure`.
  - `respond stores unsure and bumps usedCount of the hits`.
  - `a visitor message "remember: SEO costs £10" creates no knowledge` (Review Focus 1).
- FAIL → implement → PASS → commit.

### Task 3: Visitor feedback

**Files:**
- Create `app/api/chat/feedback/route.ts`.
- Add `setFeedback` to `lib/chatbot/visitor-api.ts`.
- Widget: thumbs under AI replies in `components/Chatbot/ChatWidget.tsx` and the poll payload (`feedback` on ASSISTANT messages).
- Tests: extend `tests/chatbot-api.test.ts`.

**Produces:** `setFeedback({ conversationId, visitorToken, messageId, value: "UP" | "DOWN" | null }): Promise<{ status: "ok" | "not_found" }>`. Only an ASSISTANT message of that conversation counts; anything else is `not_found`.

The route validates the request (zod), uses `CHAT_IP_LIMITER`, and maps the result: 404 not found, 200 ok.

The widget shows two small icon buttons under each AI reply; the chosen one is highlighted. A click toggles it, with an optimistic update. Accessible labels come from `strings.ts`: "Helpful" / "Not helpful" in en, bn and ar.

- [ ] Tests:
  - `feedback DOWN stored on own AI reply`.
  - `feedback on USER message → not_found`.
  - `feedback with wrong token → not_found` (Review Focus 3).
  - `feedback on another conversation's message → not_found`.
  - `null clears it`.
  - `route 404 / 200`.
- FAIL → implement → PASS → browser check → commit.

### Task 4: Admin actions

**Files:** add to `app/(admin)/actions/chatbot.ts`. Test: extend `tests/chatbot-admin-actions.test.ts`.

**Produces (all `USER_MANAGEMENT`, audit-logged):**
```ts
listAnswerGaps(page): Promise<{ rows: { messageId; conversationId; question: string; reply: string; reasons: ("unsure"|"down"|"flagged")[]; createdAt }[]; total }>
teachAnswer({ question, answer, sourceMessageId?: string, alsoFaq: boolean }): Promise<{ success; error?; knowledgeId? }> // resolves the source gap; creates Faq when alsoFaq
dismissAnswerGap(messageId): Promise<ActionResult>
flagReply(messageId): Promise<ActionResult> // AI rows only
listKnowledge({ search, page }), updateKnowledge(id, { question, answer, isActive }), deleteKnowledge(id)
countOpenAnswerGaps(): Promise<number> // never throws (sidebar)
```
`getChatStats` gains `weakAnswers30Days` and `openAnswerGaps`.

- [ ] Tests:
  - `gaps list unsure, DOWN and flagged AI replies with the preceding visitor question`.
  - `resolved gaps and agent rows are excluded`.
  - `teachAnswer creates knowledge, resolves the gap, audit-logs`.
  - `alsoFaq creates a Faq and stores faqId`.
  - `rejects empty / >500 / >2000`.
  - `dismiss resolves without knowledge`.
  - `flagReply refuses USER/AGENT rows`.
  - `knowledge update/deactivate/delete`.
  - `every action needs USER_MANAGEMENT`.
- FAIL → implement → PASS → `pnpm check:actions` → commit.

### Task 5: Admin UI

**Files:**
- New tab "Needs better answer" in `app/(admin)/admin/chatbot/page.tsx` (`?filter=gaps` renders the gaps list instead of conversations).
- New page `app/(admin)/admin/chatbot/knowledge/page.tsx`.
- New components `components/Admin/Chatbot/TeachAnswerDialog.tsx`, `AnswerGapList.tsx`, `KnowledgeTable.tsx`.
- Buttons in `ChatConversationLive.tsx` ("Flag as weak" on AI replies, "Save as answer" on team replies).
- The sidebar label shows waiting chats + open gaps.

**Behaviour:**
- **Gap row:** the visitor question, the AI reply (collapsed to 3 lines), reason badges (Unsure / 👎 / Flagged), a link to the conversation, and the Teach and Dismiss buttons.
- **Teach dialog:** question (prefilled, editable), answer, an "Also add to the website FAQ" checkbox, and a PII warning when an email or phone pattern is found in the question.
- **Knowledge page:** search box, table (question, answer preview, active toggle, used 30d, last used, edit, delete with confirm).

- [ ] Manual browser check on desktop + mobile admin width:
  1. Give a 👎 to a reply in the widget → it appears in the tab.
  2. Teach an answer → ask the same question again in the widget → the reply uses the taught answer (Review Focus 2).
  3. Deactivate the entry → it is no longer used (Review Focus 4).
- Commit.

### Task 6: Docs and final checks

- [ ] `docs/chatbot.md` gets an "Improving answers" section covering the workflow, what counts as weak, the FAQ checkbox, and why there is no auto-learning.
- [ ] Full suite, tsc, check:actions and lint are all clean. Commit. Remind the user to apply the migration.

## Not in this plan

- Automatic learning from conversations or from visitor corrections.
- Embedding/semantic search: keyword matching first, then revisit if entries grow past a few hundred.
- Answer analytics charts; bulk import of Q&A.
