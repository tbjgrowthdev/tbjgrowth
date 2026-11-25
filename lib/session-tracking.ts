import prisma from "@/lib/prisma";

// Device/session list backing this app's JWT-based auth — see AdminSession's
// schema comment for why this exists alongside (not instead of) NextAuth's
// own unused Session/Account models. Provider-agnostic on purpose: the
// Credentials provider calls createAdminSession from lib/auth.ts's
// authorize(), and a future SSO provider should call it the same way from
// wherever it captures ip/userAgent (NextAuth v4's jwt/session callbacks
// don't receive the raw request, so that capture has to happen
// provider-side, same as it does here).

const TOUCH_THROTTLE_MS = 5 * 60 * 1000;

// A session ends after this long with no request (lastSeenAt is refreshed at
// most every TOUCH_THROTTLE_MS, so the real cut-off is within 5 minutes of it).
export const ADMIN_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
// ...and this long after sign-in no matter how active it is. NextAuth renews
// the JWT cookie on use, so without this cap a busy session never expired.
export const ADMIN_MAX_SESSION_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export async function createAdminSession(userId: string, ip: string | null, userAgent: string | null): Promise<string> {
  const session = await prisma.adminSession.create({
    data: { userId, ip, userAgent },
  });
  return session.id;
}

export type AdminSessionStatus = "active" | "revoked" | "missing" | "expired";

// Single-read replacement for isSessionRevoked + touchAdminSession: one
// AdminSession lookup answers "is this session still valid?" and, only when
// lastSeenAt is older than TOUCH_THROTTLE_MS, refreshes it. A failed read
// throws (fail closed, like isSessionRevoked); a failed refresh is only logged
// (like touchAdminSession). Never cached across requests — callers dedupe per
// render only (see lib/auth-guard.ts).
export async function checkAndTouchAdminSession(sessionId: string | undefined | null): Promise<AdminSessionStatus> {
  if (!sessionId) return "missing";
  const session = await prisma.adminSession.findUnique({ where: { id: sessionId } });
  if (!session) return "missing";
  if (session.revokedAt !== null) return "revoked";
  const now = Date.now();
  if (now - session.lastSeenAt.getTime() >= ADMIN_IDLE_TIMEOUT_MS) return "expired";
  if (session.createdAt && now - session.createdAt.getTime() >= ADMIN_MAX_SESSION_AGE_MS) return "expired";
  if (now - session.lastSeenAt.getTime() >= TOUCH_THROTTLE_MS) {
    try {
      await prisma.adminSession.update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } });
    } catch (error) {
      console.error("Failed to touch admin session:", error);
    }
  }
  return "active";
}

export async function isSessionRevoked(sessionId: string | undefined | null): Promise<boolean> {
  if (!sessionId) return true;
  const session = await prisma.adminSession.findUnique({ where: { id: sessionId } });
  return !session || session.revokedAt !== null;
}

// Called from requireSession() on every authenticated request — throttled
// so it's a write only once per TOUCH_THROTTLE_MS per session, not on every
// single request.
export async function touchAdminSession(sessionId: string | undefined | null): Promise<void> {
  if (!sessionId) return;
  try {
    const session = await prisma.adminSession.findUnique({ where: { id: sessionId } });
    if (!session || Date.now() - session.lastSeenAt.getTime() < TOUCH_THROTTLE_MS) return;
    await prisma.adminSession.update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } });
  } catch (error) {
    console.error("Failed to touch admin session:", error);
  }
}

export async function listAdminSessions(userId: string) {
  return prisma.adminSession.findMany({
    where: { userId, revokedAt: null },
    orderBy: { lastSeenAt: "desc" },
  });
}

export async function revokeAdminSession(sessionId: string, userId: string): Promise<boolean> {
  const session = await prisma.adminSession.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== userId) return false;
  // A revoked device must stop getting push notifications straight away.
  await deletePushDevicesForSession(sessionId);
  await prisma.adminSession.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  return true;
}

/** Called on revoke and on logout (lib/auth.ts events.signOut). */
export async function deletePushDevicesForSession(sessionId: string): Promise<void> {
  await prisma.pushDevice.deleteMany({ where: { adminSessionId: sessionId } });
}

export async function revokeAllOtherAdminSessions(userId: string, keepSessionId: string | undefined | null): Promise<number> {
  // Push devices first (deleteMany works on the Neon HTTP adapter), so the
  // other devices stop getting notifications even if the update below fails.
  await prisma.pushDevice.deleteMany({ where: { userId, adminSessionId: { not: keepSessionId ?? "" } } });
  const result = await prisma.adminSession.updateMany({
    where: { userId, revokedAt: null, id: { not: keepSessionId ?? "" } },
    data: { revokedAt: new Date() },
  });
  return result.count;
}
