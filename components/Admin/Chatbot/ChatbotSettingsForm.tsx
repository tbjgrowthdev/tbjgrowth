"use client";

import { useState } from "react";
import { saveChatbotSettings } from "@/app/(admin)/actions/chatbot";
import { withToast } from "@/lib/admin/toast";
import type { ResolvedChatbotSettings } from "@/lib/chatbot/defaults";
import { DEFAULT_WELCOME } from "@/lib/chatbot/defaults";

const inputClass = "w-full px-4 py-2 border border-border rounded-lg bg-background text-foreground";
const labelClass = "block text-sm font-medium text-muted mb-1";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function ChatbotSettingsForm({
  initial,
  providers,
  timezones,
}: {
  initial: ResolvedChatbotSettings;
  providers: { value: string; label: string }[];
  timezones: string[];
}) {
  const [s, setS] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ResolvedChatbotSettings>(key: K, value: ResolvedChatbotSettings[K]) => setS((prev) => ({ ...prev, [key]: value }));
  const toggleDay = (d: number) => set("officeDays", s.officeDays.includes(d) ? s.officeDays.filter((x) => x !== d) : [...s.officeDays, d].sort());

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await withToast(saveChatbotSettings({ ...s, model: s.provider ? s.model : null }), { success: "Chatbot settings saved", error: "Couldn't save chatbot settings" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-6">
      <section className="bg-card p-5 rounded-xl border border-border space-y-4">
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} className="mt-1 w-4 h-4 accent-[var(--color-brand-orange)]" />
          <span>
            <span className="font-semibold text-foreground">Chatbot is on</span>
            <span className="block text-sm text-caption">When off, the site&apos;s chat button only offers Call and WhatsApp.</span>
          </span>
        </label>
        <div>
          <label className={labelClass} htmlFor="cb-cap">AI replies per day (all visitors)</label>
          <input id="cb-cap" type="number" min={0} max={10000} value={s.dailyMessageCap} onChange={(e) => set("dailyMessageCap", Number(e.target.value))} className={inputClass} />
          <p className="text-xs text-caption mt-1">Caps the AI bill. Past the cap visitors are offered Call, WhatsApp and the team.</p>
        </div>
      </section>

      <section className="bg-card p-5 rounded-xl border border-border space-y-4">
        <h2 className="font-semibold text-foreground">AI model</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass} htmlFor="cb-provider">Provider</label>
            <select id="cb-provider" value={s.provider ?? ""} onChange={(e) => set("provider", e.target.value || null)} className={inputClass}>
              <option value="">Same as Settings → AI Provider</option>
              {providers.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="cb-model">Model</label>
            <input id="cb-model" value={s.model ?? ""} disabled={!s.provider} onChange={(e) => set("model", e.target.value || null)} placeholder={s.provider ? "Provider default" : "—"} className={`${inputClass} font-mono text-sm disabled:opacity-50`} />
          </div>
        </div>
        <p className="text-xs text-caption">A fast, low-cost model is usually best for chat. The API key comes from Settings → AI Provider.</p>
      </section>

      <section className="bg-card p-5 rounded-xl border border-border space-y-4">
        <h2 className="font-semibold text-foreground">What the bot says</h2>
        {(["En", "Bn", "Ar"] as const).map((lang) => {
          const key = `welcome${lang}` as const;
          const placeholder = DEFAULT_WELCOME[lang.toLowerCase() as "en" | "bn" | "ar"];
          return (
            <div key={lang}>
              <label className={labelClass} htmlFor={`cb-${key}`}>Welcome message ({lang === "En" ? "English" : lang === "Bn" ? "Bangla" : "Arabic"})</label>
              <textarea id={`cb-${key}`} rows={2} maxLength={500} dir={lang === "Ar" ? "rtl" : undefined} value={s[key] ?? ""} placeholder={placeholder} onChange={(e) => set(key, e.target.value || null)} className={inputClass} />
            </div>
          );
        })}
        <div>
          <label className={labelClass} htmlFor="cb-extra">Extra instructions for the AI</label>
          <textarea id="cb-extra" rows={4} maxLength={4000} value={s.extraInstructions ?? ""} onChange={(e) => set("extraInstructions", e.target.value || null)} placeholder="e.g. Mention our free website audit when someone asks about SEO." className={inputClass} />
          <p className="text-xs text-caption mt-1">The bot answers from your approved Services, Pricing, Case Studies, FAQ and Brand Knowledge Base. Keep those up to date for better answers.</p>
        </div>
      </section>

      <section className="bg-card p-5 rounded-xl border border-border space-y-4">
        <h2 className="font-semibold text-foreground">Office hours (talk to our team)</h2>
        <div>
          <label className={labelClass} htmlFor="cb-tz">Timezone</label>
          <select id="cb-tz" value={s.officeTimezone} onChange={(e) => set("officeTimezone", e.target.value)} className={inputClass}>
            {timezones.map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
        </div>
        <div>
          <span className={labelClass}>Working days</span>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d, i) => (
              <button
                type="button"
                key={d}
                onClick={() => toggleDay(i)}
                aria-pressed={s.officeDays.includes(i)}
                className={`px-3 py-1.5 rounded-full text-sm border ${s.officeDays.includes(i) ? "bg-brand-orange-deep text-white border-brand-orange-deep" : "bg-background text-muted border-border"}`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelClass} htmlFor="cb-start">Opens</label>
            <input id="cb-start" type="time" value={s.officeStart} onChange={(e) => set("officeStart", e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="cb-end">Closes</label>
            <input id="cb-end" type="time" value={s.officeEnd} onChange={(e) => set("officeEnd", e.target.value)} className={inputClass} />
          </div>
        </div>
        <p className="text-xs text-caption">Outside these hours, visitors who ask for the team are told you&apos;ll reply by email on the next working day.</p>
        <div>
          <label className={labelClass} htmlFor="cb-handback">Hand back to the AI after (minutes without a team reply)</label>
          <input id="cb-handback" type="number" min={5} max={240} value={s.handbackMinutes} onChange={(e) => set("handbackMinutes", Number(e.target.value))} className={inputClass} />
        </div>
      </section>

      <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-lg font-semibold text-white bg-gradient-to-br from-brand-orange-deep to-brand-orange disabled:opacity-60">
        {saving ? "Saving…" : "Save settings"}
      </button>
    </form>
  );
}
