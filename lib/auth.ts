import { NextAuthOptions } from "next-auth";
import { getNextAuthSecret } from "@/lib/env";
import CredentialsProvider from "next-auth/providers/credentials";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { ALL_ROLES } from "@/lib/permissions";
import { verifyTotpCode, verifyAndConsumeBackupCode } from "@/lib/totp";
import { createAdminSession, deletePushDevicesForSession } from "@/lib/session-tracking";
import { sendAccountLockedNotification } from "@/lib/email";
import {
  BLOCKED_MESSAGE,
  CAPTCHA_AFTER_FAILURES,
  CAPTCHA_REQUIRED,
  LOGIN_WINDOW_MS,
  UNAVAILABLE_MESSAGE,
  UNKNOWN_IP,
  countRecentFailures,
  decideLoginGate,
  isTurnstileConfigured,
  normalizeLoginEmail,
  verifyTurnstileToken,
} from "@/lib/login-protection";
import { withinRateLimit } from "@/lib/rate-limit";

async function logAttempt(email: string, success: boolean, ip: string | null) {
  try {
    await prisma.loginAttempt.create({ data: { email, success, ip: ip ?? UNKNOWN_IP } });
  } catch (error) {
    console.error("Failed to log login attempt:", error);
  }
}

// Cloudflare sets cf-connecting-ip on every request it proxies, and a client
// can't override it there. x-forwarded-for is only the fallback for local dev
// (plain `next dev`, no Cloudflare in front).
function extractIp(headers: Record<string, string> | undefined | null): string | null {
  if (!headers) return null;
  return headers["cf-connecting-ip"] || headers["x-forwarded-for"]?.split(",")[0]?.trim() || null;
}

function extractUserAgent(headers: Record<string, string> | undefined | null): string | null {
  if (!headers) return null;
  return headers["user-agent"] || null;
}

// Emails the account owner once, when failures for it first reach the point
// where the Turnstile check (or, without Turnstile, the lockout) kicks in.
// Only called for accounts that exist, so typing a stranger's address on the
// login page never sends them mail.
async function notifyIfJustFlagged(email: string) {
  try {
    const recentFailures = await prisma.loginAttempt.count({
      where: { email, success: false, createdAt: { gte: new Date(Date.now() - LOGIN_WINDOW_MS) } },
    });
    if (recentFailures === CAPTCHA_AFTER_FAILURES) {
      await sendAccountLockedNotification({ email, windowMinutes: LOGIN_WINDOW_MS / 60000 });
    }
  } catch (error) {
    console.error("Failed to check/send lockout notification:", error);
  }
}

