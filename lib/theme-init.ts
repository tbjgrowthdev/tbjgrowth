// Theme storage keys, and a no-flash theme script for the strict-CSP areas.
//
// next-themes renders its own inline theme script from the root layout. The
// root layout is shared with the static public pages, so it can't read a
// per-request nonce, and under the strict CSP (/admin, /login, /portal) that
// script is blocked. These layouts render this nonce'd copy instead: same
// result (class "dark"/"light" and color-scheme on <html> before paint),
// default "system" as in components/theme-provider.tsx.

export const ADMIN_THEME_STORAGE_KEY = "tbj-admin-theme";
export const PORTAL_THEME_STORAGE_KEY = "tbj-portal-theme";

export function themeInitScript(storageKey: string): string {
  return `(function(){var d=document.documentElement,t="system";try{t=localStorage.getItem(${JSON.stringify(storageKey)})||"system"}catch(e){}if(t!=="light"&&t!=="dark")t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";d.classList.remove("light","dark");d.classList.add(t);d.style.colorScheme=t})()`;
}
