"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bot, Circle, Flag, GraduationCap, Mail, Send, UserRound, Hand, Undo2 } from "lucide-react";
import { flagReply, getChatConversation, handBackToAi, replyToConversation, takeOverConversation, type AdminChatMessage } from "@/app/(admin)/actions/chatbot";
import TeachAnswerDialog from "./TeachAnswerDialog";
import { withToast } from "@/lib/admin/toast";

type Data = NonNullable<Awaited<ReturnType<typeof getChatConversation>>>;

const POLL_MS = 4000;

function time(d: Date | string | null) {
  if (!d) return "";
  return new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// One conversation, live: polls for new messages every 4 s while visible.
// Take over silences the AI; replying also takes over; Hand back lets the AI
// answer the visitor's next message again.
export default function ChatConversationLive({ initial, myId }: { initial: Data; myId: string }) {
  const [conversation, setConversation] = useState(initial.conversation);
  const [messages, setMessages] = useState<AdminChatMessage[]>(initial.messages);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [teachingFrom, setTeachingFrom] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastIdRef = useRef<string | undefined>(initial.messages.at(-1)?.id);

  const refresh = useCallback(async () => {
    try {
      const next = await getChatConversation(conversation.id, lastIdRef.current);
      if (!next) return;
      setConversation(next.conversation);
      if (next.messages.length) {
        lastIdRef.current = next.messages.at(-1)!.id;
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...next.messages.filter((m) => !seen.has(m.id))];
        });
      }
    } catch {
      // Session expired or offline: the next tick (or a reload) recovers.
    }
  }, [conversation.id]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length]);

  const heldByOther = conversation.mode === "HUMAN" && conversation.assignedAdminId && conversation.assignedAdminId !== myId;
  const mine = conversation.mode === "HUMAN" && conversation.assignedAdminId === myId;

  /** The visitor message a reply answered: the latest visitor message before it. */
  const questionBefore = (messageId: string) => {
    const i = messages.findIndex((m) => m.id === messageId);
    for (let j = i - 1; j >= 0; j--) if (messages[j].role === "USER") return messages[j].content;
    return "";
  };

  const flag = async (messageId: string) => {
    const result = await withToast(flagReply(messageId), { success: "Flagged — it's on the Improve answers list", error: "Couldn't flag the reply" });
    if (result.success) setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, flaggedAt: new Date() } : m)));
  };

  const run = async (action: () => Promise<{ success: boolean; error?: string }>, success: string | null, error: string) => {
    setBusy(true);
    try {
      const result = await withToast(action(), { success, error });
      if (result.success) await refresh();
      return result.success;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const text = reply.trim();
    if (!text) return;
    if (await run(() => replyToConversation({ id: conversation.id, content: text }), null, "Couldn't send the reply")) setReply("");
  };

  return (
    <div className="space-y-4">
      <div className="bg-card rounded-xl border border-border p-4 flex flex-wrap items-start gap-4 justify-between">
        <div className="min-w-0 space-y-1">
          <p className="font-semibold text-foreground">{conversation.visitorName || conversation.visitorEmail || "Anonymous visitor"}</p>
          {conversation.visitorEmail && (
            <p className="text-sm text-muted inline-flex items-center gap-1"><Mail size={14} /> {conversation.visitorEmail}</p>
          )}
          <p className="text-xs text-caption">
            {conversation.locale} · started on {conversation.pagePath} · {time(conversation.createdAt)}
          </p>
          <p className={`text-xs inline-flex items-center gap-1 ${conversation.visitorOnline ? "text-green-600" : "text-caption"}`}>
            <Circle size={8} fill="currentColor" /> {conversation.visitorOnline ? "Visitor is in the chat" : `Visitor offline${conversation.visitorEmail ? " — replies will be emailed" : " — no email, replies wait in the chat"}`}
          </p>
          {conversation.leadId && (
            <Link href="/admin/leads" className="text-xs underline text-brand-orange">Lead created</Link>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${conversation.mode === "HUMAN" ? "bg-brand-orange/15 text-brand-orange" : conversation.needsHuman ? "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300" : "bg-tint text-caption"}`}>
            {conversation.mode === "HUMAN" ? `Live · ${conversation.assignedAdminName ?? ""}` : conversation.needsHuman ? "Needs human · AI answering" : "AI answering"}
          </span>
          <div className="flex gap-2">
            {conversation.mode === "AI" && (
              <button type="button" disabled={busy} onClick={() => run(() => takeOverConversation(conversation.id), "You took over — the AI is paused", "Couldn't take over")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-60">
                <Hand size={15} /> Take over
              </button>
            )}
            {heldByOther && (
              <button type="button" disabled={busy} onClick={() => run(() => takeOverConversation(conversation.id, true), "You took over", "Couldn't take over")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-border bg-background disabled:opacity-60">
                <Hand size={15} /> Take over from {conversation.assignedAdminName}
              </button>
            )}
            {conversation.mode === "HUMAN" && !heldByOther && (
              <button type="button" disabled={busy} onClick={() => run(() => handBackToAi(conversation.id), "Handed back — the AI answers next", "Couldn't hand back")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-border bg-background disabled:opacity-60">
                <Undo2 size={15} /> Hand back to AI
              </button>
            )}
          </div>
        </div>
      </div>

      <div ref={listRef} className="bg-card rounded-xl border border-border p-4 space-y-3 max-h-[60vh] overflow-y-auto">
        {messages.length === 0 && <p className="text-sm text-caption text-center py-6">No messages yet.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.role === "USER" ? "items-start" : "items-end"}`}>
            <span className="text-[11px] text-caption mb-0.5 inline-flex items-center gap-1">
              {m.role === "USER" ? <UserRound size={11} /> : m.role === "AGENT" ? <UserRound size={11} /> : <Bot size={11} />}
              {m.role === "USER" ? "Visitor" : m.role === "AGENT" ? m.authorName || "Team" : "AI"} · {time(m.createdAt)}
              {m.role === "ASSISTANT" && m.costUsd !== null && ` · $${m.costUsd.toFixed(4)}`}
              {m.role === "AGENT" && (m.seenByVisitorAt ? " · seen" : m.emailedAt ? " · emailed" : " · not seen yet")}
            </span>
            <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${m.role === "USER" ? "bg-tint text-foreground" : m.role === "AGENT" ? "bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white" : "bg-background border border-border text-foreground"}`}>
              {m.content}
            </div>
            {m.error && <span className="text-[11px] text-red-600 mt-0.5">AI error: {m.error}</span>}
            {m.role === "ASSISTANT" && m.provider && !m.error && (
              <div className="flex flex-wrap items-center justify-end gap-2 mt-1 text-[11px]">
                {m.unsure && <span className="px-1.5 py-0.5 rounded-full bg-yellow-100 text-yellow-800 dark:bg-yellow-950/40 dark:text-yellow-300">AI unsure</span>}
                {m.feedback === "DOWN" && <span className="px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">👎 Visitor</span>}
                {m.feedback === "UP" && <span className="px-1.5 py-0.5 rounded-full bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-300">👍 Visitor</span>}
                {m.gapResolvedAt ? (
                  <span className="text-caption">answer improved</span>
                ) : m.flaggedAt ? (
                  <Link href="/admin/chatbot/answers" className="underline text-brand-orange">flagged — improve it</Link>
                ) : (
                  <button type="button" onClick={() => void flag(m.id)} className="inline-flex items-center gap-1 text-caption hover:text-foreground">
                    <Flag size={11} /> Flag as weak
                  </button>
                )}
              </div>
            )}
            {m.role === "AGENT" &&
              (teachingFrom === m.id ? (
                <div className="w-full max-w-xl">
                  <TeachAnswerDialog initialQuestion={questionBefore(m.id)} initialAnswer={m.content} onCancel={() => setTeachingFrom(null)} onDone={() => setTeachingFrom(null)} />
                </div>
              ) : (
                <button type="button" onClick={() => setTeachingFrom(m.id)} className="mt-1 inline-flex items-center gap-1 text-[11px] text-caption hover:text-foreground">
                  <GraduationCap size={11} /> Save as answer
                </button>
              ))}
          </div>
        ))}
      </div>

      {heldByOther ? (
        <p className="text-sm text-caption">{conversation.assignedAdminName} is handling this chat. Take it over to reply.</p>
      ) : (
        <div className="bg-card rounded-xl border border-border p-3 space-y-2">
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send();
            }}
            rows={3}
            maxLength={2000}
            placeholder={mine ? "Reply to the visitor…" : "Reply to the visitor (this takes the chat over and pauses the AI)…"}
            className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm resize-y"
          />
          <div className="flex items-center justify-between">
            <span className="text-xs text-caption">Ctrl + Enter to send · {reply.length}/2000</span>
            <button type="button" disabled={busy || !reply.trim()} onClick={() => void send()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-50">
              <Send size={15} /> Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
