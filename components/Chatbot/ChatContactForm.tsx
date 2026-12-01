"use client";

import { useState } from "react";
import Link from "next/link";
import type { ChatStrings } from "@/lib/chatbot/strings";

export type ContactFormValues = { email: string; name: string; phone: string; note: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The two in-chat forms: "talk to our team" (email required, name optional)
// and the lead form the AI can show (name + email required, phone and note optional).
export default function ChatContactForm({
  variant,
  strings,
  privacyHref,
  onSubmit,
  onCancel,
}: {
  variant: "human" | "lead";
  strings: ChatStrings;
  privacyHref: string;
  /** true on success, or the message to show (e.g. the daily limit). */
  onSubmit: (values: ContactFormValues) => Promise<true | string>;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<ContactFormValues>({ email: "", name: "", phone: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof ContactFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues((v) => ({ ...v, [key]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!EMAIL_PATTERN.test(values.email.trim())) return setError(strings.invalidEmail);
    if (variant === "lead" && !values.name.trim()) return setError(strings.nameLabel);
    setError(null);
    setBusy(true);
    try {
      const result = await onSubmit(values);
      if (result !== true) setError(result);
    } finally {
      setBusy(false);
    }
  };

  const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-caption focus:outline-none focus:ring-2 focus:ring-brand-orange/40";
  const label = "block text-xs font-medium text-foreground mb-1";

  return (
    <form onSubmit={submit} className="rounded-xl border border-accent-border bg-card p-3 space-y-2.5" noValidate>
      <div>
        <p className="text-sm font-semibold text-foreground">{variant === "human" ? strings.humanFormTitle : strings.leadFormTitle}</p>
        {variant === "human" && <p className="text-xs text-caption mt-0.5">{strings.humanFormIntro}</p>}
      </div>
      <div>
        <label className={label} htmlFor={`chat-${variant}-email`}>{strings.emailLabel}</label>
        <input id={`chat-${variant}-email`} type="email" autoComplete="email" required maxLength={320} value={values.email} onChange={set("email")} className={field} dir="ltr" />
      </div>
      <div>
        <label className={label} htmlFor={`chat-${variant}-name`}>
          {strings.nameLabel}
          {variant === "human" && <span className="text-caption font-normal"> ({strings.optional})</span>}
        </label>
        <input id={`chat-${variant}-name`} autoComplete="name" maxLength={200} value={values.name} onChange={set("name")} className={field} />
      </div>
      {variant === "lead" && (
        <>
          <div>
            <label className={label} htmlFor="chat-lead-phone">
              {strings.phoneLabel} <span className="text-caption font-normal">({strings.optional})</span>
            </label>
            <input id="chat-lead-phone" type="tel" autoComplete="tel" maxLength={50} value={values.phone} onChange={set("phone")} className={field} dir="ltr" />
          </div>
          <div>
            <label className={label} htmlFor="chat-lead-note">
              {strings.noteLabel} <span className="text-caption font-normal">({strings.optional})</span>
            </label>
            <textarea id="chat-lead-note" rows={2} maxLength={2000} value={values.note} onChange={set("note")} className={`${field} resize-none`} />
          </div>
        </>
      )}
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
      <p className="text-[11px] text-caption">
        {strings.privacyNote}{" "}
        <Link href={privacyHref} className="underline" target="_blank">{strings.privacyLink}</Link>
      </p>
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="px-3 py-1.5 text-sm rounded-lg text-caption hover:text-foreground">{strings.cancel}</button>
        <button type="submit" disabled={busy} className="px-4 py-1.5 text-sm font-semibold rounded-lg text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-60">
          {strings.submit}
        </button>
      </div>
    </form>
  );
}
