import Link from "next/link";
import { ArrowLeft, GraduationCap } from "lucide-react";
import PageTitle from "@/components/Admin/PageTitle";
import KnowledgeTable from "@/components/Admin/Chatbot/KnowledgeTable";
import { listKnowledge } from "../../../actions/chatbot";

// Answers admins taught the chat assistant (ChatKnowledge). Active ones are
// retrieved for matching visitor questions and put first in the AI's context.
export default async function ChatKnowledgePage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const sp = await searchParams;
  const search = (sp.q ?? "").slice(0, 100);
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total, pageSize } = await listKnowledge({ search, page });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => `/admin/chatbot/knowledge?${new URLSearchParams({ ...(search ? { q: search } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;

  return (
    <div className="space-y-5 max-w-4xl">
      <Link href="/admin/chatbot" className="inline-flex items-center gap-1 text-sm text-caption hover:text-foreground">
        <ArrowLeft size={14} /> Chat inbox
      </Link>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <PageTitle>Taught Answers</PageTitle>
        <Link href="/admin/chatbot/answers" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground hover:border-accent-border">
          <GraduationCap size={16} /> Improve answers
        </Link>
      </div>
      <form className="flex gap-2" action="/admin/chatbot/knowledge">
        <input name="q" defaultValue={search} placeholder="Search questions and answers…" className="flex-1 px-4 py-2 border border-border rounded-lg bg-background text-foreground text-sm" />
        <button type="submit" className="px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium">Search</button>
      </form>
      <p className="text-sm text-caption">{total} answer{total === 1 ? "" : "s"}</p>
      <KnowledgeTable rows={rows} />
      {pages > 1 && (
        <div className="flex justify-center items-center gap-3 text-sm">
          {page > 1 && <Link href={href(page - 1)} className="underline">Previous</Link>}
          <span className="text-caption">Page {page} of {pages}</span>
          {page < pages && <Link href={href(page + 1)} className="underline">Next</Link>}
        </div>
      )}
    </div>
  );
}
