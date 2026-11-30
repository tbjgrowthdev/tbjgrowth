"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-renders the chat inbox every 15 s while the tab is visible, so new and waiting chats show up. */
export default function ChatInboxRefresher({ intervalMs = 15_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [router, intervalMs]);
  return null;
}
