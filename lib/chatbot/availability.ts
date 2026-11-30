// Pure time rules for the chat's human handoff: office hours (in the
// admin-chosen timezone), whether the visitor is still in the chat, and
// when a HUMAN-mode conversation goes back to the AI.

export type OfficeHours = { officeTimezone: string; officeDays: number[]; officeStart: string; officeEnd: string };

/** A widget polls every 4 s while open; 60 s without a poll means they left. */
export const VISITOR_ONLINE_WINDOW_MS = 60_000;

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function minutesOf(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** Start inclusive, end exclusive. Bad settings (unknown timezone, malformed time) read as closed. */
export function isWithinOfficeHours(now: Date, s: OfficeHours): boolean {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: s.officeTimezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    return false;
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = WEEKDAY[get("weekday")];
  if (day === undefined || !s.officeDays.includes(day)) return false;
  const current = Number(get("hour")) * 60 + Number(get("minute"));
  const start = minutesOf(s.officeStart);
  const end = minutesOf(s.officeEnd);
  if (start === null || end === null) return false;
  return current >= start && current < end;
}

export function isVisitorOnline(lastSeenAt: Date | null, now: Date): boolean {
  return !!lastSeenAt && now.getTime() - lastSeenAt.getTime() <= VISITOR_ONLINE_WINDOW_MS;
}

/** HUMAN mode with no team message (or, before the first one, since takeover) for `minutes`. */
export function shouldAutoHandBack(c: { mode: "AI" | "HUMAN"; lastAgentMsgAt: Date | null; humanSince: Date | null }, now: Date, minutes: number): boolean {
  if (c.mode !== "HUMAN") return false;
  const since = c.lastAgentMsgAt ?? c.humanSince;
  if (!since) return true;
  return now.getTime() - since.getTime() > minutes * 60_000;
}
