"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, CalendarDays, Loader2, MessageCircle, Phone, Sparkles, ThumbsDown, ThumbsUp, UserRound, X } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { LocaleConfig } from "@/lib/i18n";
import { withLocalePrefix } from "@/lib/i18n";
import { chatStrings } from "@/lib/chatbot/strings";
import { mergeMessages, parseResumeParam, pollDelay } from "@/lib/chatbot/client-utils";
import ChatMessageText from "./ChatMessageText";
import ChatContactForm, { type ContactFormValues } from "./ChatContactForm";

// The site-wide chat (app/(public)/[locale]/layout.tsx). AI answers first;
// "Talk to our team" (or the AI noticing the visitor wants a person) asks for
// an email and flags the chat for the admins, who can take it over from
// /admin/chatbot. While the panel is open and the tab visible it polls every
// 4 s, which is how team replies arrive. When the bot is disabled the panel
// is just the Call / WhatsApp options. The panel opens as a compact popup
// above the launcher on every screen size, and the launcher stays put at the
// bottom right (it becomes the close button), in every locale.

type UiMessage = {
  id: string;
  role: "USER" | "ASSISTANT" | "AGENT";
  content: string;
  authorName: string | null;
  createdAt: string;
  pending?: boolean;
  feedback?: "UP" | "DOWN" | null;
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
const MAX_CHARS = 1000;
const MAX_PATH = 300;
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

const currentPath = () => window.location.pathname.slice(0, MAX_PATH);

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
  const localSeq = useRef(0);
  // Bumped on every send and every new message; the poll loop measures idle time from it.
  const activityRef = useRef(0);
  const waitingRef = useRef(false);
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
      waitingRef.current = data.mode === "HUMAN" || data.needsHuman;
      if (data.messages.length) {
        activityRef.current++;
        setMessages((prev) => mergeMessages(prev, data.messages));
      }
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

  // Load state on open, then keep polling while open: every 4 s while the chat
  // is active or the visitor waits for the team, slowing down once it's idle
  // (pollDelay). Hidden tabs skip the request but keep the loop alive.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: number | undefined;
    let idleSince = Date.now();
    let seenActivity = activityRef.current;
    const loop = async () => {
      if (cancelled) return;
      if (document.visibilityState === "visible") await poll();
      if (cancelled) return;
      if (activityRef.current !== seenActivity) {
        seenActivity = activityRef.current;
        idleSince = Date.now();
      }
      timer = window.setTimeout(loop, pollDelay(Date.now() - idleSince, waitingRef.current));
    };
    void loop();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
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

  const resizeComposer = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  };

  /** Sends the composer text, or `preset` (a suggestion chip) without touching the composer. */
  const send = async (preset?: string) => {
    const text = (preset ?? input).trim();
    if (!text || sending) return;
    if (text.length > MAX_CHARS) return setSendError(strings.tooLongReply);
    setSendError(null);
    if (preset === undefined) {
      setInput("");
      requestAnimationFrame(() => resizeComposer(inputRef.current));
    }
    setCta(NO_CTA);
    activityRef.current++;
    const localId = `local-${++localSeq.current}`;
    setMessages((prev) => [...prev, { id: localId, role: "USER", content: text, authorName: null, createdAt: new Date().toISOString(), pending: true }]);
    setSending(true);
    try {
      const s = sessionRef.current;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s?.id ?? null, visitorToken: s?.token ?? null, message: text, locale: locale.code, pagePath: currentPath() }),
      });
      const data = await res.json().catch(() => null);
      // A server error (500) or anything without a chat status: show "couldn't send" and give the text back.
      if (!data || typeof data.status !== "string") throw new Error("send failed");
      if (data.conversationId && data.visitorToken) updateSession({ id: data.conversationId, token: data.visitorToken });
      if (data?.status === "ok") {
        setCta({ showLeadForm: !!data.showLeadForm, suggestBooking: !!data.suggestBooking, requestHuman: !!data.requestHuman });
        if (data.requestHuman) setView("human");
      }
      await poll();
      // Replies the server didn't store (limits, disabled) are shown locally.
      if (data.status !== "ok" && data.status !== "error" && typeof data.reply === "string") {
        setMessages((prev) => [...prev, { id: `local-note-${++localSeq.current}`, role: "ASSISTANT", content: data.reply, authorName: null, createdAt: new Date().toISOString() }]);
      }
    } catch {
      setSendError(strings.sendFailed);
      setMessages((prev) => prev.filter((m) => m.id !== localId));
      if (preset === undefined) setInput(text);
    } finally {
      setSending(false);
    }
  };

  /** 👍/👎 on an AI reply: optimistic, reverted if the server refuses. */
  const rate = async (messageId: string, current: UiMessage["feedback"], value: "UP" | "DOWN") => {
    const s = sessionRef.current;
    if (!s) return;
    const next = current === value ? null : value;
    const setLocal = (fb: UiMessage["feedback"]) => setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, feedback: fb } : m)));
    setLocal(next);
    try {
      const res = await fetch("/api/chat/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s.id, visitorToken: s.token, messageId, value: next }),
      });
      if (!res.ok) setLocal(current ?? null);
    } catch {
      setLocal(current ?? null);
    }
  };

  const submitHuman = async (v: ContactFormValues) => {
    const s = sessionRef.current;
    try {
      const res = await fetch("/api/chat/human", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s?.id ?? null, visitorToken: s?.token ?? null, email: v.email, name: v.name || null, locale: locale.code, pagePath: currentPath() }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 429) return strings.limitReply;
      if (!res.ok || data?.status !== "ok") return strings.sendFailed;
      updateSession({ id: data.conversationId, token: data.visitorToken });
      setMeta((m) => (m ? { ...m, needsHuman: true, withinOfficeHours: data.withinOfficeHours } : m));
      setView("chat");
      setCta(NO_CTA);
      return true;
    } catch {
      return strings.sendFailed;
    }
  };

  const submitLead = async (v: ContactFormValues) => {
    const s = sessionRef.current;
    if (!s) return strings.sendFailed;
    try {
      const res = await fetch("/api/chat/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: s.id, visitorToken: s.token, name: v.name, email: v.email, phone: v.phone || null, note: v.note || null }),
      });
      if (res.status === 429) return strings.limitReply;
      if (!res.ok) return strings.sendFailed;
      setLeadSent(true);
      setView("chat");
      setCta(NO_CTA);
      return true;
    } catch {
      return strings.sendFailed;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const humanMode = meta?.mode === "HUMAN";
  const banner = humanMode
    ? strings.agentJoined.replace("{name}", meta?.agentName || strings.teamLabel)
    : meta?.needsHuman
      ? meta.withinOfficeHours
        ? strings.humanNotified
        : strings.humanOffline
      : null;
  const showSuggestions = !!meta?.enabled && messages.length === 0 && view === "chat" && !sending;
  const showTeamButton = !!meta?.enabled && !humanMode && !meta?.needsHuman && view === "chat";
  const headerIcon = "w-9 h-9 rounded-full flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors";
  const pill = "inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-medium text-foreground hover:border-accent-border";

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            dir={locale.dir}
            role="dialog"
            aria-label={strings.title}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            style={{ transformOrigin: "bottom right" }}
            className="fixed z-[60] right-3 left-3 bottom-[5.25rem] h-[min(540px,calc(100dvh-6.5rem))] sm:left-auto sm:right-6 sm:bottom-24 sm:w-[360px] sm:h-[min(540px,calc(100dvh-8rem))] flex flex-col bg-background rounded-2xl border border-border shadow-[0_24px_64px_-16px_rgba(0,0,0,0.5)] overflow-hidden"
          >
            {/* Header */}
            <div className="shrink-0 bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white px-4 py-3.5">
              <div className="flex items-center gap-3">
                <div className="relative shrink-0">
                  <div className="w-10 h-10 rounded-full bg-white/15 ring-1 ring-white/25 flex items-center justify-center">
                    {humanMode ? <UserRound className="w-5 h-5" /> : <Sparkles className="w-5 h-5" />}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-brand-orange-deep" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-tight truncate">{humanMode ? meta?.agentName || strings.teamLabel : strings.title}</p>
                  <p className="text-xs text-white/80 leading-tight mt-0.5">
                    {strings.online} · {humanMode ? strings.teamLabel : strings.subtitle}
                  </p>
                </div>
                <div className="flex items-center shrink-0">
                  {callHref && (
                    <a href={callHref} className={headerIcon} aria-label={strings.callUs} title={strings.callUs}>
                      <Phone className="w-[18px] h-[18px]" />
                    </a>
                  )}
                  {whatsappHref && (
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={headerIcon} aria-label={strings.whatsapp} title={strings.whatsapp}>
                      <FaWhatsapp className="w-[18px] h-[18px]" />
                    </a>
                  )}
                  <button type="button" onClick={() => setOpen(false)} className={headerIcon} aria-label={strings.close} title={strings.close}>
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>

            {meta?.enabled === false ? (
              <div className="flex-1 p-6 flex flex-col items-center justify-center gap-4 text-center">
                <p className="text-sm text-muted">{strings.disabledReply}</p>
                <div className="flex gap-2">
                  {callHref && (
                    <a href={callHref} className={pill}>
                      <Phone className="w-4 h-4" /> {strings.callUs}
                    </a>
                  )}
                  {whatsappHref && (
                    <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={pill}>
                      <FaWhatsapp className="w-4 h-4 text-green-600" /> {strings.whatsapp}
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <>
                {banner && (
                  <div className="shrink-0 flex items-start gap-2 px-4 py-2.5 text-xs bg-tint text-foreground border-b border-border">
                    <UserRound className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-orange" />
                    <span>{banner}</span>
                  </div>
                )}

                <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain px-4 py-5 space-y-4" aria-live="polite">
                  {meta === null ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="w-5 h-5 animate-spin text-caption" />
                    </div>
                  ) : (
                    <Bubble role="ASSISTANT" agentName={null}>
                      {meta.welcome}
                    </Bubble>
                  )}

                  {showSuggestions && (
                    <div className="flex flex-col items-start gap-2 ps-9">
                      {strings.suggestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void send(q)}
                          className="rounded-full border border-accent-border bg-card px-3.5 py-1.5 text-[13px] font-medium text-foreground hover:bg-tint transition-colors text-start"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}

                  {messages.map((m) => (
                    <Bubble
                      key={m.id}
                      role={m.role}
                      agentName={m.role === "AGENT" ? m.authorName || strings.teamLabel : null}
                      pending={m.pending}
                      footer={
                        m.role === "ASSISTANT" && !m.id.startsWith("local-") ? (
                          <Thumbs value={m.feedback ?? null} labels={[strings.helpful, strings.notHelpful]} onRate={(v) => void rate(m.id, m.feedback ?? null, v)} />
                        ) : null
                      }
                    >
                      <ChatMessageText text={m.content} localePrefix={locale.prefix} />
                    </Bubble>
                  ))}

                  {sending && !humanMode && <TypingBubble label={strings.typing} />}

                  {view === "chat" && (cta.suggestBooking || (cta.showLeadForm && !leadSent)) && (
                    <div className="flex flex-wrap gap-2 ps-9">
                      {cta.suggestBooking && (
                        <Link href={bookHref} className="inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white px-4 py-2 text-sm font-semibold shadow-sm">
                          <CalendarDays className="w-4 h-4" /> {strings.bookCall}
                        </Link>
                      )}
                      {cta.showLeadForm && !leadSent && (
                        <button type="button" onClick={() => setView("lead")} className="inline-flex items-center gap-2 rounded-full border border-accent-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-tint">
                          {strings.leadFormTitle}
                        </button>
                      )}
                    </div>
                  )}
                  {leadSent && <p className="text-xs text-caption text-center">{strings.leadThanks}</p>}

                  {view === "human" && <ChatContactForm variant="human" strings={strings} privacyHref={privacyHref} onSubmit={submitHuman} onCancel={() => setView("chat")} />}
                  {view === "lead" && <ChatContactForm variant="lead" strings={strings} privacyHref={privacyHref} onSubmit={submitLead} onCancel={() => setView("chat")} />}
                </div>

                {/* Composer */}
                <div className="shrink-0 border-t border-border bg-card px-3 pt-2.5" style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}>
                  {showTeamButton && (
                    <button type="button" onClick={() => setView("human")} className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted hover:text-foreground hover:border-accent-border transition-colors">
                      <UserRound className="w-3.5 h-3.5" /> {strings.talkToTeam}
                    </button>
                  )}
                  {sendError && (
                    <p className="text-xs text-red-600 mb-1.5" role="alert">
                      {sendError}
                    </p>
                  )}
                  <div className="flex items-end gap-2 rounded-2xl border border-border bg-background ps-3.5 pe-1.5 py-1.5 focus-within:border-accent-border transition-colors">
                    <textarea
                      ref={inputRef}
                      value={input}
                      onChange={(e) => {
                        setInput(e.target.value);
                        resizeComposer(e.target);
                      }}
                      onKeyDown={onKeyDown}
                      rows={1}
                      maxLength={MAX_CHARS + 200}
                      placeholder={strings.placeholder}
                      aria-label={strings.placeholder}
                      className="flex-1 resize-none bg-transparent py-1.5 text-sm text-foreground placeholder:text-caption focus:outline-none max-h-[120px]"
                    />
                    <button
                      type="button"
                      onClick={() => void send()}
                      disabled={sending || !input.trim()}
                      aria-label={strings.send}
                      className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-40 transition-opacity"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                  </div>
                  <p className={`mt-1.5 text-[10.5px] text-center ${input.length > MAX_CHARS ? "text-red-600" : "text-caption"}`}>
                    {input.length > 900 ? `${input.length}/${MAX_CHARS}` : strings.aiNote}
                  </p>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Launcher: always bottom right, whatever the page direction. */}
      <motion.button
        type="button"
        onClick={() => setOpen((v) => !v)}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        aria-label={open ? strings.close : strings.open}
        aria-expanded={open}
        className={`fixed z-[60] right-5 bottom-5 sm:right-6 sm:bottom-6 items-center justify-center w-14 h-14 rounded-full bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white shadow-lg shadow-black/30 hover:shadow-xl transition-shadow flex`}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={open ? "close" : "chat"}
            initial={{ opacity: 0, rotate: -90, scale: 0.6 }}
            animate={{ opacity: 1, rotate: 0, scale: 1 }}
            exit={{ opacity: 0, rotate: 90, scale: 0.6 }}
            transition={{ duration: 0.15 }}
            className="flex"
          >
            {open ? <X className="w-6 h-6" /> : <MessageCircle className="w-6 h-6" />}
          </motion.span>
        </AnimatePresence>
      </motion.button>
    </>
  );
}

function Avatar({ role, agentName }: { role: UiMessage["role"]; agentName: string | null }) {
  if (role === "AGENT") {
    return (
      <span className="shrink-0 w-7 h-7 rounded-full bg-brand-orange text-white text-xs font-semibold flex items-center justify-center" aria-hidden="true">
        {(agentName || "T").trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <span className="shrink-0 w-7 h-7 rounded-full bg-gradient-to-br from-brand-orange-deep to-brand-orange text-white flex items-center justify-center" aria-hidden="true">
      <Sparkles className="w-3.5 h-3.5" />
    </span>
  );
}

function Bubble({ role, agentName, pending, footer, children }: { role: UiMessage["role"]; agentName: string | null; pending?: boolean; footer?: React.ReactNode; children: React.ReactNode }) {
  if (role === "USER") {
    return (
      <div className="flex justify-end">
        <div dir="auto" className={`max-w-[80%] rounded-2xl rounded-ee-md px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange shadow-sm ${pending ? "opacity-70" : ""}`}>
          {children}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-end gap-2">
      <Avatar role={role} agentName={agentName} />
      <div className="min-w-0 max-w-[80%]">
        {role === "AGENT" && agentName && <p className="text-[11px] font-medium text-caption mb-1 px-1">{agentName}</p>}
        <div dir="auto" className={`rounded-2xl rounded-es-md px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground bg-card border shadow-sm ${role === "AGENT" ? "border-accent-border" : "border-border"}`}>{children}</div>
        {footer}
      </div>
    </div>
  );
}

function TypingBubble({ label }: { label: string }) {
  return (
    <div className="flex items-end gap-2" role="status" aria-label={label}>
      <Avatar role="ASSISTANT" agentName={null} />
      <div className="rounded-2xl rounded-es-md bg-card border border-border px-4 py-3 flex gap-1">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="w-1.5 h-1.5 rounded-full bg-caption animate-bounce" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </div>
    </div>
  );
}

function Thumbs({ value, labels, onRate }: { value: "UP" | "DOWN" | null; labels: [string, string]; onRate: (v: "UP" | "DOWN") => void }) {
  const button = (v: "UP" | "DOWN", label: string, Icon: typeof ThumbsUp) => (
    <button
      type="button"
      onClick={() => onRate(v)}
      aria-label={label}
      aria-pressed={value === v}
      title={label}
      className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors ${value === v ? "text-brand-orange bg-tint" : "text-caption hover:text-foreground"}`}
    >
      <Icon className="w-3.5 h-3.5" fill={value === v ? "currentColor" : "none"} />
    </button>
  );
  return (
    <div className="flex gap-0.5 mt-1 ps-1">
      {button("UP", labels[0], ThumbsUp)}
      {button("DOWN", labels[1], ThumbsDown)}
    </div>
  );
}
