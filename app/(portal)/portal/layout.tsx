import type { Metadata, Viewport } from "next";
import "../../admin.css";
import "../../portal.css";
import { getCspNonce } from "@/lib/csp-nonce";
import { PORTAL_THEME_STORAGE_KEY, themeInitScript } from "@/lib/theme-init";

// TBJ Client Hub. Every /portal page is private: never indexed, never
// prerendered (all of it is per-client and behind the client session).
export const metadata: Metadata = {
  title: "TBJ Client Hub",
  robots: { index: false, follow: false, nocache: true },
};

// The client app draws under the status bar; the portal pads for it itself
// (app/portal.css uses env(safe-area-inset-*)).
export const viewport: Viewport = {
  themeColor: "#E2571F",
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

// `admin-shell` opts into the TBJ brand tokens from app/admin.css (the same
// ones the staff login uses). No link in the portal leads to the public site.
export default async function PortalRootLayout({ children }: { children: React.ReactNode }) {
  const nonce = await getCspNonce();
  return (
    <div className="admin-shell portal-shell">
      {/* Stands in for next-themes' script, which the strict CSP blocks (lib/theme-init.ts). */}
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript(PORTAL_THEME_STORAGE_KEY) }} />
      {children}
    </div>
  );
}
