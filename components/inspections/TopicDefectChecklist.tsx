"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type {
  InspectionItem,
  InspectionPhoto,
  InspectionVideo,
  ItemAnswer,
  SelectedDefect,
} from "@/lib/inspections/types";
import { triggerHaptic } from "@/lib/inspections/haptics";
import {
  DISPOSITION_LABELS,
  SEVERITY_LABELS,
  formatStepMeasurements,
  getStepMeasurementConfig,
  parseStepMeasurements,
  syncDefectPhotos,
} from "@/lib/inspections/rules";
import { DefectSpotCameraDialog } from "./DefectSpotCameraDialog";
import { EvidenceCapture } from "./EvidenceCapture";

export type DefectCheckChoice = "PASS" | "NG" | "NA";

const QUICK_NUMBER_PRESETS = ["7.5", "8.0", "8.5", "9.0", "10.0", "12.0"] as const;

export function defectRowKey(defect: SelectedDefect, index?: number): string {
  if (defect.itemDefectId != null) return `id:${defect.itemDefectId}`;
  return `d:${defect.defectId}::${defect.part ?? ""}::${index ?? ""}`;
}

function matchFinding(finding: SelectedDefect, templateDefect: SelectedDefect): boolean {
  if (finding.itemDefectId != null && templateDefect.itemDefectId != null) {
    return finding.itemDefectId === templateDefect.itemDefectId;
  }
  return (
    finding.defectId === templateDefect.defectId &&
    (finding.part ?? "") === (templateDefect.part ?? "")
  );
}

type Props = {
  item: InspectionItem;
  answer: ItemAnswer | undefined;
  availableDefects: SelectedDefect[];
  checks: Record<string, DefectCheckChoice>;
  onChecksChange: (nextChecks: Record<string, DefectCheckChoice>, nextAnswer: ItemAnswer) => void;
  modelCode?: string;
  pressureSpecs?: {
    start?: number | null;
    stop?: number | null;
    isConcession?: boolean;
  };
};

