"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useDisplayMode } from "@/lib/display-mode/store";
import {
  EXTRA_UNIT_PHOTO_PRESETS,
  MAX_EXTRA_UNIT_PHOTOS,
  UNIT_PHOTO_SLOT_HINTS,
  UNIT_PHOTO_SLOT_LABELS,
} from "@/lib/inspections/rules";
import {
  UNIT_PHOTO_DRAFT_SAVE_ERROR,
  type UnitPhotoDraftSaveStatus,
} from "@/lib/inspections/unit-photo-draft";
import {
  EXTRA_UNIT_PHOTO_SLOTS,
  REQUIRED_UNIT_PHOTO_SLOTS,
  type ExtraUnitPhotoSlot,
  type RequiredUnitPhotoSlot,
  type UnitPhotoSlot,
  type UnitWalkaroundPhoto,
} from "@/lib/inspections/types";
import { UnitWalkaroundCameraDialog } from "@/components/inspections/UnitWalkaroundCameraDialog";

type Props = {
  photos: readonly UnitWalkaroundPhoto[];
  /** Returns `true` (or void) once confirmed saved in device storage, or `false` on write failure (MOB-11). */
  onPhotosChange: (next: UnitWalkaroundPhoto[]) => void | boolean | Promise<boolean>;
  required: boolean;
  modelCode: string;
  serialPump: string;
  inspectorName: string;
  mode?: "step" | "inline";
  isConcession?: boolean;
  /** Slots confirmed persisted in device storage (MOB-11). If omitted, assumes all displayed photos are saved. */
  savedSlots?: readonly UnitPhotoSlot[];
  draftStatus?: UnitPhotoDraftSaveStatus;
  draftError?: string | null;
  onRetrySaveDraft?: () => Promise<boolean> | void;
  requiredPhotoCount?: number;
  maxPhotos?: number;
};

type CameraSession = {
  initialSlot: UnitPhotoSlot;
  initialLabel?: string;
  continuous: boolean;
};

/**
 * Guided 4-angle (+ up to 3 optional extra angles) Unit Walkaround Photos step.
 * Reused in InspectionRunnerView (S06) and ReworkRunnerView (S08).
 */
