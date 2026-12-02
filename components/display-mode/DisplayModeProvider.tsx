"use client";

import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { DISPLAY_MODE_STORAGE_KEY } from "@/lib/display-mode/rules";
import {
  evaluateInitialHardwarePrompt,
  handleCrossTabDisplayStorage,
  measureDisplayInteraction,
  notifySafeDisplayTransition,
  refreshDisplayDeviceSignals,
  useDisplayMode,
} from "@/lib/display-mode/store";

function DisplayModeRouteSync() {
  const pathname = usePathname();
  const prevPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevPathRef.current !== null && prevPathRef.current !== pathname) {
      notifySafeDisplayTransition();
    }
    prevPathRef.current = pathname;
  }, [pathname]);

  return null;
}

/**
 * Central display-mode coordinator mounted once at the root layout.
 * - Syncs `<html data-display-mode="lite|balanced|full">` without remounting children.
 * - Listens to `prefers-reduced-motion`, `pointer: coarse`, and cross-tab `storage` events.
 * - Commits queued Auto / cross-tab transitions only on safe route changes.
 */
export function DisplayModeProvider({ children }: { children: ReactNode }) {
  useDisplayMode();

  useEffect(() => {
    refreshDisplayDeviceSignals();
    evaluateInitialHardwarePrompt();

    const reducedMotionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const coarsePointerQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(pointer: coarse)")
        : null;

    const onMediaChange = () => refreshDisplayDeviceSignals();
    const onStorage = (event: StorageEvent) => {
      if (event.key === DISPLAY_MODE_STORAGE_KEY) {
        handleCrossTabDisplayStorage(event.newValue);
      }
    };
    const onInteractiveClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest("[data-display-lag-dialog]")) return;
      if (!event.target.closest('button, a, [role="button"], summary')) return;
      measureDisplayInteraction();
    };

    reducedMotionQuery?.addEventListener("change", onMediaChange);
    coarsePointerQuery?.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);
    document.addEventListener("click", onInteractiveClick, { passive: true });

    return () => {
      reducedMotionQuery?.removeEventListener("change", onMediaChange);
      coarsePointerQuery?.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("click", onInteractiveClick);
    };
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <DisplayModeRouteSync />
      </Suspense>
      {children}
    </>
  );
}
