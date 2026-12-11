"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { bindExpandingSurface } from "@/components/dom/expandingSurface";
import { useDisplayMode } from "@/lib/display-mode/store";

export function MasterHero({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const isLite = useDisplayMode().effectiveMode === "lite";
  useEffect(() => {
    if (!isLite) return bindExpandingSurface(ref.current);
  }, [isLite]);
  return <section ref={ref} className="master-hero" aria-labelledby="master-title">{children}</section>;
}
