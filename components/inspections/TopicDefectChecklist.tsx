"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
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
  MAX_TOPIC_OVERVIEW_PHOTOS,
  MAX_DEFECT_PHOTOS,
  matchesDefect as matchFinding,
  defectRowKey,
  requiresDefectCapture,
  requiresDefectPhoto,
  requiresDefectVideo,
  requiresOverview,
  requiresTopicVideo,
  isOverviewPhoto,
} from "@/lib/inspections/rules";
import { EvidenceCapture } from "./EvidenceCapture";
import { EvidenceSummaryButton } from "@/components/inspections/EvidenceSummaryButton";

export type DefectCheckChoice = "PASS" | "NG" | "NA";

const QUICK_NUMBER_PRESETS = ["7.5", "8.0", "8.5", "9.0", "10.0", "12.0"] as const;

export { defectRowKey };

type Props = {
  item: InspectionItem;
  answer: ItemAnswer | undefined;
  availableDefects: SelectedDefect[];
  checks: Record<string, DefectCheckChoice>;
  onChecksChange: (nextChecks: Record<string, DefectCheckChoice>, nextAnswer: ItemAnswer) => void;
  modelCode?: string;
  correction?: {
    lockChoices: boolean;
    lockMeasurements: boolean;
    renderCorrectionFields: (key: string, finding: SelectedDefect | undefined) => ReactNode;
  };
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
  correction,
}: Props) {
  const listRef = useRef<HTMLUListElement>(null);
  const [modalDefectIdx, setModalDefectIdx] = useState<number | null>(null);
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
  const overviewPhotos = (answer.photos ?? []).filter(isOverviewPhoto);
  const passPhotos = (answer.photos ?? []).filter((photo) => photo.scope === "PASS");
  const requiresPhoto = requiresOverview(item, answer.status);
  const requiresVideo = requiresTopicVideo(item, answer.status);
  const missingTopicMedia = (requiresPhoto && !overviewPhotos.length) || overviewPhotos.length > MAX_TOPIC_OVERVIEW_PHOTOS || (requiresVideo && !answer.video);

  function getRowEvidence(defect: SelectedDefect, choice: DefectCheckChoice | null, finding?: SelectedDefect) {
    const photos = choice === "PASS"
      ? passPhotos.filter((photo) => matchFinding(photo, defect))
      : finding?.photos ?? [];
    const photoRequired = requiresDefectPhoto(defect, choice);
    const videoRequired = requiresDefectVideo(defect, choice);
    const video = answer.defectVideos?.find((clip) => matchFinding(clip, defect));
    return {
      photos,
      photoRequired,
      videoRequired,
      video,
      canTakePhoto: photoRequired || defect.photoRule === "NONE",
      canTakeVideo: videoRequired || (defect.videoRule ?? (defect.requiresVideo ? "ON_FAIL" : "NONE")) === "NONE",
      missingPhoto: photoRequired && !photos.some((photo) => photo.uri?.trim()),
      missingVideo: videoRequired && !video?.uri,
      missingValue: choice === "NG" && Boolean(defect.requiresValue) && !finding?.measuredValue?.trim(),
    };
  }

  function openEvidence(idx: number) {
    setModalDefectIdx(idx);
  }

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
      defectVideos: answer.defectVideos?.filter((clip) =>
        availableDefects.some((defect, idx) => {
          const key = defectRowKey(defect, idx);
          return matchFinding(clip, defect) && nextChecks[key] === checks[key] &&
            (nextChecks[key] === "PASS" || nextChecks[key] === "NG");
        })),
      naDefectKeys: Object.keys(nextChecks).filter((key) => nextChecks[key] === "NA"),
      photos: syncDefectPhotos(nextDefects, nextPhotos?.filter((photo) => {
        if (isOverviewPhoto(photo)) return !allNa;
        return photo.scope === "PASS" && availableDefects.some((defect, idx) =>
          nextChecks[defectRowKey(defect, idx)] === "PASS" && matchFinding(photo, defect),
        );
      })),
      video: nextVideo ?? null,
    };
  }

  function handlePickChoice(idx: number, choice: DefectCheckChoice) {
    const templateDefect = availableDefects[idx];
    if (!templateDefect) return;
    const key = defectRowKey(templateDefect, idx);
    const promptForCapture = !correction && requiresDefectCapture(templateDefect, choice);
    if (checks[key] === choice) {
      triggerHaptic("tap");
      if (promptForCapture) openEvidence(idx);
      return;
    }
    const nextChecks: Record<string, DefectCheckChoice> = { ...checks, [key]: choice };

    let nextDefects = [...selectedDefects];
    if (choice === "NG") {
      triggerHaptic("warn");
      if (!nextDefects.some((finding) => matchFinding(finding, templateDefect))) {
        nextDefects.push({
          ...templateDefect,
          disposition: templateDefect.disposition === "CHOOSE" ? "REWORK" : templateDefect.disposition,
          photos: [],
        });
      }
    } else {
      triggerHaptic("tap");
      nextDefects = nextDefects.filter((f) => !matchFinding(f, templateDefect));
    }
    onChecksChange(nextChecks, deriveAnswer(nextChecks, nextDefects));
    if (promptForCapture) openEvidence(idx);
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
    const firstCapture = availableDefects.findIndex((defect, idx) =>
      !checks[defectRowKey(defect, idx)] && requiresDefectCapture(defect, "PASS"));
    if (!correction && firstCapture >= 0) {
      openEvidence(firstCapture);
      return;
    }
    requestAnimationFrame(() => {
      const firstMissing = listRef.current?.querySelector<HTMLElement>('[data-inspection-incomplete="true"]');
      firstMissing?.focus({ preventScroll: true });
      firstMissing?.scrollIntoView({ block: "center" });
    });
  }

  function handleMeasurementFieldChange(fieldKey: string, fieldValue: string) {
    if (!measurementConfig) return;
    const nextMap = { ...measurementValues, [fieldKey]: fieldValue };
    const formatted = formatStepMeasurements(measurementConfig, nextMap);
    const nextAnswer = correction ? { ...answer, value: formatted } : deriveAnswer(checks, selectedDefects, answer.video, formatted);
    onChecksChange(checks, nextAnswer);
  }

  function handleDirectValueChange(rawValue: string) {
    const nextValue = rawValue.length > 0 ? rawValue : null;
    const nextAnswer = correction ? { ...answer, value: nextValue } : deriveAnswer(checks, selectedDefects, answer.video, nextValue);
    onChecksChange(checks, nextAnswer);
  }

  function handleTopicPhotosChange(nextPhotos: InspectionPhoto[]) {
    const topicPhotos = nextPhotos.map((photo) => ({ ...photo, scope: "TOPIC" as const }));
    const nextAnswer = deriveAnswer(checks, selectedDefects, answer.video, answer.value, [...passPhotos, ...topicPhotos]);
    onChecksChange(checks, nextAnswer);
  }

  function updateModalFinding(updater: (finding: SelectedDefect) => SelectedDefect) {
    if (modalDefectIdx === null) return;
    const templateDefect = availableDefects[modalDefectIdx];
    if (!templateDefect) return;
    const nextDefects = selectedDefects.map((f) =>
      matchFinding(f, templateDefect) ? updater(f) : f,
    );
    const nextAnswer = correction ? { ...answer, defects: nextDefects } : deriveAnswer(checks, nextDefects);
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
    if (checks[defectRowKey(templateDefect, modalDefectIdx)] === "PASS") {
      const photos: InspectionPhoto[] = [...(answer.photos ?? []), { ...newPhoto, scope: "PASS" }];
      onChecksChange(checks, deriveAnswer(checks, selectedDefects, answer.video, answer.value, photos));
      return;
    }
    updateModalFinding((f) => ({
      ...f,
      photos: [...(f.photos ?? []), newPhoto],
    }));
  }

  function handleRemovePhoto(photoIdx: number) {
    triggerHaptic("tap");
    const templateDefect = modalDefectIdx !== null ? availableDefects[modalDefectIdx] : null;
    if (!templateDefect) return;
    if (modalDefectIdx !== null && checks[defectRowKey(templateDefect, modalDefectIdx)] === "PASS") {
      const removed = passPhotos.filter((photo) => matchFinding(photo, templateDefect))[photoIdx];
      const photos = (answer.photos ?? []).filter((photo) => photo !== removed);
      onChecksChange(checks, deriveAnswer(checks, selectedDefects, answer.video, answer.value, photos));
      return;
    }
    const finding = selectedDefects.find((f) => matchFinding(f, templateDefect));
    const removed = finding?.photos?.[photoIdx];
    if (!removed) return;
    const nextDefects = selectedDefects.map((f) => matchFinding(f, templateDefect)
      ? { ...f, photos: (f.photos ?? []).filter((_, index) => index !== photoIdx) }
      : f);
    const nextAnswer = deriveAnswer(checks, nextDefects);
    onChecksChange(checks, nextAnswer);
  }

  function handleVideoChange(video: InspectionVideo | null) {
    const nextAnswer = deriveAnswer(checks, selectedDefects, video);
    onChecksChange(checks, nextAnswer);
  }

  function handleDefectVideoChange(defect: SelectedDefect, video: InspectionVideo | null) {
    const clips = (answer.defectVideos ?? []).filter((clip) => !matchFinding(clip, defect));
    if (video) clips.push({ ...video, defectId: defect.defectId, itemDefectId: defect.itemDefectId, part: defect.part });
    onChecksChange(checks, { ...deriveAnswer(checks, selectedDefects), defectVideos: clips });
  }

  const activeTemplateDefect = modalDefectIdx !== null ? availableDefects[modalDefectIdx] ?? null : null;
  const activeFinding = activeTemplateDefect
    ? selectedDefects.find((f) => matchFinding(f, activeTemplateDefect)) ?? null
    : null;
  const activePass = activeTemplateDefect && modalDefectIdx !== null &&
    checks[defectRowKey(activeTemplateDefect, modalDefectIdx)] === "PASS";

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

      {/* Defect List Subheader */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs sm:text-sm font-semibold text-ti-200">
          รายการที่ต้องเช็กในหัวข้อนี้ ({availableDefects.length} รายการ)
          <span className="ml-2 font-mono text-xs font-normal text-ti-400">
            เช็กแล้ว {checkedCount}/{availableDefects.length}
          </span>
        </p>
        {checkedCount < availableDefects.length && !correction?.lockChoices && (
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
      <ul ref={listRef} className="space-y-2.5">
        {availableDefects.map((defect, idx) => {
          const key = defectRowKey(defect, idx);
          const choice = checks[key] ?? null;
          const finding =
            choice === "NG" ? selectedDefects.find((f) => matchFinding(f, defect)) : undefined;
          const { photos, video, missingPhoto, missingVideo, missingValue, canTakePhoto, canTakeVideo } =
            getRowEvidence(defect, choice, finding);
          const correctionFields = correction?.renderCorrectionFields(key, finding);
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

                    {/* Evidence summary and dialog entry */}
                    {!correctionFields && (choice === "NG" || (choice === "PASS" && (canTakePhoto || canTakeVideo))) && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <EvidenceSummaryButton
                          photoCount={canTakePhoto ? photos.length : undefined}
                          missingPhoto={missingPhoto}
                          missingVideo={missingVideo}
                          missingValue={missingValue}
                          onClick={() => {
                            triggerHaptic("tap");
                            openEvidence(idx);
                          }}
                        >
                          {video && <span>· วิดีโอ 1 คลิป</span>}
                          {finding?.measuredValue?.trim() && (
                            <span className="font-mono text-cyan-600 dark:text-cyan-300">
                              · {finding.measuredValue}
                            </span>
                          )}
                        </EvidenceSummaryButton>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Per-Defect Pass / NG / N/A Controls */}
                <div className="shrink-0 rounded-xl border border-carbon-700/80 bg-carbon-800/90 p-1.5 space-y-1">
                  <p className="text-center text-[10px] font-medium text-ti-400">
                    {correction?.lockChoices ? "ผลตรวจที่บันทึกไว้" : "เลือกผลตรวจ (Pass, NG หรือ N/A)"}
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      aria-pressed={choice === "PASS"}
                      disabled={correction?.lockChoices}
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
                      disabled={correction?.lockChoices}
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
                      disabled={correction?.lockChoices}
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
              {correctionFields}
            </li>
          );
        })}
      </ul>

      {!correction && (requiresPhoto || requiresVideo || (!isAllNa && (overviewPhotos.length > 0 || Boolean(answer.video)))) && (
        <div data-inspection-incomplete={missingTopicMedia ? "true" : undefined} tabIndex={-1} className="scroll-mt-16 space-y-2">
          <h3 className="text-sm font-semibold text-ti-100">{requiresPhoto || overviewPhotos.length ? "หลักฐานภาพรวมของหัวข้อ" : "วิดีโอหลักฐานของหัวข้อ"}</h3>
          <EvidenceCapture
            key={answer.status ?? "pending"}
            photos={overviewPhotos}
            maxPhotos={MAX_TOPIC_OVERVIEW_PHOTOS}
            showEvidenceSummary
            video={answer.video}
            missingNotes={overviewPhotos.length > MAX_TOPIC_OVERVIEW_PHOTOS ? ["ลบรูปภาพรวมให้เหลือไม่เกิน 5 รูป"] : requiresPhoto && !overviewPhotos.length ? ["ถ่ายรูปภาพรวมอย่างน้อย 1 รูป"] : []}
            requiresPhoto={requiresPhoto}
            hidePhotoCapture={!requiresPhoto && overviewPhotos.length === 0}
            topicPhotoOnly={item.inputType === "PASS_FAIL" && !requiresVideo && !answer.video}
            requiresVideo={requiresVideo}
            onPhotosChange={handleTopicPhotosChange}
            onVideoChange={handleVideoChange}
          />
        </div>
      )}

      {/* Evidence Modal (Image 2: Photo Grid + Delete + ถ่ายรูปเพิ่ม / ถ่ายวิดีโอเพิ่ม) */}
      {activeTemplateDefect && (activeFinding || activePass) &&
        (() => {
          const { photos, photoRequired, videoRequired, video, missingVideo, canTakePhoto, canTakeVideo } =
            getRowEvidence(activeTemplateDefect, activePass ? "PASS" : "NG", activeFinding ?? undefined);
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
                        {canTakePhoto ? "รูปหลักฐาน" : "วิดีโอหลักฐาน"} ({activeTemplateDefect.part || activeTemplateDefect.nameTh})
                        {(photoRequired || videoRequired) && <span className="text-fail"> *</span>}
                      </h3>
                      {canTakePhoto && <span className="font-mono text-xs text-ti-400 shrink-0">
                        {photos.length}/{MAX_DEFECT_PHOTOS} รูป
                      </span>}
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
                  {canTakePhoto && (photos.length > 0 ? (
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
                          {!correction && <button
                            type="button"
                            onClick={() => handleRemovePhoto(pIdx)}
                            className="flex h-8 w-full items-center justify-center rounded-lg bg-fail/15 text-xs font-bold text-fail hover:bg-fail/25 transition-colors cursor-pointer"
                          >
                            ลบรูป
                          </button>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-fail/50 bg-fail/5 px-4 py-8 text-center space-y-1">
                      <p className={`text-sm font-semibold ${photoRequired ? "text-fail" : "text-ti-200"}`}>{photoRequired ? "ยังไม่มีรูปหลักฐาน" : "ถ่ายรูปเพิ่มได้ตามต้องการ"}</p>
                      <p className="text-xs text-ti-400">
                        {correction ? "รูปที่บันทึกไว้จะแสดงในหน้านี้" : "กดปุ่ม “ถ่ายรูปเพิ่ม” ด้านล่างเพื่อถ่ายรูปจุดที่ตรวจ"}
                      </p>
                    </div>
                  ))}

                  {/* Measured Value (if required by this defect) */}
                  {!activePass && activeFinding && (activeTemplateDefect.requiresValue || (correction && activeFinding.measuredValue != null)) && (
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
                          readOnly={correction?.lockMeasurements}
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
                  {!correction && !activePass && activeFinding && activeTemplateDefect.disposition === "CHOOSE" && (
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
                  {missingVideo && <p className="text-xs font-semibold text-fail">ยังขาดวิดีโอหลักฐาน</p>}
                  {correction ? (video?.uri && <video src={video.uri} controls preload="none" className="w-full rounded-xl" />) : <EvidenceCapture
                    key={modalDefectIdx}
                    cameraLayout="defect"
                    photos={photos}
                    maxPhotos={MAX_DEFECT_PHOTOS}
                    video={video}
                    missingNotes={[]}
                    requiresPhoto={photoRequired}
                    hidePhotoCapture={!canTakePhoto}
                    topicPhotoOnly={!canTakeVideo}
                    requiresVideo={videoRequired}
                    onPhotosChange={(nextPhotos) => {
                      const photo = nextPhotos.at(-1);
                      if (nextPhotos.length > photos.length && photo) handleSpotSnap(photo.uri);
                    }}
                    onVideoChange={(clip) => handleDefectVideoChange(activeTemplateDefect, clip)}
                  />}
                </div>
              </div>
            </div>
          );
          return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
        })()}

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
