"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, Loader2, MessageCircle, Phone, Send, UserRound, X } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { LocaleConfig } from "@/lib/i18n";
import { withLocalePrefix } from "@/lib/i18n";
import { chatStrings } from "@/lib/chatbot/strings";
import { mergeMessages, parseResumeParam } from "@/lib/chatbot/client-utils";
import ChatMessageText from "./ChatMessageText";
import ChatContactForm, { type ContactFormValues } from "./ChatContactForm";

// The site-wide chat (app/(public)/[locale]/layout.tsx). AI answers first;
// "Talk to our team" (or the AI noticing the visitor wants a person) asks for
// an email and flags the chat for the admins, who can take it over from
// /admin/chatbot. While the panel is open and the tab visible it polls every
// 4 s, which is how team replies arrive. When the bot is disabled the panel
// is just the old Call / WhatsApp options.

type UiMessage = {
  id: string;
  role: "USER" | "ASSISTANT" | "AGENT";
  content: string;
  authorName: string | null;
  createdAt: string;
  pending?: boolean;
};

type Meta = {
  enabled: boolean;
  welcome: string;
  withinOfficeHours: boolean;
  mode: "AI" | "HUMAN";
  needsHuman: boolean;
  agentName: string | null;
};

type Session = { id: string; token: string };
type Cta = { showLeadForm: boolean; suggestBooking: boolean; requestHuman: boolean };

const STORAGE_KEY = "tbj-chat";
const POLL_MS = 4000;
const MAX_CHARS = 1000;
const NO_CTA: Cta = { showLeadForm: false, suggestBooking: false, requestHuman: false };

function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Session) : null;
    return parsed?.id && parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

function writeSession(s: Session | null) {
  try {
    if (s) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode / blocked storage: the chat still works for this page view.
  }
}

