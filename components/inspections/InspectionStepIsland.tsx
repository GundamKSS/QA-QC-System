"use client";

import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { measureDisplayInteraction } from "@/lib/display-mode/store";
import { StepPillsTrack } from "@/components/inspections/StepPillsTrack";

type Props = ComponentProps<typeof StepPillsTrack> & { onIncompleteClick?: () => void };

export function InspectionStepIsland({ onIncompleteClick, ...props }: Props) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const islandRef = useRef<HTMLDivElement>(null);
  const currentItem = props.items[props.currentIndex];

  useEffect(() => {
    function collapseOnEntry(event: Event) {
      if (event.target instanceof Node
        && !islandRef.current?.contains(event.target)) {
        // A pointer outside should continue to its target without moving focus or scrolling.
        setExpanded(false);
      }
    }
    document.addEventListener("pointerdown", collapseOnEntry);
    return () => {
      document.removeEventListener("pointerdown", collapseOnEntry);
    };
  }, []);

  function collapse() {
    toggleRef.current?.focus({ preventScroll: true });
    setExpanded(false);
  }

  return (
    <div className="inspection-step-anchor sticky z-40 w-full print:hidden">
      <div
        ref={islandRef}
        className="inspection-glass-surface inspection-step-island mx-auto border border-carbon-700/70"
        data-expanded={expanded}
        data-attention={Boolean(onIncompleteClick)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) {
            event.preventDefault();
            collapse();
          }
        }}
      >
        <div className="flex items-center">
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={onIncompleteClick ? undefined : expanded}
          aria-controls={onIncompleteClick ? "inspection-step-panel" : panelId}
          aria-label={onIncompleteClick ? `ไปยังรายการที่ยังไม่ครบในหัวข้อที่ ${props.currentIndex + 1}` : `${expanded ? "ย่อ" : "ขยาย"}ขั้นตอนการตรวจ · ขั้นตอนที่ ${props.currentIndex + 1} จาก ${props.items.length} · ${currentItem?.title ?? ""}`}
          onClick={() => {
            measureDisplayInteraction();
            if (onIncompleteClick) {
              onIncompleteClick();
            } else setExpanded((value) => !value);
          }}
          className="inspection-step-toggle flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 px-4 text-xs font-semibold text-ti-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
        >
          <span aria-hidden="true" className="grid grid-cols-2 gap-0.5 text-ember-500">
            {[0, 1, 2, 3].map((dot) => <span key={dot} className="size-1 rounded-full bg-current" />)}
          </span>
          <span className="font-mono tabular-nums" aria-live="polite">{props.currentIndex + 1} / {props.items.length}</span>
          {onIncompleteClick ? <span className="whitespace-nowrap text-ember-500">ไปเติมข้อมูล ↑</span> : <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="inspection-step-chevron"><path d="m6 9 6 6 6-6" /></svg>}
        </button>
        {onIncompleteClick && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${expanded ? "ย่อ" : "ขยาย"}ขั้นตอนการตรวจ`}
            onClick={() => {
              measureDisplayInteraction();
              setExpanded((value) => !value);
            }}
            className="inspection-step-toggle flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center border-l border-carbon-700/70 text-ti-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-500"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="inspection-step-chevron"><path d="m6 9 6 6 6-6" /></svg>
          </button>
        )}
        </div>
        <div id={panelId} className="inspection-step-expansion" aria-hidden={!expanded} inert={!expanded}>
          <div className="min-h-0 min-w-0 overflow-hidden">
            <div className="min-w-0 px-3 pb-2">
              <p className="px-1 pb-2 text-sm font-semibold leading-relaxed text-ti-100" aria-live="polite">
                {currentItem?.title}
              </p>
              <StepPillsTrack
                {...props}
                compact
                expanded={expanded}
                onSelectStep={props.onSelectStep}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