// Brute-force rules (per IP, per email, per email+IP, Turnstile, fail closed)
// are in lib/login-protection.ts.

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Admin Login",
      credentials: {
        email: { label: "Email", type: "email", placeholder: "admin@example.com" },
        password: { label: "Password", type: "password" },
        // Populated only on the login page's second step, once the server
        // has told it this account needs a code — see the "2FA_REQUIRED"
        // sentinel below and app/login/LoginForm.tsx.
        totpCode: { label: "Authenticator code", type: "text" },
        backupCode: { label: "Backup code", type: "text" },
        // Cloudflare Turnstile token, sent once the server has answered
        // "CAPTCHA_REQUIRED" (lib/login-protection.ts).
        turnstileToken: { label: "Verification", type: "text" },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Missing email or password");
        }
        if (credentials.email.length > 320 || credentials.password.length > 1024) {
          throw new Error("Invalid credentials");
        }

        const ip = extractIp(req?.headers as Record<string, string> | undefined);
        const userAgent = extractUserAgent(req?.headers as Record<string, string> | undefined);
        const typedEmail = credentials.email.trim();
        const email = normalizeLoginEmail(typedEmail);

        // Cloudflare's per-IP limiter counts every attempt, successful ones
        // too. It's approximate and per location; the database counts below
        // are the real rule.
        if (!(await withinRateLimit("LOGIN_IP_LIMITER", ip ?? UNKNOWN_IP))) {
          throw new Error(BLOCKED_MESSAGE);
        }

        let counts;
        try {
          counts = await countRecentFailures(prisma.loginAttempt, email, ip);
        } catch (error) {
          // Fail closed: without the counts there is no brute-force protection.
          console.error("Failed to read login attempts:", error);
          throw new Error(UNAVAILABLE_MESSAGE);
        }
        const gate = decideLoginGate(counts, isTurnstileConfigured());
        if (gate.kind === "blocked") throw new Error(BLOCKED_MESSAGE);
        if (gate.kind === "captcha" && !(await verifyTurnstileToken(credentials.turnstileToken, ip))) {
          // Not logged as a failure: no password was checked.
          throw new Error(CAPTCHA_REQUIRED);
        }

        // Login never creates accounts. There used to be a "first login on an
        // empty User table becomes SUPER_ADMIN" shortcut here, which handed
        // the top role to whoever reached /login first after a database
        // reset, restore or migration. The first Super Admin is now created
        // by someone with database credentials: `npm run admin:create`
        // (scripts/create-super-admin.mjs, see docs/admin-roles.md).
        // Looked up as typed first (existing accounts may have mixed case).
        const user =
          (await prisma.user.findUnique({ where: { email: typedEmail } })) ??
          (email !== typedEmail ? await prisma.user.findUnique({ where: { email } }) : null);

        if (!user || !user.password || !ALL_ROLES.includes(user.role)) {
          await logAttempt(email, false, ip);
          throw new Error("Invalid credentials");
        }

        const isPasswordValid = await bcrypt.compare(credentials.password, user.password);

        if (!isPasswordValid) {
          await logAttempt(email, false, ip);
          await notifyIfJustFlagged(email);
          throw new Error("Invalid credentials");
        }

        if (user.twoFactorEnabled) {
          const totpCode = credentials.totpCode?.trim();
          const backupCode = credentials.backupCode?.trim();

          if (!totpCode && !backupCode) {
            // Password was correct — don't log this as a failure, the
            // client is about to immediately retry with a code. The
            // sentinel string is matched exactly by app/login/LoginForm.tsx.
            throw new Error("2FA_REQUIRED");
          }

          let twoFactorValid = false;
          if (totpCode && user.twoFactorSecret) {
            twoFactorValid = verifyTotpCode(user.twoFactorSecret, totpCode, user.email!);
          } else if (backupCode) {
            const result = await verifyAndConsumeBackupCode(user.twoFactorBackupCodes, backupCode);
            twoFactorValid = result.valid;
            if (result.valid) {
              await prisma.user.update({ where: { id: user.id }, data: { twoFactorBackupCodes: result.remaining } });
            }
          }

          if (!twoFactorValid) {
            await logAttempt(email, false, ip);
            await notifyIfJustFlagged(email);
            throw new Error("Invalid two-factor code");
          }
        }

        await logAttempt(email, true, ip);
        const sessionId = await createAdminSession(user.id, ip, userAgent);
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          sessionId,
        };
      }
    })
  ],
  pages: {
    signIn: '/login',
    error: '/login', // Redirect back to login on error
  },
  callbacks: {
    async session({ session, token }) {
      if (session.user && token) {
        session.user.id = token.sub as string;
        session.user.role = token.role as string;
        session.user.sessionId = token.sessionId;
      }
      return session;
    },
    async jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.sessionId = (user as { sessionId?: string }).sessionId;
      }
      return token;
    },
  },
  events: {
    // Logging out on a phone must stop that phone getting push notifications.
    // The TBJ Admin app also unregisters its token itself before signing out
    // (components/Admin/LogoutButton.tsx); this covers every other sign-out.
    async signOut({ token }) {
      const sessionId = (token as { sessionId?: string } | null)?.sessionId;
      if (!sessionId) return;
      try {
        await deletePushDevicesForSession(sessionId);
      } catch (error) {
        console.error("Failed to remove push devices on sign-out:", error);
      }
    },
  },
  session: {
    strategy: "jwt",
    // The cookie's own lifetime. lib/session-tracking.ts also ends a session
    // after ADMIN_IDLE_TIMEOUT_MS without activity and ADMIN_MAX_SESSION_AGE_MS
    // after sign-in, whichever comes first.
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  // A getter so the secret is resolved per request, not when this module
  // loads (which also happens during `next build`). See lib/env.ts.
  get secret() {
    return getNextAuthSecret();
  },
};
