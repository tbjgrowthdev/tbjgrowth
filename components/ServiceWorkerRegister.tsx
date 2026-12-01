"use client";

import { useEffect } from "react";

// Registers public/sw.js (production only). Mounted from the public layout; the
// worker itself ignores /admin, /login and /api, so admin pages are never
// cached even though its scope is "/".
//
// In development it does the opposite: it removes any worker left on this
// origin (e.g. from an earlier `next start` on localhost:3000) and its caches.
// The worker serves /_next/static cache-first, and dev chunk names don't change
// when their content does, so a leftover worker keeps serving old JS. That
// causes hydration errors and an endless Fast Refresh reload loop.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
        if (!registrations.length) return;
        await Promise.all(registrations.map((r) => r.unregister()));
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith("tbj-")).map((k) => caches.delete(k)));
        }
      });
      return;
    }
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  }, []);
  return null;
}
