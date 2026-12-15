"use client";

import { useCallback, useRef, useState } from "react";
import { ChecklistReferencePhoto } from "@/components/inspections/ChecklistReferencePhoto";
import { StepMinimalAnimation } from "@/components/inspections/StepMinimalAnimation";
import type { InspectionItem, ItemAnswer } from "@/lib/inspections/types";
import "@/components/inspections/inspection-intro-media.css";

export function InspectionIntroMedia({ item, status, totalSteps, referenceImage, noMotion }: {
  item: InspectionItem;
  status: ItemAnswer["status"];
  totalSteps: number;
  referenceImage: string;
  noMotion: boolean;
}) {
  const [showReference, setShowReference] = useState(false);
  const [playback, setPlayback] = useState(0);
  const animationRef = useRef<HTMLDivElement>(null);
  const referenceChoiceRef = useRef<HTMLButtonElement>(null);

  const showPhoto = useCallback(() => {
    if (animationRef.current?.contains(document.activeElement)) {
      referenceChoiceRef.current?.focus({ preventScroll: true });
    }
    setShowReference(true);
  }, []);

  function showAnimation() {
    if (!showReference) return;
    setShowReference(false);
    setPlayback((count) => count + 1);
  }

  return (
    <div className="inspection-intro-media" data-reference={showReference} data-motion={!noMotion}>
      <div className="mb-2 flex w-fit max-w-full gap-1 rounded-control border border-carbon-700/70 bg-carbon-900/60 p-0.5" role="group" aria-label="สื่อประกอบหัวข้อตรวจ">
        <button type="button" aria-pressed={!showReference} onClick={showAnimation} className="inspection-intro-media-choice">
          แอนิเมชัน
        </button>
        <button ref={referenceChoiceRef} type="button" aria-pressed={showReference} onClick={showPhoto} className="inspection-intro-media-choice">
          รูปอ้างอิง
        </button>
      </div>
      <div className="inspection-intro-media-frame">
        <div ref={animationRef} className="inspection-intro-media-animation" inert={showReference}>
          <StepMinimalAnimation key={playback} item={item} status={status} totalSteps={totalSteps} onPlaybackComplete={showPhoto} />
        </div>
        <div className="inspection-intro-media-photo" inert={!showReference}>
          <ChecklistReferencePhoto src={referenceImage} caption={item.referenceCaption} fullWidth />
        </div>
      </div>
    </div>
  );
}
