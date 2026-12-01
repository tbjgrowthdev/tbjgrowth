"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { deleteKnowledge, updateKnowledge, type KnowledgeRow } from "@/app/(admin)/actions/chatbot";
import { withToast } from "@/lib/admin/toast";
import { confirmDialog } from "@/lib/admin/dialog";

const inputClass = "w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm";

function when(d: Date | null) {
  return d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "never";
}

/** The assistant's taught answers: edit, switch on/off, delete. */
export default function KnowledgeTable({ rows }: { rows: KnowledgeRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ question: "", answer: "" });
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (row: KnowledgeRow, patch: Partial<{ question: string; answer: string; isActive: boolean }>, success: string) => {
    setBusy(row.id);
    try {
      const r = await withToast(updateKnowledge(row.id, { question: row.question, answer: row.answer, isActive: row.isActive, ...patch }), { success, error: "Couldn't save" });
      if (r.success) {
        setEditing(null);
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: KnowledgeRow) => {
    if (!(await confirmDialog({ title: "Delete this answer?", text: "The assistant will stop using it. This cannot be undone.", confirmText: "Delete", danger: true }))) return;
    setBusy(row.id);
    try {
      const r = await withToast(deleteKnowledge(row.id), { success: "Answer deleted", error: "Couldn't delete" });
      if (r.success) router.refresh();
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0) {
    return <div className="bg-card p-8 rounded-lg text-center text-caption border border-border">No taught answers yet. Teach one from “Improve answers”.</div>;
  }

  return (
    <div className="bg-card rounded-lg border border-border divide-y divide-border">
      {rows.map((row) => (
        <div key={row.id} className={`p-4 ${row.isActive ? "" : "opacity-60"}`}>
          {editing === row.id ? (
            <div className="space-y-2">
              <input value={draft.question} onChange={(e) => setDraft((d) => ({ ...d, question: e.target.value }))} maxLength={500} className={inputClass} />
              <textarea value={draft.answer} onChange={(e) => setDraft((d) => ({ ...d, answer: e.target.value }))} rows={4} maxLength={2000} className={`${inputClass} resize-y`} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 text-sm text-caption hover:text-foreground">Cancel</button>
                <button type="button" disabled={busy === row.id} onClick={() => void save(row, draft, "Answer updated")} className="px-4 py-1.5 text-sm font-semibold rounded-lg text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-50">
                  Save
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-foreground break-words">{row.question}</p>
                <p className="text-sm text-muted whitespace-pre-wrap break-words mt-1 line-clamp-4">{row.answer}</p>
                <p className="text-xs text-caption mt-1.5">
                  Used {row.usedCount}× · last used {when(row.lastUsedAt)}
                  {row.createdByName ? ` · by ${row.createdByName}` : ""}
                  {row.faqId ? " · also on site FAQ" : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                  <input type="checkbox" checked={row.isActive} disabled={busy === row.id} onChange={(e) => void save(row, { isActive: e.target.checked }, e.target.checked ? "Answer switched on" : "Answer switched off")} className="w-4 h-4" />
                  Active
                </label>
                <button type="button" aria-label="Edit answer" onClick={() => { setDraft({ question: row.question, answer: row.answer }); setEditing(row.id); }} className="p-2 rounded-lg text-caption hover:text-foreground hover:bg-tint">
                  <Pencil size={15} />
                </button>
                <button type="button" aria-label="Delete answer" disabled={busy === row.id} onClick={() => void remove(row)} className="p-2 rounded-lg text-caption hover:text-red-600 hover:bg-tint">
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
