// Brute-force protection for the staff login (lib/auth.ts authorize()).
//
// Built on the LoginAttempt log. Three counters over the last 15 minutes:
//   - email: failures for this account, from any IP
//   - ip:    failures from this IP, for any account
//   - pair:  failures for this account from this IP
//
// The rules (decideLoginGate):
//   - pair >= 5            -> blocked. Stops one source guessing one password.
//   - ip >= 20             -> blocked. Stops one source spraying many accounts.
//   - email >= 3 or ip >= 3 -> a Cloudflare Turnstile check is required first.
//
// An account is never locked for everyone. The old rule (5 failures for an
// email from anywhere = 15 minutes locked) let anyone lock any admin out just
// by typing their address with a wrong password. Failures from many IPs now
// only add the Turnstile check, which a real person passes.
//
// If Turnstile isn't configured (no TURNSTILE_SECRET_KEY), the check can't be
// shown, so the old per-email lockout applies instead: never weaker than before.
//
// Fail closed: if the counts can't be read, the login is refused (a database
// problem must not switch the protection off).

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const CAPTCHA_AFTER_FAILURES = 3;
export const PAIR_BLOCK_FAILURES = 5;
export const IP_BLOCK_FAILURES = 20;
/** The pre-Turnstile per-email lockout, used only when Turnstile is not configured. */
export const EMAIL_LOCK_FAILURES = 5;

export type FailureCounts = { email: number; ip: number; pair: number };

export type LoginGate =
  | { kind: "allow" }
  | { kind: "captcha" }
  | { kind: "blocked"; reason: "pair" | "ip" | "email" };

export function decideLoginGate(counts: FailureCounts, captchaAvailable: boolean): LoginGate {
  if (counts.pair >= PAIR_BLOCK_FAILURES) return { kind: "blocked", reason: "pair" };
  if (counts.ip >= IP_BLOCK_FAILURES) return { kind: "blocked", reason: "ip" };
  if (counts.email >= CAPTCHA_AFTER_FAILURES || counts.ip >= CAPTCHA_AFTER_FAILURES) {
    if (captchaAvailable) return { kind: "captcha" };
    if (counts.email >= EMAIL_LOCK_FAILURES) return { kind: "blocked", reason: "email" };
  }
  return { kind: "allow" };
}

/** Lower-cased and trimmed, so "Admin@x.com" and "admin@x.com " count as one account. */
export function normalizeLoginEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** IPs are recorded under this key when the request has no client IP header. */
export const UNKNOWN_IP = "unknown";

type LoginAttemptCounter = {
  count(args: { where: Record<string, unknown> }): Promise<number>;
};

/**
 * Reads the three counters. Throws on a database error: the caller must
 * refuse the login then, not let it through.
 */
export async function countRecentFailures(
  loginAttempt: LoginAttemptCounter,
  email: string,
  ip: string | null,
  now = Date.now(),
): Promise<FailureCounts> {
  const since = { gte: new Date(now - LOGIN_WINDOW_MS) };
  const ipKey = ip ?? UNKNOWN_IP;
  const [emailCount, ipCount, pairCount] = await Promise.all([
    loginAttempt.count({ where: { email, success: false, createdAt: since } }),
    loginAttempt.count({ where: { ip: ipKey, success: false, createdAt: since } }),
    loginAttempt.count({ where: { email, ip: ipKey, success: false, createdAt: since } }),
  ]);
  return { email: emailCount, ip: ipCount, pair: pairCount };
}

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SITE_KEY);
}

/**
 * Checks a Turnstile token with Cloudflare. False on a missing token, a
 * rejected token, or any network/parse error (fail closed).
 */
export async function verifyTurnstileToken(
  token: string | undefined | null,
  ip: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || !token || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch {
    return false;
  }
}

// Messages the login page matches exactly (app/login/LoginForm.tsx).
export const CAPTCHA_REQUIRED = "CAPTCHA_REQUIRED";
export const BLOCKED_MESSAGE = "Too many failed login attempts. Please try again in 15 minutes.";
export const UNAVAILABLE_MESSAGE = "Sign-in is temporarily unavailable. Please try again in a few minutes.";
