"use client";

import { useEffect, useRef } from "react";
import { useDisplayMode } from "@/lib/display-mode/store";
import "@/components/feedback/compressor-loader.css";

/** Lightweight vector artwork stays animatable in full mode and switches to a static status icon in lite/reduced-motion mode. */
export function CompressorLoader({ label = "กำลังเตรียมข้อมูล…", inline = false }: {
  label?: string;
  inline?: boolean;
}) {
  const { effectiveMode, reducedMotion } = useDisplayMode();
  const isStatic = effectiveMode === "lite" || reducedMotion;
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inline) return;
    const element = overlay.current;
    // Let a containing dialog enter the top layer before placing its loader above it.
    const frame = requestAnimationFrame(() => {
      if (!element?.isConnected) return;
      try {
        element.showPopover?.();
      } catch {
        // Ignore InvalidStateError if the element detached or is already open.
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      if (!element?.isConnected) return;
      try {
        element.hidePopover?.();
      } catch {
        // Ignore InvalidStateError if the popover was never shown or already closed.
      }
    };
  }, [inline]);

  return (
    <div
      ref={overlay}
      popover={inline ? undefined : "manual"}
      data-display-static={isStatic ? "true" : undefined}
      className={inline ? "compressor-loader" : "compressor-loader compressor-loader-centered"}
      role="status"
      aria-live="polite"
    >
      {isStatic ? (
        <svg viewBox="0 0 64 44" width="52" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="8" y="18" width="44" height="16" rx="8" fill="#dc834f" stroke="#f2ae72" strokeWidth="2" />
          <circle cx="18" cy="34" r="4" fill="#182d24" stroke="#9fae98" strokeWidth="2" />
          <rect x="20" y="8" width="14" height="10" rx="2" fill="#9aafa0" stroke="#d6dfc9" strokeWidth="2" />
          <circle cx="44" cy="12" r="5" fill="#fff1d7" stroke="#91a594" strokeWidth="2" />
          <path d="M44 12 46.5 9.5" stroke="#b65532" strokeWidth="2" />
        </svg>
      ) : (
        <svg viewBox="0 0 240 148" width="216" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="121" cy="134" rx="88" ry="5" fill="#10251d" opacity=".45" />
          <path d="M62 83 48 54H33" stroke="#abc0a8" strokeWidth="7" />
          <path d="M172 112v16h13" stroke="#bac5ad" strokeWidth="7" />
          <rect x="48" y="72" width="151" height="49" rx="24" fill="#dc834f" stroke="#f2ae72" strokeWidth="2" />
          <path d="M70 79h102" stroke="#ffce96" strokeWidth="3" />
          <circle cx="76" cy="120" r="13" fill="#182d24" stroke="#9fae98" strokeWidth="3" />
          <circle cx="76" cy="120" r="4" fill="#c5cdb8" />
          <path d="M84 70h63" stroke="#162b22" strokeWidth="8" />
          <g className="compressor-head">
            <path d="m100 58-14-20 13-8 16 22m2 2 11-25 14 6-12 26" fill="#9aafa0" stroke="#d6dfc9" strokeWidth="3" />
            <path d="m84 39 16-10m-13 16 17-10m21-8 20 8m-23-2 20 8" stroke="#e4e7d4" strokeWidth="4" />
            <circle cx="114" cy="57" r="16" fill="#263c31" stroke="#aab8a2" strokeWidth="3" />
            <g className="compressor-wheel" stroke="#e5cc9e" strokeWidth="3">
              <path d="M114 46v22m-10-17 20 12m-20 0 20-12" />
            </g>
          </g>
          <path d="M163 72V57" stroke="#c7cbb4" strokeWidth="5" />
          <circle cx="163" cy="49" r="12" fill="#fff1d7" stroke="#91a594" strokeWidth="3" />
          <path className="compressor-needle" d="m163 49 5-6" stroke="#b65532" strokeWidth="2.5" />
        </svg>
      )}
      <span>{label}</span>
    </div>
  );
}
