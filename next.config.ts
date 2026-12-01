import type { NextConfig } from "next";
import path from "path";
import { ALLOWED_IMAGE_HOSTS } from "./lib/image-hosts";
import { buildPublicCsp } from "./lib/csp";

// Content-Security-Policy: see lib/csp.ts. The public policy is set here for
// every path except /admin, /login and /portal, which middleware.ts gives a
// strict per-request nonce policy instead.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  // No "X-Powered-By: Next.js" on responses.
  poweredByHeader: false,
  turbopack: {
    root: path.join(__dirname),
  },
  serverExternalPackages: ["pg", "pg-cloudflare"],
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
    cpus: 1,
    // Turbopack's persistent dev cache (on by default in 16.4) puts `next dev`
    // into an endless reload loop: every HMR subscription gets a "restart" for
    // the main-app chunk list and the page reloads (vercel/next.js#100267,
    // fix pending in #100291). Dev only; production builds are unaffected.
    // Remove once a Next release with that fix is installed.
    turbopackFileSystemCacheForDev: false,
  },
  images: {
    // Cloudinary and Cloudflare Image Transformations do the resizing and
    // format choice; /_next/image is a pass-through on OpenNext without an
    // IMAGES binding. See lib/image-loader.ts.
    loader: "custom",
    loaderFile: "./lib/image-loader.ts",
    // Static images default to quality 85 in the loader; 75 is Next's default
    // quality value and stays allowed for any <Image quality={75}>.
    qualities: [75, 85],
    // Not enforced with a custom loader. Kept because the same host list
    // drives the CSP img-src above and the admin image field.
    remotePatterns: ALLOWED_IMAGE_HOSTS.map((hostname) => ({ protocol: "https" as const, hostname })),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // Everything except /admin, /login, /portal (and below).
        source: "/:path((?!(?:admin|login|portal)(?:/|$)).*)",
        headers: [{ key: "Content-Security-Policy", value: buildPublicCsp() }],
      },
    ];
  },
};

export default nextConfig;
