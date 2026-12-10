import Link from "next/link";
import { Settings, UserRound, Bot, Mail, Circle, GraduationCap, BookOpen } from "lucide-react";
import PageTitle from "@/components/Admin/PageTitle";
import { countOpenAnswerGaps, getChatStats, listChatConversations, type InboxFilter } from "../../actions/chatbot";
import { getChatbotSettings } from "@/lib/chatbot/settings";
import ChatInboxRefresher from "@/components/Admin/Chatbot/ChatInboxRefresher";

const FILTERS: { value: InboxFilter; label: string }[] = [
  { value: "needs_human", label: "Needs human" },
  { value: "live", label: "Live" },
  { value: "all", label: "All" },
];

function timeAgo(date: Date | null): string {
  if (!date) return "—";
  const s = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// The chat inbox. Behind USER_MANAGEMENT (middleware's admin-only prefix and
// every action it calls), like /admin/leads.
export default async function ChatInboxPage({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string }> }) {
  const sp = await searchParams;
  const filter: InboxFilter = sp.filter === "live" || sp.filter === "all" ? sp.filter : "needs_human";
  const page = Math.max(1, Number(sp.page) || 1);
  const [{ rows, total, pageSize }, stats, settings, openGaps] = await Promise.all([listChatConversations({ filter, page }), getChatStats(), getChatbotSettings(), countOpenAnswerGaps()]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (f: InboxFilter, p = 1) => `/admin/chatbot?filter=${f}${p > 1 ? `&page=${p}` : ""}`;

  return (
    <div className="space-y-6">
      <ChatInboxRefresher />
      <div className="flex flex-wrap justify-between items-center gap-4">
        <PageTitle>AI Chatbot</PageTitle>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/chatbot/answers" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground hover:border-accent-border">
            <GraduationCap size={16} /> Improve answers
            {openGaps > 0 && <span className="px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-600 text-white">{openGaps}</span>}
          </Link>
          <Link href="/admin/chatbot/knowledge" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground hover:border-accent-border">
            <BookOpen size={16} /> Taught answers
          </Link>
          <Link href="/admin/chatbot/settings" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground hover:border-accent-border">
            <Settings size={16} /> Settings
          </Link>
        </div>
      </div>

      {!settings.enabled && (
        <div className="rounded-lg border border-yellow-400 bg-yellow-50 dark:bg-yellow-950/30 px-4 py-3 text-sm text-yellow-800 dark:text-yellow-300">
          The chatbot is <strong>off</strong> — visitors only see Call and WhatsApp. Turn it on in <Link href="/admin/chatbot/settings" className="underline">Settings</Link>.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label="Visitor messages (24h)" value={stats.today.toLocaleString()} />
        <Stat label="Visitor messages (30d)" value={stats.last30Days.toLocaleString()} />
        <Stat label="Asked for the team (30d)" value={stats.humanRequests30Days.toLocaleString()} />
        <Stat label="Leads from chat (30d)" value={stats.leads30Days.toLocaleString()} />
        <Stat label="AI cost (30d)" value={stats.cost30DaysUsd === null ? "Unknown" : `$${stats.cost30DaysUsd.toFixed(2)}`} hint={stats.cost30DaysUsd === null ? "A model without a known price was used" : undefined} />
      </div>

      <div className="flex items-center gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={href(f.value)}
            aria-current={filter === f.value ? "page" : undefined}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${filter === f.value ? "bg-brand-orange-deep text-white border-brand-orange-deep" : "bg-background text-muted border-border hover:text-foreground"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="bg-card p-8 rounded-lg text-center text-caption border border-border">
          {filter === "needs_human" ? "Nobody is waiting for the team." : filter === "live" ? "No chat is taken over right now." : "No conversations yet."}
        </div>
      ) : (
        <div className="bg-card rounded-lg border border-border divide-y divide-border">
          {rows.map((r) => (
            <Link key={r.id} href={`/admin/chatbot/${r.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-tint transition-colors">
              <span className={`mt-1 shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${r.mode === "HUMAN" ? "bg-brand-orange/15 text-brand-orange" : "bg-tint text-caption"}`}>
                {r.mode === "HUMAN" ? <UserRound size={16} /> : <Bot size={16} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground truncate">{r.visitorName || r.visitorEmail || "Anonymous visitor"}</span>
                  {r.visitorName && r.visitorEmail && <span className="text-xs text-caption inline-flex items-center gap-1"><Mail size={12} /> {r.visitorEmail}</span>}
                  {r.needsHuman && r.mode === "AI" && <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">Needs human</span>}
                  {r.mode === "HUMAN" && <span className="px-2 py-0.5 rounded-full text-xs bg-brand-orange/15 text-brand-orange">Live · {r.assignedAdminName}</span>}
                  {r.hasLead && <span className="px-2 py-0.5 rounded-full text-xs bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300">Lead</span>}
                </div>
                <p className="text-sm text-muted truncate mt-0.5">{r.lastMessagePreview || "—"}</p>
                <p className="text-xs text-caption mt-0.5">
                  {r.locale} · {r.pagePath}
                </p>
              </div>
              <div className="shrink-0 text-end">
                <p className="text-xs text-caption">{timeAgo(r.lastMessageAt)}</p>
                <p className={`text-xs inline-flex items-center gap-1 mt-1 ${r.visitorOnline ? "text-green-600" : "text-caption"}`}>
                  <Circle size={8} fill="currentColor" /> {r.visitorOnline ? "Online" : "Offline"}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="flex justify-center items-center gap-3 text-sm">
          {page > 1 && <Link href={href(filter, page - 1)} className="underline">Previous</Link>}
          <span className="text-caption">Page {page} of {pages}</span>
          {page < pages && <Link href={href(filter, page + 1)} className="underline">Next</Link>}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-card rounded-lg border border-border p-4" title={hint}>
      <p className="text-xs text-caption">{label}</p>
      <p className="text-2xl font-bold text-foreground mt-1">{value}</p>
    </div>
  );
}
