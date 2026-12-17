"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ChecklistReferencePhoto } from "@/components/inspections/ChecklistReferencePhoto";
import { triggerHaptic } from "@/lib/inspections/haptics";
import {
  SEVERITY_LABELS,
  formatStepMeasurements,
  getStepMeasurementConfig,
  missingEvidenceForItem,
  parseStepMeasurements,
  syncDefectPhotos,
  MAX_TOPIC_OVERVIEW_PHOTOS,
  requiresTopicVideo,
} from "@/lib/inspections/rules";
import type {
  InspectionItem,
  InspectionPhoto,
  InspectionVideo,
  ItemAnswer,
  SelectedDefect,
} from "@/lib/inspections/types";
import { DefectSelector } from "./DefectSelector";
import { EvidenceCapture } from "./EvidenceCapture";
import { StepMinimalAnimation } from "./StepMinimalAnimation";

export type PressureSpecs = {
  start?: number | null;
  stop?: number | null;
  isConcession?: boolean;
};

type Props = {
  item: InspectionItem;
  totalSteps?: number;
  answer?: ItemAnswer;
  availableDefects: readonly SelectedDefect[];
  onAnswerChange: (answer: ItemAnswer) => void;
  onQuickPresetSelect?: (preset: string) => void;
  modelCode?: string;
  correction?: boolean;
  pressureSpecs?: PressureSpecs;
};

const QUICK_NUMBER_PRESETS = ["7.5", "8.0", "8.5", "9.0", "10.0", "12.0"] as const;

/**
 * Screen S06 Checklist Step Content inside the Unified Card:
 * Minimalist vector animation, step title, Pass confirmation badge (when NORMAL),
 * or defect selector + mandatory live camera evidence capture (only when FAIL).
 */
