import { prisma } from "@/lib/prisma";

// Admin-taught answers (ChatKnowledge) for the website chat. Each chat turn
// looks up the entries whose words overlap the visitor's question and puts
// them first in the AI's context (lib/chatbot/prompt.ts). Lexical matching,
// same approach and weighting as lib/rag/retrieve.ts (question words count
// 3x), but Unicode-aware so Bangla and Arabic questions match too.
// Entries only ever come from an admin saving them (app/(admin)/actions/chatbot.ts).

export type KnowledgeHit = { id: string; question: string; answer: string; score: number };

const MAX_HITS = 3;

function terms(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))];
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

export function scoreKnowledge(entry: { question: string; answer: string }, query: string): number {
  const q = entry.question.toLowerCase();
  const a = entry.answer.toLowerCase();
  return terms(query).reduce((score, term) => score + occurrences(q, term) * 3 + occurrences(a, term), 0);
}

export async function findKnowledge(query: string, limit = MAX_HITS): Promise<KnowledgeHit[]> {
  if (terms(query).length === 0) return [];
  const entries = await prisma.chatKnowledge.findMany({ where: { isActive: true }, select: { id: true, question: true, answer: true } });
  return entries
    .map((e) => ({ ...e, score: scoreKnowledge(e, query) }))
    .filter((e) => e.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

/** One update per entry (updateMany isn't available on the Neon HTTP adapter). */
export async function markKnowledgeUsed(ids: string[], now: Date): Promise<void> {
  for (const id of ids) {
    await prisma.chatKnowledge.update({ where: { id }, data: { usedCount: { increment: 1 }, lastUsedAt: now } });
  }
}
