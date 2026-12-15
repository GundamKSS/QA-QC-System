"use client";

import { useId, useState } from "react";
import { StepAnimationArt, StepAnimationPreview } from "@/components/inspections/StepMinimalAnimation";
import { ModalPortal } from "@/components/master/TemplateDefectModals";
import { ANIMATION_TYPE_LABELS, STEP_ANIMATION_GROUPS, STEP_ANIMATION_GUIDANCE } from "@/lib/inspections/rules";
import type { AnimationType } from "@/lib/inspections/types";

export function ChecklistAnimationGallery({ value, step, onSelect, onClose }: {
  value: AnimationType;
  step: number;
  onSelect: (type: AnimationType) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const [preview, setPreview] = useState(value);

  return (
    <ModalPortal ariaLabelledBy={headingId} onBackdropClick={onClose}>
      <section className="flex max-h-[86dvh] w-full max-w-5xl flex-col overflow-hidden rounded-panel border border-carbon-700 bg-carbon-800 shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-carbon-700 px-4 py-3 sm:px-6">
          <div>
            <h2 id={headingId} className="text-base font-semibold text-ti-50">เลือกแอนิเมชัน</h2>
            <p className="text-xs text-ti-400">ขั้นตอนที่ {step}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิดแกลเลอรีแอนิเมชัน" className="size-10 shrink-0 rounded-control border border-carbon-700 text-ti-200">✕</button>
        </header>
        <div className="min-h-0 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
          <aside className="sticky top-0 z-10 border-b border-carbon-700 bg-carbon-800 px-4 py-3 lg:static lg:col-start-2 lg:row-start-1 lg:overflow-y-auto lg:border-b-0 lg:border-l">
            <p aria-live="polite" className="mb-2 text-sm font-semibold text-ti-100">{ANIMATION_TYPE_LABELS[preview]}</p>
            <StepAnimationPreview type={preview} />
            <p className="mt-2 text-xs leading-relaxed text-ti-300">{STEP_ANIMATION_GUIDANCE[preview]}</p>
          </aside>
          <div className="space-y-4 px-4 py-4 sm:px-6 lg:col-start-1 lg:row-start-1 lg:overflow-y-auto">
            {STEP_ANIMATION_GROUPS.map(({ label, types }) => (
              <section key={label}>
                <h3 className="mb-2 text-xs font-semibold text-ti-300">{label}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {types.map((type) => (
                    <button
                      key={type}
                      type="button"
                      aria-pressed={preview === type}
                      onClick={() => setPreview(type)}
                      className="rounded-control border border-carbon-700 bg-carbon-900 p-2 text-left text-xs text-ti-100 hover:border-ember-500 aria-pressed:border-ember-500 aria-pressed:bg-ember-500/10"
                    >
                      <span className="block h-12"><StepAnimationArt type={type} /></span>
                      <span className="block leading-snug">{ANIMATION_TYPE_LABELS[type]}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
        <footer className="flex justify-end gap-2 border-t border-carbon-700 px-4 py-3 sm:px-6">
          <button type="button" onClick={onClose} className="min-h-10 rounded-control border border-carbon-600 px-4 text-xs text-ti-200">ยกเลิก</button>
          <button type="button" onClick={() => onSelect(preview)} className="min-h-10 rounded-control bg-ember-600 px-4 text-xs font-semibold text-white hover:bg-ember-700">ใช้แอนิเมชันนี้</button>
        </footer>
      </section>
    </ModalPortal>
  );
}
