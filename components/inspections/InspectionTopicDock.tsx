"use client";

import type { ReactNode } from "react";
import { useInspectionDock } from "@/lib/hooks/useInspectionDock";

export function InspectionTopicDock({ children, keepVisible = false }: { children: ReactNode; keepVisible?: boolean }) {
  const { endRef, dockRef, hidden, keyboardOpen } = useInspectionDock(keepVisible);
  return (
    <>
      <div ref={endRef} aria-hidden="true" className="h-px" />
      <div
        ref={dockRef}
        role="group"
        aria-label="ยืนยันผลหัวข้อนี้"
        aria-hidden={hidden}
        inert={hidden}
        className={
          keyboardOpen
            ? "relative mt-3 w-full z-10 print:hidden"
            : `inspection-scroll-dock fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 px-3 sm:left-[80px] sm:px-6 print:hidden ${hidden ? "inspection-scroll-dock-hidden" : ""}`
        }
      >
        {children}
      </div>
    </>
  );
}
