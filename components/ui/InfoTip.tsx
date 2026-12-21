"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

type InfoTipProps = {
  /** The explanation shown in the bubble. Keep it to one or two short sentences. */
  children: ReactNode;
  /** Screen-reader name of the button, e.g. the term being explained. */
  label?: string;
  /** Which side of the icon the bubble opens toward horizontally. */
  align?: "start" | "center" | "end";
  className?: string;
};

/**
 * A small ⓘ button that explains a term in a bubble. Hover/focus opens it on desktop; tap toggles it on
 * mobile (where hover does not exist), and tapping outside or pressing Escape closes it. Used so labels can
 * stay short while the extra detail is still one tap away.
 */
export function InfoTip({ children, label = "คำอธิบาย", align = "center", className = "" }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const position =
    align === "start" ? "left-0" : align === "end" ? "right-0" : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={wrapRef}
      className={`relative inline-flex align-middle ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={(event) => {
          // Tips often sit inside links/cards; keep the tap from triggering them.
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => !value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="ml-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold leading-none text-ti-400 opacity-70 transition hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
      >
        i
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className={`absolute top-full z-50 mt-1.5 w-max max-w-[16rem] rounded-control border border-carbon-600 bg-carbon-750 px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-ti-100 shadow-lg ${position}`}
        >
          {children}
        </span>
      )}
    </span>
  );
}