export default function ChatWidget({ locale, phone }: { locale: Pick<LocaleConfig, "code" | "prefix" | "language" | "dir">; phone?: string | null }) {
  const strings = chatStrings(locale.language);
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [view, setView] = useState<"chat" | "human" | "lead">("chat");
  const [cta, setCta] = useState<Cta>(NO_CTA);
  const [leadSent, setLeadSent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef<Session | null>(null);
  const messagesRef = useRef<UiMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const contactPhone = phone || "";
  const callHref = contactPhone ? `tel:${contactPhone.replace(/[^\d+]/g, "")}` : null;
  const whatsappHref = contactPhone ? `https://wa.me/${contactPhone.replace(/[^\d]/g, "")}` : null;
  const bookHref = withLocalePrefix(locale.prefix, "/book-a-call");
  const privacyHref = withLocalePrefix(locale.prefix, "/privacy-policy");

  const updateSession = useCallback((s: Session | null) => {
    sessionRef.current = s;
    writeSession(s);
  }, []);

  /** Fetches the chat state and any messages newer than the last server one. */
  const poll = useCallback(async () => {
    const s = sessionRef.current;
    const lastServer = [...messagesRef.current].reverse().find((m) => !m.id.startsWith("local-"));
    const params = new URLSearchParams({ locale: locale.code });
    if (s) {
      params.set("id", s.id);
      params.set("token", s.token);
      if (lastServer) params.set("after", lastServer.id);
    }
    try {
      const res = await fetch(`/api/chat?${params}`, { cache: "no-store" });
      if (res.status === 404) {
        updateSession(null);
        setMessages([]);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as Meta & { messages: UiMessage[] };
      setMeta({ enabled: data.enabled, welcome: data.welcome, withinOfficeHours: data.withinOfficeHours, mode: data.mode, needsHuman: data.needsHuman, agentName: data.agentName });
      if (data.messages.length) setMessages((prev) => mergeMessages(prev, data.messages));
    } catch {
      // Offline for a moment: the next poll catches up.
    }
  }, [locale.code, updateSession]);

  // Restore this tab's chat, or the one an offline email's link points to.
  useEffect(() => {
    const url = new URL(window.location.href);
    const resume = parseResumeParam(url.searchParams.get("chat"));
    if (url.searchParams.has("chat")) {
      url.searchParams.delete("chat");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    if (resume) {
      updateSession(resume);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the resume link is only readable after hydration
      setOpen(true);
    } else {
      const stored = readSession();
      if (stored) updateSession(stored);
    }
  }, [updateSession]);

  // Load state on open, then poll while open and visible.
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetching the chat from the server when the panel opens
    void poll();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, poll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    inputRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, view, sending, cta]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;
    if (text.length > MAX_CHARS) return setSendError(strings.tooLongReply);
    setSendError(null);
    setInput("");
    setCta(NO_CTA);
    const localId = `local-${Date.now()}`;
    setMessages((prev) => [...prev, { id: localId, role: "USER", content: text, authorName: null, createdAt: new Date().toISOString(), pending: true }]);
    setSending(true);
    try {
      const s = sessionRef.current;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s?.id ?? null, visitorToken: s?.token ?? null, message: text, locale: locale.code, pagePath: window.location.pathname }),
      });
      const data = await res.json().catch(() => null);
      if (data?.conversationId && data?.visitorToken) updateSession({ id: data.conversationId, token: data.visitorToken });
      if (data?.status === "ok") {
        setCta({ showLeadForm: !!data.showLeadForm, suggestBooking: !!data.suggestBooking, requestHuman: !!data.requestHuman });
        if (data.requestHuman) setView("human");
      }
      await poll();
      // Replies the server didn't store (limits, disabled) are shown locally.
      if (data && data.status !== "ok" && data.status !== "error" && typeof data.reply === "string") {
        setMessages((prev) => [...prev, { id: `local-note-${Date.now()}`, role: "ASSISTANT", content: data.reply, authorName: null, createdAt: new Date().toISOString() }]);
      }
      if (!data) throw new Error("send failed");
    } catch {
      setSendError(strings.sendFailed);
      setMessages((prev) => prev.filter((m) => m.id !== localId));
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const submitHuman = async (v: ContactFormValues) => {
    const s = sessionRef.current;
    try {
      const res = await fetch("/api/chat/human", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s?.id ?? null, visitorToken: s?.token ?? null, email: v.email, name: v.name || null, locale: locale.code, pagePath: window.location.pathname }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.status !== "ok") return false;
      updateSession({ id: data.conversationId, token: data.visitorToken });
      setMeta((m) => (m ? { ...m, needsHuman: true, withinOfficeHours: data.withinOfficeHours } : m));
      setView("chat");
      setCta(NO_CTA);
      return true;
    } catch {
      return false;
    }
  };

  const submitLead = async (v: ContactFormValues) => {
    const s = sessionRef.current;
    if (!s) return false;
    try {
      const res = await fetch("/api/chat/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s.id, visitorToken: s.token, name: v.name, email: v.email, phone: v.phone || null, note: v.note || null }),
      });
      if (!res.ok) return false;
      setLeadSent(true);
      setView("chat");
      setCta(NO_CTA);
      return true;
    } catch {
      return false;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const banner =
    meta?.mode === "HUMAN"
      ? strings.agentJoined.replace("{name}", meta.agentName || strings.teamLabel)
      : meta?.needsHuman
        ? meta.withinOfficeHours
          ? strings.humanNotified
          : strings.humanOffline
        : null;
  const waitingForTeam = meta?.mode === "HUMAN";

  const contactChips = (
    <div className="flex gap-2">
      {callHref && (
        <a href={callHref} className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:border-accent-border">
          <Phone className="w-3.5 h-3.5" /> {strings.callUs}
        </a>
      )}
      {whatsappHref && (
        <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:border-accent-border">
          <FaWhatsapp className="w-3.5 h-3.5 text-green-600" /> {strings.whatsapp}
        </a>
      )}
    </div>
  );

  return (
    <div dir={locale.dir} className="fixed bottom-6 end-6 z-40 flex flex-col items-end gap-3">
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label={strings.title}
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 sm:inset-auto sm:bottom-24 sm:end-6 sm:w-[380px] sm:h-[min(560px,calc(100vh-8rem))] flex flex-col bg-background sm:rounded-2xl shadow-2xl border border-border overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-3 bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white">
              <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-tight truncate">{strings.title}</p>
                <p className="text-xs text-white/80 truncate">{waitingForTeam ? strings.teamLabel : strings.subtitle}</p>
              </div>
              {meta?.enabled !== false && (
                <button type="button" onClick={() => setView(view === "human" ? "chat" : "human")} className="flex items-center gap-1 rounded-full bg-white/15 hover:bg-white/25 px-2.5 py-1 text-xs font-medium">
                  <UserRound className="w-3.5 h-3.5" /> <span className="hidden min-[360px]:inline">{strings.talkToTeam}</span>
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} aria-label={strings.close} className="p-1.5 rounded-full hover:bg-white/20">
                <X className="w-5 h-5" />
              </button>
            </div>

            {meta?.enabled === false ? (
              <div className="flex-1 p-5 flex flex-col justify-center gap-4 text-center">
                <p className="text-sm text-caption">{strings.disabledReply}</p>
                <div className="flex justify-center">{contactChips}</div>
              </div>
            ) : (
              <>
                {banner && <div className="px-4 py-2 text-xs bg-tint text-foreground border-b border-border">{banner}</div>}

                <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3" aria-live="polite">
                  {meta === null && (
                    <div className="flex justify-center py-6">
                      <Loader2 className="w-5 h-5 animate-spin text-caption" />
                    </div>
                  )}
                  {meta && (
                    <Bubble role="ASSISTANT" label={null}>
                      {meta.welcome}
                    </Bubble>
                  )}
                  {messages.map((m) => (
                    <Bubble key={m.id} role={m.role} label={m.role === "AGENT" ? `${m.authorName || strings.teamLabel} · ${strings.teamLabel}` : null} pending={m.pending}>
                      <ChatMessageText text={m.content} localePrefix={locale.prefix} />
                    </Bubble>
                  ))}
                  {sending && !waitingForTeam && (
                    <div className="text-xs text-caption flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {strings.typing}
                    </div>
                  )}
                  {cta.suggestBooking && view === "chat" && (
                    <Link href={bookHref} className="inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white px-4 py-2 text-sm font-semibold">
                      <CalendarDays className="w-4 h-4" /> {strings.bookCall}
                    </Link>
                  )}
                  {cta.showLeadForm && !leadSent && view === "chat" && (
                    <button type="button" onClick={() => setView("lead")} className="block text-sm font-medium text-brand-orange underline underline-offset-2">
                      {strings.leadFormTitle}
                    </button>
                  )}
                  {leadSent && <p className="text-xs text-caption">{strings.leadThanks}</p>}
                  {view === "human" && <ChatContactForm variant="human" strings={strings} privacyHref={privacyHref} onSubmit={submitHuman} onCancel={() => setView("chat")} />}
                  {view === "lead" && <ChatContactForm variant="lead" strings={strings} privacyHref={privacyHref} onSubmit={submitLead} onCancel={() => setView("chat")} />}
                </div>

                <div className="border-t border-border px-3 pt-2.5 pb-3 space-y-2 bg-card">
                  {sendError && <p className="text-xs text-red-600" role="alert">{sendError}</p>}
                  <div className="flex items-end gap-2">
                    <textarea
                      ref={inputRef}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={onKeyDown}
                      rows={1}
                      maxLength={MAX_CHARS + 200}
                      placeholder={strings.placeholder}
                      aria-label={strings.placeholder}
                      className="flex-1 resize-none max-h-32 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-caption focus:outline-none focus:ring-2 focus:ring-brand-orange/40"
                    />
                    <button type="button" onClick={() => void send()} disabled={sending || !input.trim()} aria-label={strings.send} className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-50">
                      <Send className="w-4 h-4 rtl:-scale-x-100" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {contactChips}
                    {input.length > 900 ? (
                      <span className={`text-[11px] ${input.length > MAX_CHARS ? "text-red-600" : "text-caption"}`}>{input.length}/{MAX_CHARS}</span>
                    ) : (
                      <span className="text-[10px] text-caption text-end">{strings.aiNote}</span>
                    )}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        onClick={() => setOpen((v) => !v)}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        aria-label={open ? strings.close : strings.open}
        aria-expanded={open}
        className={`relative items-center justify-center w-14 h-14 rounded-full bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white shadow-xl shadow-brand-orange/30 hover:shadow-2xl hover:shadow-brand-orange/40 transition-shadow duration-300 ${open ? "hidden sm:flex" : "flex"}`}
      >
        {!open && <span className="absolute inset-0 rounded-full bg-brand-orange/40 animate-ping" />}
        <span className="relative">{open ? <X className="w-6 h-6" /> : <MessageCircle className="w-6 h-6" />}</span>
      </motion.button>
    </div>
  );
}

function Bubble({ role, label, pending, children }: { role: UiMessage["role"]; label: string | null; pending?: boolean; children: React.ReactNode }) {
  const mine = role === "USER";
  const style = mine
    ? "bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white rounded-ee-sm"
    : role === "AGENT"
      ? "bg-card border-2 border-accent-border text-foreground rounded-es-sm"
      : "bg-card border border-border text-foreground rounded-es-sm";
  return (
    <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
      {label && <span className="text-[11px] font-medium text-caption mb-0.5 px-1">{label}</span>}
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words ${style} ${pending ? "opacity-70" : ""}`}>{children}</div>
    </div>
  );
}
