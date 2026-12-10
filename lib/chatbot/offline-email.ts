import { prisma } from "@/lib/prisma";
import { sendChatReplyEmail } from "@/lib/email";
import { getLocaleByCode, withLocalePrefix } from "@/lib/i18n";
import { isVisitorOnline } from "./availability";
import { buildChatReplyEmail } from "./email-template";

// Team replies a visitor never saw in the chat (they left the page) are
// emailed, if the visitor gave an email. Run by the 5-minute scheduled-jobs
// cron. A conversation is emailed only once its newest pending reply is 2
// minutes old, so a few quick replies go out together as one email; a reply
// the widget already showed (seenByVisitorAt) is never emailed.

export const EMAIL_DELAY_MS = 2 * 60_000;

export async function sendPendingChatEmails(now: Date = new Date()): Promise<{ conversations: number; emailed: number }> {
  const pending = await prisma.chatMessage.findMany({
    where: { role: "AGENT", seenByVisitorAt: null, emailedAt: null },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      content: true,
      authorName: true,
      createdAt: true,
      conversation: { select: { id: true, visitorToken: true, locale: true, visitorEmail: true, visitorName: true, lastVisitorSeenAt: true } },
    },
  });

  const byConversation = new Map<string, typeof pending>();
  for (const m of pending) {
    const list = byConversation.get(m.conversation.id) ?? [];
    list.push(m);
    byConversation.set(m.conversation.id, list);
  }
  if (byConversation.size === 0) return { conversations: 0, emailed: 0 };

  const site = await prisma.siteSetting.findFirst();
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "https://tbjgrowthtech.com").replace(/\/+$/, "");
  let emailed = 0;

  for (const messages of byConversation.values()) {
    const c = messages[0].conversation;
    const newest = messages[messages.length - 1].createdAt;
    if (!c.visitorEmail) continue;
    if (isVisitorOnline(c.lastVisitorSeenAt, now)) continue;
    if (now.getTime() - newest.getTime() < EMAIL_DELAY_MS) continue;

    const locale = getLocaleByCode(c.locale);
    const resumeUrl = `${base}${withLocalePrefix(locale?.prefix ?? null, "/")}?chat=${encodeURIComponent(c.id)}.${encodeURIComponent(c.visitorToken)}`;
    const email = buildChatReplyEmail({
      language: locale?.language ?? "en",
      replies: messages.map((m) => ({ authorName: m.authorName, content: m.content })),
      resumeUrl,
      visitorName: c.visitorName,
    });

    const result = await sendChatReplyEmail({ to: c.visitorEmail, replyTo: site?.email ?? undefined, ...email });
    if (!result.success) continue;
    for (const m of messages) await prisma.chatMessage.update({ where: { id: m.id }, data: { emailedAt: now } });
    emailed++;
  }

  return { conversations: byConversation.size, emailed };
}
