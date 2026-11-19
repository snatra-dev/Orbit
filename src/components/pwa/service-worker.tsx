"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js (offline page now, push notifications from Phase 5).
 * Production only: in `next dev` a service worker would cache stale assets between edits.
 * Set NEXT_PUBLIC_SW_IN_DEV=1 to try it locally.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    const enabled = process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_SW_IN_DEV === "1";
    if (!enabled || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((error) => {
      console.warn("Service worker registration failed", error);
    });
  }, []);
  return null;
}