export function UnitPhotosStep({
  photos,
  onPhotosChange,
  required,
  modelCode,
  serialPump,
  inspectorName,
  mode = "step",
  isConcession = false,
  savedSlots,
  draftStatus = "idle",
  draftError = null,
  onRetrySaveDraft,
  requiredPhotoCount = REQUIRED_UNIT_PHOTO_SLOTS.length,
  maxPhotos = REQUIRED_UNIT_PHOTO_SLOTS.length + MAX_EXTRA_UNIT_PHOTOS,
}: Props) {
  const { effectiveMode, reducedMotion } = useDisplayMode();
  const isLite = effectiveMode === "lite";
  const isStatic = isLite || reducedMotion;
  const [cameraSession, setCameraSession] = useState<CameraSession | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<string>(EXTRA_UNIT_PHOTO_PRESETS[0]);
  const [customTagMode, setCustomTagMode] = useState(false);
  const [customTagText, setCustomTagText] = useState("");
  const [lightboxPhoto, setLightboxPhoto] = useState<UnitWalkaroundPhoto | null>(null);
  const [retryingSave, setRetryingSave] = useState(false);

  const photoBySlot = useMemo(
    () => new Map(photos.map((p) => [p.slot, p])),
    [photos],
  );
  const savedSlotSet = useMemo(
    () => (savedSlots ? new Set(savedSlots) : null),
    [savedSlots],
  );
  const isSlotConfirmedSaved = (slot: UnitPhotoSlot) =>
    savedSlotSet ? savedSlotSet.has(slot) : draftStatus !== "saving" && draftStatus !== "error";

  const requiredSlots = REQUIRED_UNIT_PHOTO_SLOTS.slice(0, Math.max(1, Math.min(requiredPhotoCount, REQUIRED_UNIT_PHOTO_SLOTS.length)));
  const maxExtraPhotos = Math.max(0, maxPhotos - requiredSlots.length);
  const requiredPhotosCount = requiredSlots.filter((s) =>
    photoBySlot.has(s),
  ).length;
  const requiredConfirmedCount = requiredSlots.filter(
    (s) => photoBySlot.has(s) && isSlotConfirmedSaved(s),
  ).length;
  const extraPhotos = EXTRA_UNIT_PHOTO_SLOTS.flatMap((slot) => {
    const found = photoBySlot.get(slot);
    return found ? [found] : [];
  });
  const firstMissingRequired: RequiredUnitPhotoSlot | undefined =
    requiredSlots.find((s) => !photoBySlot.has(s));
  const nextExtraSlot: ExtraUnitPhotoSlot | undefined =
    extraPhotos.length < maxExtraPhotos ? EXTRA_UNIT_PHOTO_SLOTS.find((s) => !photoBySlot.has(s)) : undefined;

  async function upsertPhoto(photo: UnitWalkaroundPhoto): Promise<boolean> {
    const next = [...photos.filter((p) => p.slot !== photo.slot), photo];
    const outcome = await onPhotosChange(next);
    return outcome !== false;
  }

  function removePhoto(slot: UnitPhotoSlot) {
    void onPhotosChange(photos.filter((p) => p.slot !== slot));
  }

  async function handleRetryDraft() {
    if (!onRetrySaveDraft || retryingSave) return;
    setRetryingSave(true);
    try {
      await onRetrySaveDraft();
    } finally {
      setRetryingSave(false);
    }
  }

  const resolvedExtraLabel = customTagMode
    ? customTagText.trim() || "รูปเพิ่มเติม"
    : selectedPreset;

  return (
    <section
      aria-label="ถ่ายรูปรอบตัวเครื่อง"
      className={
        mode === "inline"
          ? "rounded-panel border border-carbon-700 bg-carbon-800 p-4 sm:p-5 space-y-4 shadow-sm"
          : "space-y-4 pt-1"
      }
    >
      {/* Header */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                required
                  ? "border-ember-500/50 bg-ember-500/15 text-ember-400"
                  : "border-cyan-500/40 bg-cyan-500/10 text-cyan-300"
              }`}
            >
              {required
                ? (requiredSlots.length === 1 ? "บังคับอย่างน้อย 1 รูป · สูงสุด 5 รูป" : "บังคับ 4 ด้านหลัก")
                : "ไม่บังคับ · ข้ามได้"}
            </span>
            {isConcession && (
              <span className="inline-flex items-center rounded-full border border-amber-500/50 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                ผ่านแบบอนุโลม (Concession)
              </span>
            )}
          </div>
          <span className="font-mono text-xs text-ti-300">
            มุมหลัก {requiredPhotosCount}/{requiredSlots.length} · เพิ่มเติม {extraPhotos.length}/{maxExtraPhotos}
          </span>
        </div>

        <div>
          <h2 className="text-base sm:text-lg font-bold text-ti-50">
            ถ่ายรูปรอบตัวเครื่องก่อนส่งมอบ
          </h2>
          <p className="text-xs text-ti-300 leading-relaxed">
            {required
              ? "ถ่ายจากกล้องสดให้ครบ 4 ด้าน (หน้า / หลัง / ซ้าย / ขวา)"
              : "เลือกมุมที่ต้องการถ่ายจากกล้องสด"} ระบบประทับลายน้ำ{" "}
            <span className="font-medium text-ti-100">
              รุ่น · Serial · มุมกล้อง · ผู้ตรวจ · วันเวลา
            </span>{" "}
            ให้อัตโนมัติ
          </p>
        </div>
      </div>

      {/* Storage Persistence Error Banner (MOB-11) */}
      {(draftStatus === "error" || draftError) && (
        <div
          role="alert"
          className="rounded-2xl border border-fail/60 bg-fail/10 p-3.5 text-xs text-fail space-y-2"
        >
          <div className="space-y-0.5">
            <p className="font-bold">{draftError ?? UNIT_PHOTO_DRAFT_SAVE_ERROR}</p>
            <p className="text-[11px] text-ti-200 leading-relaxed">
              พื้นที่จัดเก็บในเครื่องอาจเต็มหรือถูกจำกัด กรุณาลองบันทึกอีกครั้งก่อนออกจากหน้านี้
            </p>
          </div>
          {onRetrySaveDraft && (
            <button
              type="button"
              disabled={retryingSave}
              onClick={() => void handleRetryDraft()}
              className="inline-flex h-9 items-center justify-center rounded-control border border-fail/60 bg-carbon-900 px-3.5 text-xs font-semibold text-ti-50 hover:bg-carbon-800 disabled:opacity-50 cursor-pointer"
            >
              {retryingSave ? "กำลังบันทึก…" : "ลองบันทึกอีกครั้ง"}
            </button>
          )}
        </div>
      )}

      {/* Quick Continuous Capture CTA */}
      {firstMissingRequired ? (
        <button
          type="button"
          onClick={() =>
            setCameraSession({
              initialSlot: firstMissingRequired,
              continuous: true,
            })
          }
          className={`h-12 w-full rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 text-carbon-950 text-sm font-bold cursor-pointer flex items-center justify-center gap-2 ${isStatic ? "" : "shadow-md transition-all active:scale-[0.99]"}`}
        >
          <span>
            {requiredPhotosCount === 0
              ? `เปิดกล้องถ่ายรูป${requiredSlots.length > 1 ? `ต่อเนื่อง ${requiredSlots.length} ด้าน` : ""}`
              : `ถ่ายต่อด้านที่ยังขาด (${UNIT_PHOTO_SLOT_LABELS[firstMissingRequired]})`}
          </span>
        </button>
      ) : draftStatus === "saving" ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-amber-500/50 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-300 font-semibold"
        >
          <span>กำลังเก็บรูปในเครื่อง…</span>
          <span className="font-mono">{requiredConfirmedCount}/{requiredSlots.length}</span>
        </div>
      ) : requiredConfirmedCount === requiredSlots.length && draftStatus !== "error" ? (
        <div className="rounded-2xl border border-pass/50 bg-pass/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-pass font-semibold">
          <span>✓ เก็บภาพครบทั้ง 4 ด้านหลักลงเครื่องแล้ว</span>
          <span className="font-mono">{requiredConfirmedCount}/{requiredSlots.length}</span>
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-500/50 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-amber-300 font-semibold">
          <span>ถ่ายครบ 4 ด้านแล้ว · รอยืนยันการเก็บลงเครื่อง</span>
          <span className="font-mono">{requiredConfirmedCount}/{requiredSlots.length}</span>
        </div>
      )}

      {/* 2x2 Grid for 4 Required Angles */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
        {REQUIRED_UNIT_PHOTO_SLOTS.map((slot) => {
          const photo = photoBySlot.get(slot);
          const label = UNIT_PHOTO_SLOT_LABELS[slot];
          const hint = UNIT_PHOTO_SLOT_HINTS[slot];

          if (!photo) {
            return (
              <button
                key={slot}
                type="button"
                onClick={() =>
                  setCameraSession({
                    initialSlot: slot,
                    continuous: true,
                  })
                }
                className="group flex flex-col justify-between rounded-2xl border border-dashed border-carbon-600 bg-carbon-900/60 p-3 text-left aspect-[4/3] hover:border-ember-500/70 hover:bg-carbon-900 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs sm:text-sm font-bold text-ti-100 group-hover:text-ember-300">
                    {label}
                  </span>
                  <span className="rounded bg-carbon-800 px-1.5 py-0.5 font-mono text-[10px] text-ti-400">
                    {required && requiredSlots.includes(slot) ? "บังคับ" : "เสริม"}
                  </span>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] text-ti-400 line-clamp-2 leading-snug">{hint}</p>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ember-400">
                    แตะเพื่อถ่ายรูป →
                  </span>
                </div>
              </button>
            );
          }

          const confirmedSaved = isSlotConfirmedSaved(slot);

          return (
            <div
              key={slot}
              className={`relative flex flex-col overflow-hidden rounded-2xl border bg-carbon-900 ${
                confirmedSaved
                  ? "border-pass/60"
                  : draftStatus === "error"
                    ? "border-fail/70"
                    : "border-amber-500/60"
              }`}
            >
              <button
                type="button"
                onClick={() => setLightboxPhoto(photo)}
                className="relative aspect-[4/3] w-full overflow-hidden bg-black cursor-pointer group"
                title={`ดูภาพ${label}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.uri}
                  alt={`${label} - ${serialPump}`}
                  loading="lazy"
                  decoding="async"
                  className={`h-full w-full object-cover ${isStatic ? "" : "transition-transform group-hover:scale-105"}`}
                />
                <span
                  className={`absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white shadow ${
                    confirmedSaved
                      ? "bg-pass/90"
                      : draftStatus === "error"
                        ? "bg-fail/95"
                        : "bg-amber-600/95"
                  }`}
                >
                  {confirmedSaved
                    ? `✓ ${label}`
                    : draftStatus === "error"
                      ? `! ยังไม่บันทึก · ${label}`
                      : `กำลังเก็บ… ${label}`}
                </span>
              </button>
              <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 border-t border-carbon-700/70 bg-carbon-900/90">
                <button
                  type="button"
                  onClick={() =>
                    setCameraSession({
                      initialSlot: slot,
                      continuous: false,
                    })
                  }
                  className="text-[11px] font-semibold text-ember-400 hover:text-ember-300 cursor-pointer"
                >
                  ถ่ายใหม่
                </button>
                <button
                  type="button"
                  onClick={() => removePhoto(slot)}
                  aria-label={`ลบรูป${label}`}
                  className="text-[11px] text-ti-400 hover:text-fail cursor-pointer"
                >
                  ลบ
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Optional Extra Photos (0–3) with Quick Preset Chips */}
      <div className="rounded-2xl border border-carbon-700/80 bg-carbon-900/50 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-ti-100">
              รูปเพิ่มเติมจุดสำคัญ (ไม่บังคับ · สูงสุด {maxExtraPhotos} รูป)
            </h3>
            <p className="text-[11px] text-ti-400">
              เลือกป้ายมุมที่ต้องการถ่ายก่อนกดเปิดกล้องเพื่อระบุลงบนลายน้ำและรายงาน
            </p>
          </div>
          <span className="font-mono text-xs text-ti-300 shrink-0">
            {extraPhotos.length}/{maxExtraPhotos}
          </span>
        </div>

        {/* Preset Tag Chips */}
        {nextExtraSlot && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {EXTRA_UNIT_PHOTO_PRESETS.map((preset) => {
                const active = !customTagMode && selectedPreset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setCustomTagMode(false);
                      setSelectedPreset(preset);
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "border-ember-500 bg-ember-500/20 text-ember-300 font-semibold"
                        : "border-carbon-700 bg-carbon-800 text-ti-300 hover:border-carbon-500"
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setCustomTagMode(true)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  customTagMode
                    ? "border-ember-500 bg-ember-500/20 text-ember-300 font-semibold"
                    : "border-carbon-700 bg-carbon-800 text-ti-300 hover:border-carbon-500"
                }`}
              >
                อื่นๆ (ระบุเอง)
              </button>
            </div>

            {customTagMode && (
              <input
                type="text"
                maxLength={120}
                value={customTagText}
                onChange={(e) => setCustomTagText(e.target.value)}
                placeholder="เช่น สภาพแพ็กกิ้ง / วาล์วเดรน / ตำแหน่งพิเศษ..."
                className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-950 px-3 text-xs text-ti-100 placeholder:text-ti-500 focus:border-ember-500 focus:outline-none"
              />
            )}

            <button
              type="button"
              onClick={() =>
                setCameraSession({
                  initialSlot: nextExtraSlot,
                  initialLabel: resolvedExtraLabel,
                  continuous: false,
                })
              }
              className="h-10 w-full rounded-control border border-ti-600 bg-carbon-800 hover:border-ember-500 hover:text-ember-300 text-xs font-semibold text-ti-100 transition-colors cursor-pointer"
            >
              + เปิดกล้องถ่ายรูปเพิ่มเติม ({resolvedExtraLabel})
            </button>
          </div>
        )}

        {/* Extra Photos Grid */}
        {extraPhotos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {extraPhotos.map((photo) => (
              <div
                key={photo.slot}
                className="relative overflow-hidden rounded-xl border border-carbon-600 bg-carbon-900"
              >
                <button
                  type="button"
                  onClick={() => setLightboxPhoto(photo)}
                  className="relative aspect-square w-full overflow-hidden bg-black cursor-pointer"
                  title={photo.label}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.uri}
                    alt={photo.label}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => removePhoto(photo.slot)}
                  aria-label={`ลบรูป ${photo.label}`}
                  className="absolute top-1 right-1 size-6 rounded-full bg-black/80 text-xs text-white flex items-center justify-center hover:bg-fail cursor-pointer"
                >
                  ✕
                </button>
                <div className="px-2 py-1 text-[10px] text-ti-200 truncate border-t border-carbon-700/70">
                  {photo.label}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Camera Dialog */}
      {cameraSession && (
        <UnitWalkaroundCameraDialog
          initialSlot={cameraSession.initialSlot}
          initialLabel={cameraSession.initialLabel}
          continuous={cameraSession.continuous}
          capturedPhotos={photos}
          modelCode={modelCode}
          serialPump={serialPump}
          inspectorName={inspectorName}
          onCapture={upsertPhoto}
          onClose={() => setCameraSession(null)}
        />
      )}

      {/* Lightbox Modal */}
      {typeof document !== "undefined" &&
        lightboxPhoto &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lightboxPhoto.label}
            className={`fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 ${effectiveMode === "full" ? "backdrop-blur-sm" : ""}`}
            onClick={() => setLightboxPhoto(null)}
          >
            <div
              className={`relative max-w-2xl w-full rounded-2xl border border-carbon-600 bg-carbon-900 p-3 space-y-2 ${isLite ? "shadow-md" : "shadow-2xl"}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-xs font-bold text-ti-50">
                  {lightboxPhoto.label} · S/N {serialPump}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxPhoto(null)}
                  className="size-8 rounded-lg border border-carbon-600 bg-carbon-800 text-ti-200 hover:text-white cursor-pointer"
                  aria-label="ปิดรูปภาพ"
                >
                  ✕
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxPhoto.uri}
                alt={lightboxPhoto.label}
                className="max-h-[75vh] w-full object-contain rounded-xl bg-black"
              />
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
