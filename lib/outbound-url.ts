// Checks for URLs this server will send requests to that an admin typed in
// (outbound webhook, WordPress site, CRM base URL). Without these, a saved
// URL could point the server at http:// (credentials and webhook signatures
// in cleartext) or at internal addresses (SSRF).
//
// Limits: the hostname is checked as written. A public name that resolves to
// a private address isn't caught here (Workers can't resolve DNS first);
// Cloudflare Workers can't reach private networks anyway. Redirects are not
// followed (callers pass redirect: "manual"), so a public URL can't bounce
// the request somewhere else.

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

function isPrivateIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

/** Returns why the URL can't be used for an outbound request, or null if it can. */
export function outboundUrlError(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return "URL is required";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Not a valid URL";
  }
  if (url.protocol !== "https:") return "URL must start with https://";
  if (url.username || url.password) return "URL must not contain a username or password";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "URL has no hostname";
  if (host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return "URL must point to a public host";
  if (host.startsWith("[")) return "Use a hostname, not an IP address";
  if (/^\d+$/.test(host) || isPrivateIpv4(host)) return "URL must point to a public host";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return "Use a hostname, not an IP address";
  if (!host.includes(".")) return "URL must point to a public host";
  return null;
}

/** The URL fields of Integration Hub providers that the server calls. */
export const OUTBOUND_URL_FIELDS: Partial<Record<string, string[]>> = {
  WEBHOOKS: ["url"],
  WORDPRESS: ["siteUrl"],
  CRM: ["baseUrl"],
};
