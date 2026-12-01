"use client";

import { useState } from "react";
import { GraduationCap, AlertTriangle } from "lucide-react";
import { teachAnswer } from "@/app/(admin)/actions/chatbot";
import { withToast } from "@/lib/admin/toast";

const inputClass = "w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm";
const PII = /[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d[\d\s-]{7,}\d/;

/**
 * Teach the chat AI an answer: saved as an approved ChatKnowledge entry the
 * AI uses for matching questions from now on (optionally also a site FAQ).
 * The question is prefilled from the visitor's message, so it may hold
 * personal details — the admin is warned to remove them.
 */
export default function TeachAnswerDialog({
  initialQuestion,
  initialAnswer = "",
  sourceMessageId,
  onDone,
  onCancel,
}: {
  initialQuestion: string;
  initialAnswer?: string;
  sourceMessageId?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [question, setQuestion] = useState(initialQuestion.slice(0, 500));
  const [answer, setAnswer] = useState(initialAnswer.slice(0, 2000));
  const [alsoFaq, setAlsoFaq] = useState(false);
  const [busy, setBusy] = useState(false);
  const hasPii = PII.test(question);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await withToast(teachAnswer({ question, answer, sourceMessageId, alsoFaq }), {
        success: "Answer saved — the assistant will use it from now on",
        error: "Couldn't save the answer",
      });
      if (result.success) onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-3 rounded-xl border border-accent-border bg-background p-4 space-y-3">
      <p className="flex items-center gap-2 font-semibold text-foreground text-sm">
        <GraduationCap size={16} className="text-brand-orange" /> Teach the assistant
      </p>
      <div>
        <label className="block text-xs font-medium text-muted mb-1">Question visitors ask</label>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} className={inputClass} />
        {hasPii && (
          <p className="mt-1 text-xs text-yellow-700 dark:text-yellow-400 flex items-center gap-1">
            <AlertTriangle size={12} /> This looks like it contains an email or phone number. Remove personal details before saving.
          </p>
        )}
      </div>
      <div>
        <label className="block text-xs font-medium text-muted mb-1">Correct answer</label>
        <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={4} maxLength={2000} placeholder="Write the answer the assistant should give." className={`${inputClass} resize-y`} />
        <p className="text-[11px] text-caption mt-1">{answer.length}/2000 · The assistant may reword it, but it will follow it and never contradict it.</p>
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={alsoFaq} onChange={(e) => setAlsoFaq(e.target.checked)} className="w-4 h-4" />
        Also add to the website FAQ (public)
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-3 py-1.5 text-sm rounded-lg text-caption hover:text-foreground">
          Cancel
        </button>
        <button type="submit" disabled={busy || !question.trim() || !answer.trim()} className="px-4 py-1.5 text-sm font-semibold rounded-lg text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-50">
          {busy ? "Saving…" : "Save answer"}
        </button>
      </div>
    </form>
  );
}
