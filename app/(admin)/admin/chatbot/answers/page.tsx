import Link from "next/link";
import { ArrowLeft, BookOpen } from "lucide-react";
import PageTitle from "@/components/Admin/PageTitle";
import AnswerGapList from "@/components/Admin/Chatbot/AnswerGapList";
import { listAnswerGaps } from "../../../actions/chatbot";

// AI replies that need a better answer: the model said it wasn't sure, the
// visitor gave a 👎, or an admin flagged it. Teaching an answer adds it to the
// assistant's approved knowledge (USER_MANAGEMENT, like the chat inbox).
export default async function ChatAnswersPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total, pageSize } = await listAnswerGaps(page);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-5 max-w-4xl">
      <Link href="/admin/chatbot" className="inline-flex items-center gap-1 text-sm text-caption hover:text-foreground">
        <ArrowLeft size={14} /> Chat inbox
      </Link>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <PageTitle>Improve Answers</PageTitle>
        <Link href="/admin/chatbot/knowledge" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground hover:border-accent-border">
          <BookOpen size={16} /> Taught answers
        </Link>
      </div>
      <p className="text-sm text-muted">
        Replies the assistant wasn&apos;t sure about, that a visitor marked 👎, or that you flagged. Teach the right answer once and the
        assistant uses it for the same kind of question from then on. Nothing is learned from chats automatically.
      </p>
      <p className="text-sm text-caption">{total} waiting</p>
      <AnswerGapList rows={rows} />
      {pages > 1 && (
        <div className="flex justify-center items-center gap-3 text-sm">
          {page > 1 && <Link href={`/admin/chatbot/answers?page=${page - 1}`} className="underline">Previous</Link>}
          <span className="text-caption">Page {page} of {pages}</span>
          {page < pages && <Link href={`/admin/chatbot/answers?page=${page + 1}`} className="underline">Next</Link>}
        </div>
      )}
    </div>
  );
}
