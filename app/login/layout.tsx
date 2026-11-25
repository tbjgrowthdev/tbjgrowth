import type { Metadata } from "next";
import "../admin.css";
import { getCspNonce } from "@/lib/csp-nonce";
import { ADMIN_THEME_STORAGE_KEY, themeInitScript } from "@/lib/theme-init";

// The login page is a client component and can't export metadata itself —
// this layout is the only way to attach noindex to it.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// `admin-shell` opts this screen into the admin theme tokens (see app/admin.css).
export default async function LoginLayout({ children }: { children: React.ReactNode }) {
  const nonce = await getCspNonce();
  return (
    <div className="admin-shell min-h-screen">
      {/* Stands in for next-themes' script, which the strict CSP blocks (lib/theme-init.ts). */}
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript(ADMIN_THEME_STORAGE_KEY) }} />
      {children}
    </div>
  );
}
