"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GraduationCap, X } from "lucide-react";
import { dismissAnswerGap, type AnswerGapRow } from "@/app/(admin)/actions/chatbot";
import { withToast } from "@/lib/admin/toast";
import TeachAnswerDialog from "./TeachAnswerDialog";

const REASON: Record<string, { label: string; className: string }> = {
  unsure: { label: "AI unsure", className: "bg-yellow-100 text-yellow-800 dark:bg-yellow-950/40 dark:text-yellow-300" },
  down: { label: "👎 Visitor", className: "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300" },
  flagged: { label: "Flagged", className: "bg-brand-orange/15 text-brand-orange" },
};

/** The "Needs better answer" list: teach the right answer, or dismiss. */
export default function AnswerGapList({ rows }: { rows: AnswerGapRow[] }) {
  const router = useRouter();
  const [teaching, setTeaching] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const dismiss = async (id: string) => {
    setBusy(id);
    try {
      const r = await withToast(dismissAnswerGap(id), { success: "Dismissed", error: "Couldn't dismiss" });
      if (r.success) router.refresh();
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) {
    return <div className="bg-card p-8 rounded-lg text-center text-caption border border-border">No weak answers right now. 🎉</div>;
  }

  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.messageId} className="bg-card rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            {r.reasons.map((reason) => (
              <span key={reason} className={`px-2 py-0.5 rounded-full text-xs ${REASON[reason].className}`}>
                {REASON[reason].label}
              </span>
            ))}
            <span className="text-xs text-caption">{new Date(r.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            <Link href={`/admin/chatbot/${r.conversationId}`} className="text-xs underline text-caption hover:text-foreground ms-auto">
              Open conversation
            </Link>
          </div>
          <p className="text-xs text-caption">Visitor asked</p>
          <p className="text-sm font-medium text-foreground whitespace-pre-wrap break-words">{r.question || "—"}</p>
          <p className="text-xs text-caption mt-2">Assistant replied</p>
          <p className="text-sm text-muted whitespace-pre-wrap break-words line-clamp-3">{r.reply}</p>

          {teaching === r.messageId ? (
            <TeachAnswerDialog
              initialQuestion={r.question}
              sourceMessageId={r.messageId}
              onCancel={() => setTeaching(null)}
              onDone={() => {
                setTeaching(null);
                router.refresh();
              }}
            />
          ) : (
            <div className="flex gap-2 mt-3">
              <button type="button" onClick={() => setTeaching(r.messageId)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange">
                <GraduationCap size={15} /> Teach answer
              </button>
              <button type="button" disabled={busy === r.messageId} onClick={() => void dismiss(r.messageId)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm border border-border bg-background text-muted hover:text-foreground disabled:opacity-50">
                <X size={15} /> Dismiss
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
