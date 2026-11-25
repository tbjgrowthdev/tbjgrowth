import { ALLOWED_IMAGE_HOSTS } from "./image-hosts";

// Content-Security-Policy for the whole site. Edge-safe (middleware.ts uses
// it) and imported by next.config.ts.
//
// Two policies:
//
// 1. Strict (nonce) — /admin, /login, /portal. These are rendered per request
//    already (force-dynamic), so middleware.ts can put a fresh nonce on each
//    response. Next.js reads the nonce from the request's CSP header and adds
//    it to its own <script> tags; our inline scripts (admin/portal layouts)
//    read it from the "x-nonce" request header. 'strict-dynamic' lets those
//    trusted scripts load further chunks (and Turnstile). No 'unsafe-inline':
//    an injected <script> or inline handler doesn't run here.
//
// 2. Public — everything else. Public pages are static/ISR-cached HTML, which
//    can't carry a per-request nonce, and Next's inline hydration scripts
//    differ per page, so hashes don't work either. These keep
//    'unsafe-inline' for <script> elements, but script-src-attr 'none' blocks
//    inline event handlers (onerror=, onclick=), the usual payload of an HTML
//    injection. Everything printed into public pages is escaped or sanitized
//    (lib/json-ld.ts, lib/sanitize.ts), which is the main defence there.
//
// 'unsafe-eval' only in development: React's dev build uses eval() for
// debugging; production never does.
// style-src keeps 'unsafe-inline' in both: framer-motion and React set
// style="" attributes, which nonces can't cover. Styles can't run script.

const isDev = process.env.NODE_ENV !== "production";
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

const imgSrc = `img-src 'self' data: blob: ${ALLOWED_IMAGE_HOSTS.map((host) => `https://${host}`).join(" ")}`;

const common = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  imgSrc,
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
];

export function buildPublicCsp(): string {
  return [
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    "frame-src 'none'",
    ...common,
  ].join("; ");
}

export function buildStrictCsp(nonce: string): string {
  return [
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${TURNSTILE_ORIGIN}${isDev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    `frame-src ${TURNSTILE_ORIGIN}`,
    ...common,
  ].join("; ");
}

/** /admin, /login and /portal (and below) get the strict policy. */
export function usesStrictCsp(pathname: string): boolean {
  return ["/admin", "/login", "/portal"].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** 128 random bits, base64. */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * CSP_STRICT_MODE (Worker variable): "enforce" (default), "report-only"
 * (the strict policy is only reported in the browser console, and the public
 * policy is enforced instead), or "off" (public policy only). A switch for
 * the first production rollout, not something to leave on "off".
 */
export type StrictCspMode = "enforce" | "report-only" | "off";
export function strictCspMode(): StrictCspMode {
  const raw = process.env.CSP_STRICT_MODE;
  return raw === "report-only" || raw === "off" ? raw : "enforce";
}
