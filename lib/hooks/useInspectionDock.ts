"use client";

import { useEffect, useRef, useState } from "react";
import { useKeyboardOpen } from "@/lib/hooks/useBrowserState";

/** Share scroll behavior between both inspection docks, including short lists and iOS bounce. */
export function useInspectionDock(keepVisible = false) {
  const endRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const [scrollHidden, setScrollHidden] = useState(false);
  const keyboardOpen = useKeyboardOpen();

  useEffect(() => {
    let anchorY = window.scrollY;
    let scrollingDown = false;
    let frame = 0;
    function check() {
      frame = 0;
      const height = window.innerHeight;
      const maxY = Math.max(0, document.documentElement.scrollHeight - height);
      const y = Math.max(0, Math.min(window.scrollY, maxY));
      if (y <= 24) {
        scrollingDown = false;
        anchorY = y;
      } else if (Math.abs(y - anchorY) >= 12) {
        scrollingDown = y > anchorY;
        anchorY = y;
      }
      // Stay visible after passing the sentinel, even when bottom padding scrolls it out of view.
      const atEnd = (endRef.current?.getBoundingClientRect().top ?? Infinity) <= height - 48
        || y >= maxY - 24;
      const focused = dockRef.current?.contains(document.activeElement);
      setScrollHidden(scrollingDown && !atEnd && !focused);
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(check);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    dockRef.current?.addEventListener("focusin", schedule);
    const dock = dockRef.current;
    schedule();
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      dock?.removeEventListener("focusin", schedule);
      observer.disconnect();
    };
  }, []);

  return {
    endRef,
    dockRef,
    keyboardOpen,
    // When the mobile keyboard is open, dock flows inline instead of disappearing behind inert (docs/22 §4, MOB-09).
    hidden: !keyboardOpen && scrollHidden && !keepVisible,
  };
}