export function TopicDefectChecklist({
  item,
  answer = { status: null },
  availableDefects,
  checks,
  onChecksChange,
  modelCode,
  pressureSpecs,
}: Props) {
  const [modalDefectIdx, setModalDefectIdx] = useState<number | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [videoCaptureOpen, setVideoCaptureOpen] = useState(false);
  const [lightboxUri, setLightboxUri] = useState<string | null>(null);

  const selectedDefects = useMemo(() => answer.defects ?? [], [answer.defects]);
  const measurementConfig = useMemo(() => getStepMeasurementConfig(item), [item]);
  const measurementValues = useMemo(
    () => (measurementConfig ? parseStepMeasurements(measurementConfig, answer.value) : {}),
    [measurementConfig, answer.value],
  );
  const isPressureStep =
    measurementConfig?.kind === "PRESSURE_START_STOP" ||
    /แรงดัน|pressure/i.test(item.title);

  const checkedCount = useMemo(
    () =>
      availableDefects.filter((d, idx) => Boolean(checks[defectRowKey(d, idx)])).length,
    [availableDefects, checks],
  );

  const isAllNa = answer.status === "NA";
  const trimmedValue = answer.value?.trim() ?? "";
  const isMissingRequiredNumber =
    !measurementConfig &&
    item.inputType === "NUMBER" &&
    item.isRequired &&
    !isAllNa &&
    (!trimmedValue || Number.isNaN(Number(trimmedValue)));
  const isMissingRequiredText =
    !measurementConfig &&
    item.inputType === "TEXT" &&
    item.isRequired &&
    !isAllNa &&
    !trimmedValue;
  const needsTopicMediaCapture =
    item.inputType !== "PASS_FAIL" &&
    !isAllNa &&
    (item.photoRule === "ALWAYS" || item.videoRule === "ALWAYS");
  const missingTopicMedia = (item.photoRule === "ALWAYS" && !answer.photos?.length) ||
    (item.videoRule === "ALWAYS" && !answer.video);

  function deriveAnswer(
    nextChecks: Record<string, DefectCheckChoice>,
    nextDefects: SelectedDefect[],
    nextVideo: InspectionVideo | null | undefined = answer.video,
    nextValue: string | null | undefined = answer.value,
    nextPhotos: InspectionPhoto[] | undefined = answer.photos,
  ): ItemAnswer {
    const allChecked = availableDefects.every((d, idx) => Boolean(nextChecks[defectRowKey(d, idx)]));
    const anyNg = nextDefects.length > 0;
    const allNa =
      allChecked &&
      availableDefects.length > 0 &&
      availableDefects.every((d, idx) => nextChecks[defectRowKey(d, idx)] === "NA");

    const nextStatus: ItemAnswer["status"] = anyNg
      ? "FAIL"
      : allChecked
        ? allNa
          ? "NA"
          : "NORMAL"
        : null;

    return {
      ...answer,
      status: nextStatus,
      value: nextValue ?? null,
      defects: nextDefects,
      photos: syncDefectPhotos(nextDefects, nextPhotos ?? []),
      video: nextVideo ?? null,
    };
  }

  function handlePickChoice(idx: number, choice: DefectCheckChoice) {
    const templateDefect = availableDefects[idx];
    if (!templateDefect) return;
    const key = defectRowKey(templateDefect, idx);
    const nextChecks: Record<string, DefectCheckChoice> = { ...checks, [key]: choice };

    let nextDefects = [...selectedDefects];
    if (choice === "NG") {
      triggerHaptic("warn");
      const existing = nextDefects.find((f) => matchFinding(f, templateDefect));
      if (!existing) {
        const created: SelectedDefect = {
          ...templateDefect,
          disposition: templateDefect.disposition === "CHOOSE" ? "REWORK" : templateDefect.disposition,
          photos: [],
        };
        nextDefects.push(created);
      }
      const nextAnswer = deriveAnswer(nextChecks, nextDefects);
      onChecksChange(nextChecks, nextAnswer);
      setVideoCaptureOpen(false);
      setModalDefectIdx(idx);
    } else {
      triggerHaptic("tap");
      nextDefects = nextDefects.filter((f) => !matchFinding(f, templateDefect));
      const nextAnswer = deriveAnswer(nextChecks, nextDefects);
      onChecksChange(nextChecks, nextAnswer);
    }
  }

  function handlePassRemaining() {
    triggerHaptic("tap");
    const nextChecks: Record<string, DefectCheckChoice> = { ...checks };
    availableDefects.forEach((d, idx) => {
      const key = defectRowKey(d, idx);
      if (!nextChecks[key]) nextChecks[key] = "PASS";
    });
    const nextAnswer = deriveAnswer(nextChecks, selectedDefects);
    onChecksChange(nextChecks, nextAnswer);
  }

  function handleMeasurementFieldChange(fieldKey: string, fieldValue: string) {
    if (!measurementConfig) return;
    const nextMap = { ...measurementValues, [fieldKey]: fieldValue };
    const formatted = formatStepMeasurements(measurementConfig, nextMap);
    const nextAnswer = deriveAnswer(checks, selectedDefects, answer.video, formatted);
    onChecksChange(checks, nextAnswer);
  }

  function handleDirectValueChange(rawValue: string) {
    const nextValue = rawValue.length > 0 ? rawValue : null;
    const nextAnswer = deriveAnswer(checks, selectedDefects, answer.video, nextValue);
    onChecksChange(checks, nextAnswer);
  }

  function handleTopicPhotosChange(nextPhotos: InspectionPhoto[]) {
    const nextAnswer = deriveAnswer(checks, selectedDefects, answer.video, answer.value, nextPhotos);
    onChecksChange(checks, nextAnswer);
  }

  function updateModalFinding(updater: (finding: SelectedDefect) => SelectedDefect) {
    if (modalDefectIdx === null) return;
    const templateDefect = availableDefects[modalDefectIdx];
    if (!templateDefect) return;
    const nextDefects = selectedDefects.map((f) =>
      matchFinding(f, templateDefect) ? updater(f) : f,
    );
    const nextAnswer = deriveAnswer(checks, nextDefects);
    onChecksChange(checks, nextAnswer);
  }

  function handleSpotSnap(uri: string) {
    if (modalDefectIdx === null) return;
    const templateDefect = availableDefects[modalDefectIdx];
    if (!templateDefect) return;
    const newPhoto: InspectionPhoto = {
      id: `spot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      uri,
      timestamp: new Date().toISOString(),
      defectId: templateDefect.defectId,
      itemDefectId: templateDefect.itemDefectId ?? null,
      part: templateDefect.part ?? null,
    };
    updateModalFinding((f) => ({
      ...f,
      photos: [...(f.photos ?? []), newPhoto],
    }));
    setCameraOpen(false);
  }

  function handleRemovePhoto(photoIdx: number) {
    triggerHaptic("tap");
    const templateDefect = modalDefectIdx !== null ? availableDefects[modalDefectIdx] : null;
    if (!templateDefect) return;
    const finding = selectedDefects.find((f) => matchFinding(f, templateDefect));
    const removed = finding?.photos?.[photoIdx];
    if (!removed) return;
    const nextDefects = selectedDefects.map((f) => matchFinding(f, templateDefect)
      ? { ...f, photos: (f.photos ?? []).filter((_, index) => index !== photoIdx) }
      : f);
    const nextAnswer = deriveAnswer(checks, nextDefects);
    // Remove the aggregate copy too, otherwise a deleted photo still satisfies the evidence guard.
    nextAnswer.photos = syncDefectPhotos(nextDefects, (answer.photos ?? []).filter((photo) => photo.uri !== removed.uri));
    onChecksChange(checks, nextAnswer);
  }

  function handleVideoChange(video: InspectionVideo | null) {
    const nextAnswer = deriveAnswer(checks, selectedDefects, video);
    onChecksChange(checks, nextAnswer);
    if (video) setVideoCaptureOpen(false);
  }

  const activeTemplateDefect = modalDefectIdx !== null ? availableDefects[modalDefectIdx] ?? null : null;
  const activeFinding = activeTemplateDefect
    ? selectedDefects.find((f) => matchFinding(f, activeTemplateDefect)) ?? null
    : null;

  return (
    <div className="min-w-0 space-y-4">
      {/* Topic Header */}
      <div className="space-y-1.5 border-b border-carbon-700/70 pb-3 text-left">
        <span className="inline-flex items-center rounded border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-700 dark:text-cyan-300">
          ขั้นตอนที่ {item.seq} · ต้องตรวจอะไรบ้าง
        </span>
        <h2 className="text-base sm:text-lg font-bold text-ti-50 leading-snug">
          {item.title}
        </h2>
        {item.helpText && (
          <p className="text-xs text-ti-300 leading-relaxed">{item.helpText}</p>
        )}
      </div>

      {/* Pressure Benchmark Pill */}
      {isPressureStep && (pressureSpecs?.start != null || pressureSpecs?.stop != null) && (
        <div className="flex items-center justify-start gap-2">
          <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-ember-500/40 bg-ember-500/10 px-3 py-1.5 text-xs font-mono text-ember-300">
            <span className="font-semibold text-ti-200">
              สเปก {modelCode ? `(${modelCode})` : ""}:
            </span>
            <span>
              Start <strong className="text-ti-50">{pressureSpecs.start ?? "—"}</strong> bar
            </span>
            <span className="text-ti-500">/</span>
            <span>
              Stop <strong className="text-ti-50">{pressureSpecs.stop ?? "—"}</strong> bar
            </span>
            {pressureSpecs.isConcession && (
              <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                อนุโลม
              </span>
            )}
          </div>
        </div>
      )}

      {/* Embedded Numeric Measurement Inputs (if this topic has them) */}
      {measurementConfig && (
        <div className="rounded-2xl border border-carbon-600/80 bg-carbon-900/60 p-3.5 space-y-3">
          <div
            className={
              measurementConfig.fields.length > 1
                ? "grid grid-cols-1 sm:grid-cols-2 gap-3"
                : "space-y-2"
            }
          >
            {measurementConfig.fields.map((field) => {
              const currentVal = measurementValues[field.key] ?? "";
              return (
                <div key={field.key} className="space-y-1">
                  <label
                    htmlFor={`topic-measure-${item.id}-${field.key}`}
                    className="text-xs font-semibold text-ti-100 block"
                  >
                    {field.label} <span className="font-mono text-ti-400">({field.unit})</span>
                  </label>
                  <div className="relative">
                    <input
                      id={`topic-measure-${item.id}-${field.key}`}
                      type="number"
                      inputMode="decimal"
                      step="any"
                      value={currentVal}
                      onChange={(e) => handleMeasurementFieldChange(field.key, e.target.value)}
                      placeholder={field.placeholder}
                      className="h-11 w-full min-w-0 rounded-xl border border-carbon-600 bg-carbon-800 pl-3 pr-12 font-mono text-sm text-ti-50 placeholder:text-ti-500 focus:outline-none focus:ring-2 focus:ring-ember-500"
                    />
                    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center font-mono text-xs text-ti-400">
                      {field.unit}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Direct NUMBER Input when template item is configured as NUMBER alongside defects */}
      {!measurementConfig && item.inputType === "NUMBER" && (
        <div
          data-inspection-incomplete={isMissingRequiredNumber ? "true" : undefined}
          tabIndex={isMissingRequiredNumber ? -1 : undefined}
          className={`scroll-mt-16 rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
            isMissingRequiredNumber
              ? "border-ember-500/70 bg-ember-500/5"
              : "border-carbon-600/80 bg-carbon-900/60"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={`topic-num-${item.id}`}
              className="text-xs font-semibold text-ti-100 block"
            >
              ค่าที่วัดได้ ({item.title})
              {item.isRequired && !isAllNa ? (
                <span className="ml-1 text-fail">*</span>
              ) : (
                <span className="ml-1.5 font-normal text-ti-400">(ไม่บังคับ)</span>
              )}
            </label>
            {isMissingRequiredNumber && (
              <span className="text-[11px] font-medium text-ember-400">
                กรุณากรอกค่าตัวเลขก่อนยืนยันหัวข้อนี้
              </span>
            )}
            {isAllNa && (
              <span className="text-[11px] text-ti-400">
                ไม่บังคับกรอกค่า เนื่องจากทุกรายการเป็น N/A
              </span>
            )}
          </div>
          {isPressureStep && (
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NUMBER_PRESETS.map((preset) => {
                const active = (answer.value ?? "").trim() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      handleDirectValueChange(active ? "" : preset);
                    }}
                    className={`min-h-10 rounded-control border px-3 font-mono text-xs sm:text-sm transition-colors cursor-pointer ${
                      active
                        ? "border-ember-500 bg-ember-500 text-white font-bold"
                        : "border-carbon-600 bg-carbon-800 text-ti-200 hover:border-carbon-500"
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          )}
          <input
            id={`topic-num-${item.id}`}
            type="number"
            required={item.isRequired && !isAllNa}
            aria-invalid={isMissingRequiredNumber || undefined}
            inputMode="decimal"
            step="any"
            value={answer.value ?? ""}
            onChange={(e) => handleDirectValueChange(e.target.value)}
            placeholder={item.helpText?.trim() || "กรอกค่าตัวเลข เช่น 8.0"}
            className="h-11 w-full min-w-0 rounded-xl border border-carbon-600 bg-carbon-800 px-3.5 font-mono text-base text-ti-50 placeholder:text-ti-500 focus:outline-none focus:ring-2 focus:ring-ember-500"
          />
        </div>
      )}

      {/* Direct TEXT Input when template item is configured as TEXT alongside defects */}
      {!measurementConfig && item.inputType === "TEXT" && (
        <div
          data-inspection-incomplete={isMissingRequiredText ? "true" : undefined}
          tabIndex={isMissingRequiredText ? -1 : undefined}
          className={`scroll-mt-16 rounded-2xl border p-3.5 space-y-2 transition-colors ${
            isMissingRequiredText
              ? "border-ember-500/70 bg-ember-500/5"
              : "border-carbon-600/80 bg-carbon-900/60"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={`topic-text-${item.id}`}
              className="text-xs font-semibold text-ti-100 block"
            >
              ข้อสังเกต / หมายเหตุ
              {item.isRequired && !isAllNa && <span className="ml-1 text-fail">*</span>}
            </label>
            {isMissingRequiredText && (
              <span className="text-[11px] font-medium text-ember-400">
                กรุณากรอกข้อความก่อนยืนยันหัวข้อนี้
              </span>
            )}
          </div>
          <textarea
            id={`topic-text-${item.id}`}
            rows={2}
            value={answer.value ?? ""}
            onChange={(e) => handleDirectValueChange(e.target.value)}
            placeholder="ระบุข้อสังเกตหรือค่าที่บันทึก..."
            className="w-full min-w-0 rounded-xl border border-carbon-600 bg-carbon-800 p-3 text-base sm:text-sm text-ti-50 placeholder:text-ti-500 focus:outline-none focus:ring-2 focus:ring-ember-500"
          />
        </div>
      )}

      {/* Topic-level required photo/video capture when a non-PASS_FAIL topic mandates ALWAYS media */}
      {needsTopicMediaCapture && (
        <div
          data-inspection-incomplete={missingTopicMedia ? "true" : undefined}
          tabIndex={missingTopicMedia ? -1 : undefined}
          className="scroll-mt-16 rounded-2xl border border-carbon-600/80 bg-carbon-900/60 p-3.5"
        >
          <EvidenceCapture
            photos={answer.photos ?? []}
            video={answer.video}
            missingNotes={[]}
            requiresPhoto={item.photoRule === "ALWAYS"}
            requiresVideo={item.videoRule === "ALWAYS"}
            onPhotosChange={handleTopicPhotosChange}
            onVideoChange={handleVideoChange}
          />
        </div>
      )}

      {/* Defect List Subheader */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs sm:text-sm font-semibold text-ti-200">
          รายการที่ต้องเช็กในหัวข้อนี้ ({availableDefects.length} รายการ)
          <span className="ml-2 font-mono text-xs font-normal text-ti-400">
            เช็กแล้ว {checkedCount}/{availableDefects.length}
          </span>
        </p>
        {checkedCount < availableDefects.length && (
          <button
            type="button"
            onClick={handlePassRemaining}
            className="rounded-control border border-pass/50 bg-pass/10 px-2.5 py-1 text-xs font-semibold text-pass hover:bg-pass/20 transition-colors cursor-pointer"
          >
            ✓ ผ่านที่เหลือทั้งหมด
          </button>
        )}
      </div>

      {/* Per-Defect Cards */}
      <ul className="space-y-2.5">
        {availableDefects.map((defect, idx) => {
          const key = defectRowKey(defect, idx);
          const choice = checks[key] ?? null;
          const finding =
            choice === "NG" ? selectedDefects.find((f) => matchFinding(f, defect)) : undefined;
          const photoCount = finding?.photos?.length ?? 0;
          const missingPhoto = choice === "NG" && photoCount === 0;
          const missingValue =
            choice === "NG" && Boolean(defect.requiresValue) && !finding?.measuredValue?.trim();
          const missingVideo = choice === "NG" && !answer.video &&
            (defect.requiresVideo || item.videoRule === "ON_FAIL" || item.videoRule === "ALWAYS");
          const incomplete = !choice || missingPhoto || missingValue || missingVideo;
          const isConcession = defect.isConcession || defect.disposition === "CONCESSION";

          return (
            <li
              key={key}
              data-inspection-incomplete={incomplete ? "true" : undefined}
              tabIndex={incomplete ? -1 : undefined}
              data-result={choice ?? "pending"}
              className={`inspection-defect-card scroll-mt-16 rounded-2xl border p-3 sm:p-3.5 transition-colors ${
                choice === "NG"
                  ? "border-fail/60 bg-fail/5"
                  : choice === "PASS"
                    ? "border-pass/45 bg-pass/5"
                    : choice === "NA"
                      ? "border-amber-500/45 bg-amber-500/5"
                      : "border-carbon-700 bg-carbon-900/60"
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                {/* Left: Defect Info */}
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span
                    className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                      choice === "PASS"
                        ? "bg-pass text-white"
                        : choice === "NG"
                          ? "bg-fail text-white"
                          : choice === "NA"
                            ? "bg-amber-500 text-white"
                            : "bg-carbon-700 text-ti-200"
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="min-w-0 wrap-anywhere text-sm font-bold text-ti-50 leading-snug">
                        {defect.nameTh}
                      </span>
                      {choice && (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${choice === "PASS" ? "bg-pass/15 text-pass" : choice === "NG" ? "bg-fail/15 text-fail" : "bg-amber-500/15 text-amber-800"}`}>
                          {choice === "PASS" ? "✓ ผ่าน" : choice === "NG" ? "✕ ไม่ผ่าน" : "⊘ N/A"}
                        </span>
                      )}
                      {defect.part && (
                        <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                          จุด: {defect.part}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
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
                          อนุโลม
                        </span>
                      )}
                      {defect.requiresValue && (
                        <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-cyan-700 dark:text-cyan-300">
                          ใส่ค่า
                        </span>
                      )}
                    </div>

                    {/* NG Evidence Summary & Quick Open Button */}
                    {choice === "NG" && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic("tap");
                            setVideoCaptureOpen(false);
                            setModalDefectIdx(idx);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                            incomplete
                              ? "border-fail bg-fail/15 text-fail hover:bg-fail/25"
                              : "border-carbon-600 bg-carbon-800 text-ti-100 hover:border-ember-500"
                          }`}
                        >
                          <span>
                            {missingPhoto
                              ? "บังคับถ่ายรูปหลักฐาน"
                              : `รูปหลักฐาน ${photoCount} รูป`}
                          </span>
                          {missingValue && <span>· ขาดค่าที่วัดได้</span>}
                          {missingVideo && <span>· ขาดวิดีโอ</span>}
                          {finding?.measuredValue?.trim() && (
                            <span className="font-mono text-cyan-600 dark:text-cyan-300">
                              · {finding.measuredValue}
                            </span>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Per-Defect Pass / NG / N/A Controls */}
                <div className="shrink-0 rounded-xl border border-carbon-700/80 bg-carbon-800/90 p-1.5 space-y-1">
                  <p className="text-center text-[10px] font-medium text-ti-400">
                    เลือกผลตรวจ (Pass, NG หรือ N/A)
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={choice === "PASS"}
                      onClick={() => handlePickChoice(idx, "PASS")}
                      className={`min-h-11 min-w-0 rounded-lg border px-1 py-1 text-center sm:min-w-[4.5rem] sm:px-2 transition-all cursor-pointer touch-manipulation ${
                        choice === "PASS"
                          ? "border-pass bg-pass text-white shadow-xs"
                          : "border-pass/45 bg-pass/5 text-pass hover:bg-pass/15"
                      }`}
                    >
                      <span className="block text-xs font-bold leading-tight">✓ Pass</span>
                      <span className={`block text-[10px] ${choice === "PASS" ? "text-white/90" : "opacity-80"}`}>
                        ปกติ
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={choice === "NG"}
                      onClick={() => handlePickChoice(idx, "NG")}
                      className={`min-h-11 min-w-0 rounded-lg border px-1 py-1 text-center sm:min-w-[4.5rem] sm:px-2 transition-all cursor-pointer touch-manipulation ${
                        choice === "NG"
                          ? "border-fail bg-fail text-white shadow-xs"
                          : "border-fail/45 bg-fail/5 text-fail hover:bg-fail/15"
                      }`}
                    >
                      <span className="block text-xs font-bold leading-tight">✕ NG</span>
                      <span className={`block text-[10px] ${choice === "NG" ? "text-white/90" : "opacity-80"}`}>
                        พบปัญหา
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={choice === "NA"}
                      onClick={() => handlePickChoice(idx, "NA")}
                      className={`min-h-11 min-w-0 rounded-lg border px-1 py-1 text-center sm:min-w-[4.5rem] sm:px-2 transition-all cursor-pointer touch-manipulation ${
                        choice === "NA"
                          ? "border-amber-600 bg-amber-600 text-white shadow-xs"
                          : "border-amber-500/45 bg-amber-500/5 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                      }`}
                    >
                      <span className="block text-xs font-bold leading-tight">⊘ N/A</span>
                      <span className={`block text-[10px] ${choice === "NA" ? "text-white/90" : "opacity-80"}`}>
                        ไม่มีในรุ่นนี้
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {/* Evidence Modal (Image 2: Photo Grid + Delete + ถ่ายรูปเพิ่ม / ถ่ายวิดีโอเพิ่ม) */}
      {activeTemplateDefect && activeFinding &&
        (() => {
          const photos = activeFinding.photos ?? [];
          const modal = (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="defect-evidence-modal-title"
              className="app-theme-sand !bg-none fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-[#15271f]/55 p-3 sm:p-5 backdrop-blur-xs"
              onClick={() => setModalDefectIdx(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-carbon-700 bg-carbon-800 shadow-2xl"
              >
                {/* Modal Header */}
                <div className="flex items-start justify-between gap-3 border-b border-carbon-700/80 px-5 pt-4 pb-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <h3
                        id="defect-evidence-modal-title"
                        className="text-sm font-bold text-ti-50 truncate"
                      >
                        รูปหลักฐาน ({activeTemplateDefect.part || activeTemplateDefect.nameTh})
                        <span className="text-fail"> *</span>
                      </h3>
                      <span className="font-mono text-xs text-ti-400 shrink-0">
                        {photos.length} รูป
                      </span>
                    </div>
                    <p className="text-xs text-ti-300 truncate">
                      {activeTemplateDefect.nameTh} · {activeTemplateDefect.code}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalDefectIdx(null)}
                    aria-label="ปิดหน้าต่างรูปหลักฐาน"
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-carbon-700/80 text-ti-200 hover:bg-carbon-600 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                {/* Modal Body */}
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  {/* Photo Grid */}
                  {photos.length > 0 ? (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                      {photos.map((ph, pIdx) => (
                        <div key={ph.id || pIdx} className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => setLightboxUri(ph.uri)}
                            className="block aspect-square w-full overflow-hidden rounded-xl border border-carbon-600 bg-carbon-950 hover:border-ember-500 transition-colors cursor-zoom-in"
                            title="แตะเพื่อดูรูปขยาย"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={ph.uri}
                              alt={`หลักฐาน ${activeTemplateDefect.nameTh}`}
                              className="size-full object-cover"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(pIdx)}
                            className="flex h-8 w-full items-center justify-center rounded-lg bg-fail/15 text-xs font-bold text-fail hover:bg-fail/25 transition-colors cursor-pointer"
                          >
                            ลบรูป
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-fail/50 bg-fail/5 px-4 py-8 text-center space-y-1">
                      <p className="text-sm font-semibold text-fail">ยังไม่มีรูปหลักฐาน</p>
                      <p className="text-xs text-ti-400">
                        กดปุ่ม “ถ่ายรูปเพิ่ม” ด้านล่างเพื่อถ่ายรูปจุดที่พบปัญหา
                      </p>
                    </div>
                  )}

                  {/* Measured Value (if required by this defect) */}
                  {activeTemplateDefect.requiresValue && (
                    <div className="space-y-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/10 p-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-bold text-cyan-700 dark:text-cyan-300">
                          ค่าที่วัดได้ <span className="text-fail">*</span>
                          {activeTemplateDefect.valueHint && (
                            <span className="ml-1 font-normal text-ti-300">
                              ({activeTemplateDefect.valueHint})
                            </span>
                          )}
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          maxLength={100}
                          value={activeFinding.measuredValue ?? ""}
                          onChange={(e) =>
                            updateModalFinding((f) => ({ ...f, measuredValue: e.target.value }))
                          }
                          placeholder={activeTemplateDefect.valueHint || "เช่น 12.5 A หรือ 9.2 Bar"}
                          className="h-10 w-full rounded-lg border border-carbon-600 bg-carbon-900 px-3 font-mono text-sm text-ti-50 placeholder:text-ti-500 focus:border-cyan-400 focus:outline-none"
                        />
                      </label>
                    </div>
                  )}

                  {/* Disposition selector when CHOOSE */}
                  {activeTemplateDefect.disposition === "CHOOSE" && (
                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-ti-300">การจัดการ</span>
                      <div className="grid grid-cols-2 gap-2">
                        {(["REWORK", "REJECT"] as const).map((disp) => {
                          const selected = activeFinding.disposition === disp;
                          return (
                            <button
                              key={disp}
                              type="button"
                              onClick={() =>
                                updateModalFinding((f) => ({ ...f, disposition: disp }))
                              }
                              className={`h-9 rounded-control border text-xs font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? disp === "REJECT"
                                    ? "border-fail bg-fail/20 text-fail"
                                    : "border-ember-500 bg-ember-500/20 text-ember-400"
                                  : "border-carbon-600 bg-carbon-900 text-ti-300"
                              }`}
                            >
                              {DISPOSITION_LABELS[disp]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Video Capture / Preview */}
                  {(videoCaptureOpen || Boolean(answer.video)) && (
                    <div className="rounded-xl border border-carbon-700 bg-carbon-900/50 p-3">
                      <EvidenceCapture
                        photos={[]}
                        video={answer.video}
                        missingNotes={[]}
                        requiresPhoto={false}
                        hidePhotoCapture={true}
                        requiresVideo={Boolean(activeTemplateDefect.requiresVideo)}
                        onPhotosChange={() => {}}
                        onVideoChange={handleVideoChange}
                      />
                    </div>
                  )}
                </div>

                {/* Modal Footer: ถ่ายรูปเพิ่ม / ถ่ายวิดีโอเพิ่ม */}
                <div className="flex flex-wrap items-center justify-center gap-2.5 border-t border-carbon-700/80 bg-carbon-800 px-5 py-4">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      setCameraOpen(true);
                    }}
                    className="h-11 flex-1 min-w-[7.5rem] rounded-control border border-carbon-600 bg-carbon-900 px-4 text-sm font-semibold text-ti-50 hover:border-ember-500 hover:bg-carbon-700 transition-colors cursor-pointer"
                  >
                    ถ่ายรูปเพิ่ม
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      setVideoCaptureOpen((prev) => !prev);
                    }}
                    className="h-11 flex-1 min-w-[7.5rem] rounded-control border border-carbon-600 bg-carbon-900 px-4 text-sm font-semibold text-ti-50 hover:border-ember-500 hover:bg-carbon-700 transition-colors cursor-pointer"
                  >
                    ถ่ายวิดีโอเพิ่ม
                  </button>
                </div>
              </div>
            </div>
          );
          return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
        })()}

      {/* Full-Screen Live Spot Camera */}
      {cameraOpen && activeTemplateDefect && (
        <DefectSpotCameraDialog
          defectName={activeTemplateDefect.nameTh}
          defectCode={activeTemplateDefect.code}
          part={activeTemplateDefect.part || activeTemplateDefect.nameTh}
          onSnap={handleSpotSnap}
          onClose={() => setCameraOpen(false)}
        />
      )}

      {/* Photo Lightbox */}
      {lightboxUri &&
        (() => {
          const lb = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="ดูรูปขยาย"
              className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-4"
              onClick={() => setLightboxUri(null)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxUri}
                alt="รูปหลักฐานขยาย"
                className="max-h-[85vh] max-w-full rounded-xl object-contain"
              />
            </div>
          );
          return typeof document !== "undefined" ? createPortal(lb, document.body) : lb;
        })()}
    </div>
  );
}
