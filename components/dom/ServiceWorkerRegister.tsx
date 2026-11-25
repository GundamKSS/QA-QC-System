"use client";

import { useEffect } from "react";

/**
 * Service Worker disabled in development to prevent reload loops and cache interference.
 * Cleans up any existing registrations and caches silently without reloading.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    try {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const reg of registrations) {
          void reg.unregister();
        }
      });
      if ("caches" in window) {
        void caches.keys().then((keys) => {
          for (const key of keys) {
            void caches.delete(key);
          }
        });
      }
    } catch {
      // Ignore
    }
  }, []);

  return null;
}
