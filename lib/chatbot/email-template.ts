import { chatStrings } from "./strings";

// The "you have a reply" email for a visitor who left the chat
// (lib/chatbot/offline-email.ts). Pure, so escaping is unit-tested.

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export type ChatReplyEmailInput = {
  language: string;
  replies: { authorName: string | null; content: string }[];
  resumeUrl: string;
  visitorName: string | null;
};

export function buildChatReplyEmail(input: ChatReplyEmailInput): { subject: string; html: string; text: string } {
  const s = chatStrings(input.language);
  const rtl = input.language === "ar";
  const nl2br = (v: string) => escapeHtml(v).replace(/\r?\n/g, "<br/>");
  const greeting = input.visitorName ? `${escapeHtml(input.visitorName)},` : "";

  const blocks = input.replies
    .map(
      (r) => `
      <div style="margin:0 0 12px;padding:12px 14px;border-radius:10px;background:#FFF5EF;border:1px solid #FFD0B4">
        <div style="font-size:12px;color:#A83A11;margin-bottom:4px">${escapeHtml(r.authorName || s.teamLabel)} · ${escapeHtml(s.teamLabel)}</div>
        <div>${nl2br(r.content)}</div>
      </div>`,
    )
    .join("");

  const html = `
    <div dir="${rtl ? "rtl" : "ltr"}" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;max-width:560px">
      ${greeting ? `<p>${greeting}</p>` : ""}
      <p>${escapeHtml(s.emailIntro)}</p>
      ${blocks}
      <p style="margin:20px 0">
        <a href="${escapeHtml(input.resumeUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#C4491A;color:#ffffff;text-decoration:none;font-weight:bold">${escapeHtml(s.emailContinue)}</a>
      </p>
      <p style="color:#6b7280;font-size:12px">${escapeHtml(s.emailFooter)}</p>
    </div>`;

  const text = [
    input.visitorName ? `${input.visitorName},` : null,
    s.emailIntro,
    "",
    ...input.replies.map((r) => `${r.authorName || s.teamLabel} (${s.teamLabel}):\n${r.content}\n`),
    `${s.emailContinue}: ${input.resumeUrl}`,
    "",
    s.emailFooter,
  ]
    .filter((line) => line !== null)
    .join("\n");

  return { subject: s.emailSubject, html, text };
}
