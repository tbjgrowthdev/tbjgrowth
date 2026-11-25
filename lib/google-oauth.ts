import prisma from "@/lib/prisma";
import { decryptToken, encryptToken, isEncryptedToken } from "@/lib/google-token-crypto";

const SCOPES = [
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

function getRedirectUri() {
  const baseUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
  return `${baseUrl}/api/google/callback`;
}

export function getGoogleAuthUrl(state: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID is not configured");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeCodeForTokens(code: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Google OAuth credentials are not configured");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: getRedirectUri(),
      grant_type: "authorization_code",
    }),
  });

  if (!res.ok) {
    // Status only: Google's error body can echo request details.
    throw new Error(`Token exchange failed: HTTP ${res.status}`);
  }

  return res.json() as Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope: string;
    token_type: string;
  }>;
}

async function refreshAccessToken(refreshToken: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Google OAuth credentials are not configured");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    throw new Error(`Token refresh failed: HTTP ${res.status}`);
  }

  return res.json() as Promise<{ access_token: string; expires_in: number }>;
}

/** Returns a valid access token for the connected Google account, refreshing it if expired. Returns null if not connected. */
export async function getValidAccessToken(): Promise<string | null> {
  const integration = await prisma.googleIntegration.findFirst();
  if (!integration) return null;

  let accessToken: string;
  let refreshToken: string;
  try {
    accessToken = decryptToken(integration.accessToken);
    refreshToken = decryptToken(integration.refreshToken);
  } catch (error) {
    // Wrong/rotated INTEGRATION_ENCRYPTION_KEY or a damaged value. The admin
    // has to reconnect Google; never fall back to sending ciphertext.
    console.error("Failed to decrypt stored Google tokens:", error instanceof Error ? error.message : error);
    return null;
  }

  const isExpired = integration.expiresAt <= new Date(Date.now() + 60_000); // refresh 1 min early
  if (!isExpired) {
    // Tokens saved before encryption existed are re-saved encrypted on first use.
    if (!isEncryptedToken(integration.accessToken) || !isEncryptedToken(integration.refreshToken)) {
      await encryptLegacyTokens(integration.id, accessToken, refreshToken);
    }
    return accessToken;
  }

  try {
    const refreshed = await refreshAccessToken(refreshToken);
    await prisma.googleIntegration.update({
      where: { id: integration.id },
      data: {
        accessToken: encryptToken(refreshed.access_token),
        refreshToken: encryptToken(refreshToken),
        expiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
      },
    });
    return refreshed.access_token;
  } catch (error) {
    console.error("Failed to refresh Google access token:", error);
    return null;
  }
}

async function encryptLegacyTokens(id: string, accessToken: string, refreshToken: string) {
  try {
    await prisma.googleIntegration.update({
      where: { id },
      data: { accessToken: encryptToken(accessToken), refreshToken: encryptToken(refreshToken) },
    });
  } catch (error) {
    console.error("Failed to re-save Google tokens encrypted:", error instanceof Error ? error.message : error);
  }
}

/** What the admin UI may see about the Google connection: never the tokens. */
export type GoogleIntegrationSummary = {
  id: string;
  connectedEmail: string | null;
  ga4PropertyId: string | null;
  gscSiteUrl: string | null;
  scope: string | null;
  createdAt: Date;
};

export async function getGoogleIntegrationSummary(): Promise<GoogleIntegrationSummary | null> {
  try {
    return await prisma.googleIntegration.findFirst({
      select: { id: true, connectedEmail: true, ga4PropertyId: true, gscSiteUrl: true, scope: true, createdAt: true },
    });
  } catch (error) {
    console.error("Failed to fetch Google integration:", error);
    return null;
  }
}

/** Revokes a token at Google (best effort). Used when disconnecting. */
export async function revokeGoogleToken(storedToken: string): Promise<boolean> {
  try {
    const token = decryptToken(storedToken);
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (error) {
    console.error("Failed to revoke Google token:", error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * Server-side only: the full row, tokens included (still encrypted). Use
 * getGoogleIntegrationSummary for anything that reaches a page.
 */
export async function getGoogleIntegration() {
  try {
    return await prisma.googleIntegration.findFirst();
  } catch (error) {
    console.error("Failed to fetch Google integration:", error);
    return null;
  }
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.email || null;
  } catch {
    return null;
  }
}