export function ChecklistItemCard({
  item,
  totalSteps = 6,
  answer = {},
  availableDefects,
  onAnswerChange,
  onQuickPresetSelect,
  modelCode,
  pressureSpecs,
  correction = false,
}: Props) {
  const [showInspectGuide, setShowInspectGuide] = useState(false);
  const status = answer.status;
  const isNormal = status === "NORMAL";
  const isFail = status === "FAIL";
  const isNA = status === "NA";

  const isPressureStep =
    item.topicCode === "16" ||
    item.seq === 16 ||
    item.title.includes("ตัด-ต่อ") ||
    item.title.includes("ตัดต่อ") ||
    item.title.includes("แรงดัน");

  const measurementConfig = getStepMeasurementConfig(item);
  const measurementValues = parseStepMeasurements(measurementConfig, answer.value);

  const missingNotes = missingEvidenceForItem(item, answer);
  const requiresVideo = requiresTopicVideo(item, status) ||
    (isFail && (answer.defects ?? []).some((d) => d.requiresVideo));

  function handleDefectsChange(defects: SelectedDefect[]) {
    const syncedPhotos = syncDefectPhotos(defects, answer.photos ?? []);
    onAnswerChange({
      ...answer,
      defects,
      photos: syncedPhotos,
    });
  }

  function handlePhotosChange(photos: InspectionPhoto[]) {
    onAnswerChange({
      ...answer,
      photos,
    });
  }

  function handleVideoChange(video: InspectionVideo | null) {
    onAnswerChange({
      ...answer,
      video,
    });
  }

  function handleValueChange(value: string) {
    onAnswerChange({
      ...answer,
      value,
    });
  }

  function handleMeasurementFieldChange(fieldKey: string, fieldValue: string) {
    if (!measurementConfig) return;
    const nextMap = { ...measurementValues, [fieldKey]: fieldValue };
    const formatted = formatStepMeasurements(measurementConfig, nextMap);
    onAnswerChange({
      ...answer,
      value: formatted,
    });
  }

  return (
    <div className="min-w-0 space-y-3.5 [overflow-wrap:anywhere]">
      {/* 1. Minimalist Step Animation (Viewfinder + Vector Illustration) */}
      <StepMinimalAnimation
        item={item}
        status={status}
        totalSteps={totalSteps}
      />
      {item.referenceImage && <ChecklistReferencePhoto src={item.referenceImage} caption={item.referenceCaption} />}

      {/* 2. Step Title & Help Text + "ต้องตรวจอะไรบ้าง" Button */}
      <div className="space-y-1.5 text-center px-1">
        <h2 className="text-sm sm:text-base font-bold text-ti-50 leading-snug">
          {item.title}
        </h2>
        {item.helpText && (
          <p className="text-xs text-ti-300 leading-relaxed">
            {item.helpText}
          </p>
        )}
        <div className="pt-1 flex justify-center">
          <button
            type="button"
            onClick={() => {
              triggerHaptic("tap");
              setShowInspectGuide(true);
            }}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-cyan-500/45 bg-cyan-500/10 px-3.5 py-1 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors cursor-pointer touch-manipulation"
          >
            <span>
              ต้องตรวจอะไรบ้าง
              {availableDefects.length > 0 ? ` (${availableDefects.length} จุด)` : ""}
            </span>
          </button>
        </div>
      </div>

      {/* Target Pressure Benchmark Pill (เมื่อเป็นขั้นตอนตรวจแรงดัน และมีสเปกของรุ่นนั้น) */}
      {isPressureStep && (pressureSpecs?.start != null || pressureSpecs?.stop != null) && (
        <div className="flex items-center justify-center gap-2 pt-0.5 animate-fade-in">
          <div className="inline-flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 rounded-2xl border border-ember-500/40 bg-ember-500/10 px-3.5 py-1.5 text-xs font-mono text-ember-300 shadow-xs">
            <span className="font-semibold text-ti-200">สเปก {modelCode ? `(${modelCode})` : ""}:</span>
            <span>Start <strong className="text-ti-50">{pressureSpecs.start ?? "—"}</strong> bar</span>
            <span className="text-ti-500">/</span>
            <span>Stop <strong className="text-ti-50">{pressureSpecs.stop ?? "—"}</strong> bar</span>
            {pressureSpecs.isConcession && (
              <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                อนุโลม
              </span>
            )}
          </div>
        </div>
      )}

      {/* 2.1 Topic Defect Checklist Preview (visible immediately on the check screen before Pass/NG/N/A) */}
      {status === null && availableDefects.length > 0 && (
        <div className="rounded-2xl border border-carbon-700/80 bg-carbon-900/50 p-3.5 space-y-2 text-left">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-ti-200">รายการ Defect ที่ต้องตรวจ</span>
            <span className="font-mono text-[11px] text-ti-400">{availableDefects.length} จุด</span>
          </div>
          <ul className="max-h-60 overflow-y-auto divide-y divide-carbon-700/50 pr-1 text-xs">
            {availableDefects.map((defect, idx) => (
              <li
                key={`${defect.itemDefectId ?? defect.defectId}-${idx}`}
                className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-carbon-700 font-mono text-[10px] font-bold text-ti-200">
                    {idx + 1}
                  </span>
                  <span className="font-medium text-ti-100 truncate">{defect.nameTh}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1 text-[10px]">
                  {defect.part && (
                    <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300">
                      {defect.part}
                    </span>
                  )}
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${
                      defect.severity === "CRITICAL"
                        ? "border-fail/50 bg-fail/15 text-fail"
                        : defect.severity === "MAJOR"
                          ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : "border-carbon-600 bg-carbon-800 text-ti-300"
                    }`}
                  >
                    {SEVERITY_LABELS[defect.severity]}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 2.5 Embedded Numeric Measurement Inputs for PASS_FAIL steps (New Piston Checklist V.1 parity) */}
      {measurementConfig && (
        <div className="rounded-2xl border border-carbon-600/80 bg-carbon-900/70 p-3.5 space-y-3 shadow-xs">
          <div
            className={
              measurementConfig.fields.length > 1
                ? "grid grid-cols-1 sm:grid-cols-2 gap-3"
                : "space-y-2"
            }
          >
            {measurementConfig.fields.map((field) => {
              const currentVal = measurementValues[field.key] ?? "";
              const specPreset =
                measurementConfig.kind === "PRESSURE_START_STOP"
                  ? field.key === "stop" && pressureSpecs?.stop != null
                    ? String(pressureSpecs.stop)
                    : field.key === "start" && pressureSpecs?.start != null
                      ? String(pressureSpecs.start)
                      : null
                  : null;
              const allPresets = field.presets
                ? specPreset && !field.presets.includes(specPreset)
                  ? [specPreset, ...field.presets]
                  : field.presets
                : specPreset
                  ? [specPreset]
                  : [];

              return (
                <div key={field.key} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`input-measure-${item.id}-${field.key}`}
                      className="text-xs font-semibold text-ti-100"
                    >
                      {field.label}{" "}
                      <span className="font-mono text-ti-400">({field.unit})</span>
                    </label>
                    {specPreset && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic("tap");
                          handleMeasurementFieldChange(field.key, specPreset);
                        }}
                        className="text-[11px] font-mono font-semibold text-ember-400 hover:text-ember-300 cursor-pointer"
                      >
                        ใช้ค่าสเปก ({specPreset} {field.unit})
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id={`input-measure-${item.id}-${field.key}`}
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={currentVal}
                      onChange={(e) => handleMeasurementFieldChange(field.key, e.target.value)}
                      placeholder={field.placeholder}
                      className="h-12 w-full min-w-0 rounded-xl border border-carbon-600 bg-carbon-800 pl-3.5 pr-12 font-mono text-base text-ti-50 placeholder:text-ti-500 focus:outline-none focus:ring-2 focus:ring-ember-500"
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center font-mono text-xs text-ti-400">
                      {field.unit}
                    </span>
                  </div>
                  {allPresets.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {allPresets.map((preset) => {
                        const isActive = currentVal === preset;
                        const isSpec = preset === specPreset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              triggerHaptic("tap");
                              handleMeasurementFieldChange(
                                field.key,
                                isActive ? "" : preset,
                              );
                            }}
                            className={`min-h-11 rounded-lg border px-3 font-mono text-sm transition-colors cursor-pointer ${
                              isActive
                                ? "border-ember-500 bg-ember-500 text-white font-bold"
                                : isSpec
                                  ? "border-ember-500/60 bg-ember-500/15 text-ember-300 hover:bg-ember-500/25 font-semibold"
                                  : "border-carbon-600 bg-carbon-800 text-ti-300 hover:border-carbon-500"
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. NUMBER Input + Quick Tap Presets */}
      {item.inputType === "NUMBER" && (
        <div className="space-y-2 pt-1">
          <label htmlFor={`input-num-${item.id}`} className="text-xs font-medium text-ti-200 block">
            ค่าที่วัดได้ <span className="text-ember-400">*</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_NUMBER_PRESETS.map((preset) => {
              const active = answer.value === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    if (onQuickPresetSelect) {
                      onQuickPresetSelect(preset);
                    } else {
                      triggerHaptic("tap");
                      handleValueChange(preset);
                    }
                  }}
                  className={`min-h-11 rounded-control border px-3 font-mono text-sm transition-colors cursor-pointer ${
                    active
                      ? "border-ember-500 bg-ember-500 text-white font-bold"
                      : "border-carbon-600 bg-carbon-900 text-ti-200 hover:border-carbon-500"
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <input
            id={`input-num-${item.id}`}
            type="number"
            step="any"
            value={answer.value ?? ""}
            onChange={(e) => handleValueChange(e.target.value)}
            placeholder="0.0"
            className="h-12 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3.5 font-mono text-base text-ti-50 focus:outline-none focus:ring-2 focus:ring-ember-500"
          />
        </div>
      )}

      {/* 4. TEXT Input */}
      {item.inputType === "TEXT" && (
        <div className="space-y-1.5 pt-1">
          <label htmlFor={`input-text-${item.id}`} className="text-xs font-medium text-ti-200">
            ข้อสังเกต / หมายเหตุ
          </label>
          <textarea
            id={`input-text-${item.id}`}
            rows={3}
            value={answer.value ?? ""}
            onChange={(e) => handleValueChange(e.target.value)}
            placeholder="ระบุข้อสังเกต (ถ้ามี)..."
            className="w-full min-w-0 rounded-control border border-carbon-600 bg-carbon-900 p-3 text-base sm:text-sm text-ti-50 focus:outline-none focus:ring-2 focus:ring-ember-500"
          />
        </div>
      )}

      {/* 5. When PASS (NORMAL): Concise Pass Badge without repeating the step title */}
      {isNormal && (
        <div
          role="status"
          className="rounded-2xl border border-pass/45 bg-pass/10 px-4 py-3 flex items-center gap-3 shadow-xs"
        >
          <span
            aria-hidden="true"
            className="shrink-0 flex items-center justify-center size-9 rounded-full bg-pass text-white text-base font-black shadow-xs"
          >
            ✓
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-xs sm:text-sm font-bold text-pass tracking-wide">
              ผ่าน (PASS)
            </span>
            <span className="block text-xs text-ti-200 leading-snug">
              {item.photoRule === "ALWAYS" && !answer.photos?.length ? "ถ่ายรูปหลักฐานก่อนยืนยันหัวข้อนี้" : "บันทึกผลปกติแล้ว"}
            </span>
          </div>
        </div>
      )}

      {!correction && isNormal && item.inputType !== "DISPLAY" &&
        (item.photoRule === "ALWAYS" || requiresVideo) && (
        <EvidenceCapture
          photos={answer.photos ?? []}
          maxPhotos={MAX_TOPIC_OVERVIEW_PHOTOS}
          missingNotes={missingNotes.filter((note) => note.includes("รูป"))}
          requiresPhoto={item.photoRule === "ALWAYS"}
          hidePhotoCapture={item.photoRule !== "ALWAYS" && !answer.photos?.length}
          showEvidenceSummary
          autoOpenPhoto
          topicPhotoOnly={item.inputType === "PASS_FAIL" && !requiresVideo && !answer.video}
          requiresVideo={requiresVideo}
          video={answer.video}
          onPhotosChange={handlePhotosChange}
          onVideoChange={handleVideoChange}
        />
      )}

      {/* 5.1 When N/A: Show Not Applicable badge (no photo/video/remark required) */}
      {isNA && (
        <div
          role="status"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5 flex items-center gap-3 shadow-xs"
        >
          <span
            aria-hidden="true"
            className="shrink-0 flex items-center justify-center size-10 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/50 text-lg font-extrabold shadow-xs"
          >
            ⊘
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-xs font-bold text-amber-700 dark:text-amber-400 tracking-wide">
              ไม่มีในรุ่นนี้ (N/A)
            </span>
            <span className="block text-xs sm:text-sm font-semibold text-ti-50 leading-snug">
              ข้ามหัวข้อนี้
            </span>
          </div>
        </div>
      )}

      {/* 6. When FAIL: Show Defect Selector (Defect -> Part -> Spot Camera Capture) + Video Capture only if required */}
      {isFail && !correction && (
        <div className="space-y-3 pt-1">
          <DefectSelector
            availableDefects={availableDefects}
            selectedDefects={answer.defects ?? []}
            onChange={handleDefectsChange}
            modelCode={modelCode}
          />
          {(requiresVideo || Boolean(answer.video)) && (
            <EvidenceCapture
              photos={answer.photos ?? []}
              video={answer.video}
              missingNotes={missingNotes.filter((m) => m.includes("วิดีโอ"))}
              requiresPhoto={false}
              hidePhotoCapture={true}
              showEvidenceSummary
              autoOpenPhoto
              requiresVideo={requiresVideo}
              onPhotosChange={handlePhotosChange}
              onVideoChange={handleVideoChange}
            />
          )}
        </div>
      )}
      {/* 7. "ต้องตรวจอะไรบ้าง" Checklist Guide Modal (portaled to body so animations never trap fixed positioning) */}
      {showInspectGuide &&
        (() => {
          const modal = (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={`inspect-guide-title-${item.id}`}
              className="app-theme-sand !bg-none fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-[#15271f]/55 p-3 sm:p-5 backdrop-blur-xs"
              onClick={() => setShowInspectGuide(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-carbon-700 bg-carbon-800 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-3 border-b border-carbon-700 bg-carbon-850 p-4">
                  <div className="min-w-0 space-y-1 text-left">
                    <span className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-700 dark:text-cyan-300">
                      ขั้นตอนที่ {item.seq} · ต้องตรวจอะไรบ้าง
                    </span>
                    <h3
                      id={`inspect-guide-title-${item.id}`}
                      className="text-sm sm:text-base font-bold text-ti-50 leading-snug"
                    >
                      {item.title}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowInspectGuide(false)}
                    aria-label="ปิดหน้าต่างรายการที่ต้องตรวจ"
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-carbon-700/80 text-ti-200 hover:bg-carbon-600 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-4 text-left">
                  {item.helpText && (
                    <div className="rounded-xl border border-carbon-700 bg-carbon-900/70 p-3 text-xs text-ti-200 leading-relaxed">
                      <p className="mb-1 text-[11px] font-semibold text-ti-400">วิธีตรวจ / เกณฑ์มาตรฐาน</p>
                      <p>{item.helpText}</p>
                    </div>
                  )}

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ti-200">
                      รายการที่ต้องเช็กในหัวข้อนี้ ({availableDefects.length} รายการ)
                    </p>

                    {availableDefects.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-carbon-600 bg-carbon-900/40 p-4 text-center text-xs text-ti-400">
                        หัวข้อนี้ยังไม่ได้กำหนดรายการ Defect เจาะจงในเทมเพลต — ใช้เกณฑ์ด้านบนในการตรวจสอบ
                      </div>
                    ) : (
                      <ul className="space-y-2">
                        {availableDefects.map((defect, idx) => {
                          const isConcession = defect.isConcession || defect.disposition === "CONCESSION";
                          return (
                            <li
                              key={`${defect.itemDefectId ?? defect.defectId}-${idx}`}
                              className="rounded-xl border border-carbon-700 bg-carbon-900/80 p-3 space-y-1.5"
                            >
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-carbon-700 font-mono text-[10px] font-bold text-ti-200">
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs sm:text-sm font-semibold text-ti-50">
                                      {defect.nameTh}
                                    </span>
                                    {defect.part && (
                                      <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                        จุด: {defect.part}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="font-mono text-ti-400">{defect.code}</span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-semibold ${
                                        defect.severity === "CRITICAL"
                                          ? "border-fail/50 bg-fail/15 text-fail"
                                          : defect.severity === "MAJOR"
                                            ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                            : "border-carbon-600 bg-carbon-800 text-ti-300"
                                      }`}
                                    >
                                      {SEVERITY_LABELS[defect.severity]}
                                    </span>
                                    {isConcession && (
                                      <span className="rounded border border-pass/40 bg-pass/15 px-1.5 py-0.5 font-semibold text-pass">
                                        เคสอนุโลม
                                      </span>
                                    )}
                                    {defect.requiresValue && (
                                      <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-cyan-700 dark:text-cyan-300">
                                        ต้องใส่ค่า{defect.valueHint ? `: ${defect.valueHint}` : ""}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="border-t border-carbon-700 bg-carbon-850 p-3.5">
                  <button
                    type="button"
                    onClick={() => setShowInspectGuide(false)}
                    className="min-h-11 w-full rounded-xl bg-ember-500 text-sm font-bold text-white hover:bg-ember-400 cursor-pointer"
                  >
                    รับทราบ / กลับไปตรวจ
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document === "undefined" ? modal : createPortal(modal, document.body);
        })()}
    </div>
  );
}
