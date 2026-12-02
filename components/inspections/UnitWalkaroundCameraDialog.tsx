"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useDisplayMode, useDisplayTransitionLock } from "@/lib/display-mode/store";
import { triggerHaptic } from "@/lib/inspections/haptics";
import { captureWatermarkedPhoto } from "@/lib/inspections/photo-watermark";
import { UNIT_PHOTO_DRAFT_SAVE_ERROR } from "@/lib/inspections/unit-photo-draft";
import {
  UNIT_PHOTO_SLOT_HINTS,
  UNIT_PHOTO_SLOT_LABELS,
} from "@/lib/inspections/rules";
import {
  EXTRA_UNIT_PHOTO_SLOTS,
  REQUIRED_UNIT_PHOTO_SLOTS,
  type RequiredUnitPhotoSlot,
  type UnitPhotoSlot,
  type UnitWalkaroundPhoto,
} from "@/lib/inspections/types";
import { cameraProblem } from "@/lib/scan/camera";
import { openLiveCameraStream, type FacingMode } from "@/components/inspections/EvidenceCapture";

type Props = {
  initialSlot: UnitPhotoSlot;
  initialLabel?: string;
  continuous?: boolean;
  capturedPhotos: readonly UnitWalkaroundPhoto[];
  modelCode: string;
  serialPump: string;
  inspectorName: string;
  /** Returns `true` (or void) once confirmed saved in device storage, or `false` on write failure (MOB-11). */
  onCapture: (photo: UnitWalkaroundPhoto) => void | boolean | Promise<boolean>;
  onClose: () => void;
};

type Status = { kind: "starting" } | { kind: "ready" } | { kind: "error"; message: string };

function isRequiredSlot(slot: UnitPhotoSlot): slot is RequiredUnitPhotoSlot {
  return (REQUIRED_UNIT_PHOTO_SLOTS as readonly string[]).includes(slot);
}

/**
 * Full-screen WebRTC Live Camera Dialog for Unit Walkaround Photos (4 required angles + up to 3 extras).
 * Supports continuous guided capture across Front -> Back -> Left -> Right and embeds automatic
 * canvas watermarks (Model, S/N, Angle, Inspector Name, Date/Time).
 */
export function UnitWalkaroundCameraDialog({
  initialSlot,
  initialLabel,
  continuous = true,
  capturedPhotos,
  modelCode,
  serialPump,
  inspectorName,
  onCapture,
  onClose,
}: Props) {
  useDisplayTransitionLock(true, "walkaround-camera");
  const { effectiveMode, reducedMotion } = useDisplayMode();
  const isStatic = effectiveMode === "lite" || reducedMotion;
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [status, setStatus] = useState<Status>({ kind: "starting" });
  const [facingMode, setFacingMode] = useState<FacingMode>("environment");
  const [attempt, setAttempt] = useState(0);
  const [activeSlot, setActiveSlot] = useState<UnitPhotoSlot>(initialSlot);
  const [activeExtraLabel, setActiveExtraLabel] = useState<string>(initialLabel ?? "");
  const [snapBanner, setSnapBanner] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingRetryPhoto, setPendingRetryPhoto] = useState<UnitWalkaroundPhoto | null>(null);
  const [savingCapture, setSavingCapture] = useState(false);
  const [flashActive, setFlashActive] = useState(false);

  const capturedSlotMap = useMemo(
    () => new Map(capturedPhotos.map((p) => [p.slot, p])),
    [capturedPhotos],
  );

  const requiredDoneCount = REQUIRED_UNIT_PHOTO_SLOTS.filter((s) =>
    capturedSlotMap.has(s),
  ).length;
  const allRequiredDone = requiredDoneCount === REQUIRED_UNIT_PHOTO_SLOTS.length;

  const nextAvailableExtraSlot = EXTRA_UNIT_PHOTO_SLOTS.find(
    (s) => !capturedSlotMap.has(s),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    const stop = () => {
      stopped = true;
      stream?.getTracks().forEach((track) => track.stop());
    };

    async function start() {
      try {
        stream = await openLiveCameraStream(facingMode);
      } catch (error) {
        if (!stopped) setStatus({ kind: "error", message: cameraProblem(error) });
        return;
      }
      if (stopped) return stop();
      const video = videoRef.current;
      if (!video) return stop();
      video.srcObject = stream;
      void video.play().catch(() => undefined);
      if (!stopped) setStatus({ kind: "ready" });
    }

    void start();
    return stop;
  }, [facingMode, attempt]);

  function handleSwitchFacing() {
    setFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
  }

  function retry() {
    setStatus({ kind: "starting" });
    setAttempt((count) => count + 1);
  }

  const activeAngleLabel = isRequiredSlot(activeSlot)
    ? UNIT_PHOTO_SLOT_LABELS[activeSlot]
    : activeExtraLabel.trim() || UNIT_PHOTO_SLOT_LABELS[activeSlot];

  const activeHint = isRequiredSlot(activeSlot)
    ? UNIT_PHOTO_SLOT_HINTS[activeSlot]
    : "ถ่ายภาพมุมเสริมหรือรายละเอียดสำคัญของเครื่อง";

  async function persistAndAdvance(photo: UnitWalkaroundPhoto, angleLabel: string) {
    setSavingCapture(true);
    setSaveError(null);
    setSnapBanner("กำลังเก็บรูปลงเครื่อง…");

    let saved = true;
    try {
      const outcome = await onCapture(photo);
      saved = outcome !== false;
    } catch {
      saved = false;
    } finally {
      setSavingCapture(false);
    }

    if (!saved) {
      setSnapBanner(null);
      setSaveError(UNIT_PHOTO_DRAFT_SAVE_ERROR);
      setPendingRetryPhoto(photo);
      triggerHaptic("warn");
      return;
    }

    setPendingRetryPhoto(null);
    setSaveError(null);

    if (!continuous) {
      onClose();
      return;
    }

    const updatedSet = new Set(capturedPhotos.map((p) => p.slot));
    updatedSet.add(photo.slot);

    if (isRequiredSlot(photo.slot)) {
      const currentIdx = REQUIRED_UNIT_PHOTO_SLOTS.indexOf(photo.slot);
      const nextRequired =
        REQUIRED_UNIT_PHOTO_SLOTS.slice(currentIdx + 1).find((s) => !updatedSet.has(s)) ??
        REQUIRED_UNIT_PHOTO_SLOTS.find((s) => !updatedSet.has(s));

      if (nextRequired) {
        setSnapBanner(`บันทึก ${angleLabel} แล้ว → เลื่อนไป ${UNIT_PHOTO_SLOT_LABELS[nextRequired]}`);
        setActiveSlot(nextRequired);
      } else {
        setSnapBanner("ถ่ายครบทั้ง 4 ด้านหลักแล้ว ✓");
        triggerHaptic("complete");
      }
    } else {
      setSnapBanner(`บันทึกรูปเพิ่มเติม (${angleLabel}) แล้ว ✓`);
      setActiveSlot("FRONT");
      setActiveExtraLabel("");
    }
  }

  function handleSnap() {
    const videoEl = videoRef.current;
    if (!videoEl || status.kind !== "ready" || savingCapture) return;

    const captured = captureWatermarkedPhoto(videoEl, {
      modelCode,
      serialPump,
      angleLabel: activeAngleLabel,
      inspectorName,
    });
    if (!captured) return;

    const newPhoto: UnitWalkaroundPhoto = {
      id: `unit-photo-${activeSlot}-${Date.now()}`,
      slot: activeSlot,
      label: activeAngleLabel,
      uri: captured.uri,
      timestamp: captured.timestamp,
      bytes: captured.bytes,
    };

    triggerHaptic("shutter");
    if (!isStatic) {
      setFlashActive(true);
      window.setTimeout(() => setFlashActive(false), 160);
    }

    void persistAndAdvance(newPhoto, activeAngleLabel);
  }

  const activeThumb = capturedSlotMap.get(activeSlot);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      data-theme-surface="dark"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="camera-viewfinder m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-black p-0 text-white backdrop:bg-black"
    >
      {/* Fullscreen Live Video Feed */}
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover"
      />

      {/* Shutter flash effect */}
      {flashActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-white/60 transition-opacity duration-150"
        />
      )}

      {/* Subtle Framing Guides */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-6 top-32 bottom-44 rounded-2xl border border-white/25"
      >
        <span className="absolute -left-0.5 -top-0.5 h-6 w-6 rounded-tl-xl border-l-3 border-t-3 border-ember-400" />
        <span className="absolute -right-0.5 -top-0.5 h-6 w-6 rounded-tr-xl border-r-3 border-t-3 border-ember-400" />
        <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-xl border-b-3 border-l-3 border-ember-400" />
        <span className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-xl border-b-3 border-r-3 border-ember-400" />
      </div>

      {/* Top Floating Header + 4-Angle Progress Pills */}
      <div className="absolute inset-x-0 top-0 space-y-2.5 bg-gradient-to-b from-black/95 via-black/75 to-transparent px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <span className="inline-block rounded-md bg-ember-500 px-2 py-0.5 text-[10px] font-bold text-carbon-950 uppercase tracking-wider">
              {continuous ? "โหมดถ่ายต่อเนื่องรอบเครื่อง" : "ถ่ายซ่อมเฉพาะมุม"}
            </span>
            <h2 id={`${id}-title`} className="text-sm sm:text-base font-bold text-white truncate">
              มุมปัจจุบัน: {activeAngleLabel}
            </h2>
            <p className="text-[11px] text-ti-200 truncate">{activeHint}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSwitchFacing}
              className="h-9 rounded-control border border-white/40 bg-black/60 px-3 text-xs text-white hover:bg-white/20 active:scale-95 transition-all cursor-pointer"
            >
              สลับกล้อง
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-control border border-white/50 bg-black/60 px-3.5 text-xs font-medium text-white hover:bg-white/15 active:scale-95 transition-all cursor-pointer"
            >
              ปิด
            </button>
          </div>
        </div>

        {/* 4 Required Angle Pills */}
        <div className="grid grid-cols-4 gap-1.5">
          {REQUIRED_UNIT_PHOTO_SLOTS.map((slot) => {
            const isCurrent = activeSlot === slot;
            const isDone = capturedSlotMap.has(slot);
            return (
              <button
                key={slot}
                type="button"
                onClick={() => {
                  setActiveSlot(slot);
                  setSnapBanner(null);
                }}
                className={`h-9 rounded-lg border px-1.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  isCurrent
                    ? "border-ember-400 bg-ember-500 text-carbon-950 shadow"
                    : isDone
                      ? "border-pass/70 bg-pass/25 text-pass"
                      : "border-white/30 bg-black/60 text-white/85 hover:bg-white/10"
                }`}
              >
                {isDone && <span aria-hidden="true">✓</span>}
                <span className="truncate">{UNIT_PHOTO_SLOT_LABELS[slot]}</span>
              </button>
            );
          })}
        </div>

        {saveError && (
          <div
            role="alert"
            className="rounded-lg border border-fail/80 bg-black/90 px-3 py-2 text-center text-xs font-medium text-red-200 space-y-1.5"
          >
            <p>{saveError}</p>
            {pendingRetryPhoto && (
              <button
                type="button"
                disabled={savingCapture}
                onClick={() => void persistAndAdvance(pendingRetryPhoto, pendingRetryPhoto.label)}
                className="inline-flex h-8 items-center justify-center rounded-control border border-red-300/60 bg-fail/20 px-3 text-xs font-semibold text-white hover:bg-fail/30 disabled:opacity-50 cursor-pointer"
              >
                {savingCapture ? "กำลังบันทึก…" : "ลองบันทึกอีกครั้ง"}
              </button>
            )}
          </div>
        )}

        {snapBanner && !saveError && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-pass/60 bg-black/85 px-3 py-1.5 text-center text-xs font-medium text-pass"
          >
            {snapBanner}
          </div>
        )}
      </div>

      {/* Bottom Floating Bar: Watermark badge + Shutter OR Completion Controls */}
      <div className="absolute inset-x-0 bottom-0 space-y-2.5 bg-gradient-to-t from-black/95 via-black/80 to-transparent px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10 text-center flex flex-col items-center">
        {status.kind === "error" ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-200">
              {status.message}
            </p>
            <button
              type="button"
              onClick={retry}
              className="h-11 rounded-control bg-white px-5 text-sm font-semibold text-black hover:bg-ti-100 cursor-pointer"
            >
              ลองอีกครั้ง
            </button>
          </div>
        ) : (
          <>
            {continuous && allRequiredDone && isRequiredSlot(activeSlot) && (
              <div className="w-full max-w-md rounded-2xl border border-pass/60 bg-black/85 p-3 space-y-2">
                <p className="text-xs font-semibold text-pass">
                  ถ่ายครบทั้ง 4 ด้านหลักแล้ว ({requiredDoneCount}/4)
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {nextAvailableExtraSlot && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSlot(nextAvailableExtraSlot);
                        setActiveExtraLabel("ภาพเพิ่มเติมรอบตัวเครื่อง");
                        setSnapBanner(null);
                      }}
                      className="h-10 flex-1 rounded-control border border-white/40 bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
                    >
                      + ถ่ายรูปเพิ่มเติม ({capturedPhotos.length - 4}/3)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-10 flex-1 rounded-control bg-pass px-4 text-xs font-bold text-white shadow hover:bg-pass/90 cursor-pointer"
                  >
                    เสร็จสิ้น · ดูภาพรวม ✓
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-center gap-5">
              {/* Thumbnail preview of current slot if already taken */}
              <div className="w-12 h-12 rounded-lg border border-white/30 bg-black/60 overflow-hidden flex items-center justify-center shrink-0">
                {activeThumb ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={activeThumb.uri}
                    alt={activeThumb.label}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="font-mono text-[10px] text-white/60">
                    {requiredDoneCount}/4
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={status.kind !== "ready" || savingCapture}
                onClick={handleSnap}
                aria-label={`ถ่ายรูป${activeAngleLabel}`}
                className={`group relative flex items-center justify-center size-20 rounded-full border-4 border-ember-400 bg-black disabled:opacity-40 cursor-pointer touch-manipulation ${isStatic ? "" : "shadow-xl shadow-ember-500/30 active:scale-95 transition-all"}`}
              >
                <span className="size-15 rounded-full bg-ember-400 group-hover:bg-ember-300 group-active:scale-90 transition-all flex items-center justify-center text-black font-bold shadow-inner">
                  <svg aria-hidden="true" className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                    <circle cx="12" cy="13" r="3" />
                  </svg>
                </span>
              </button>

              <div className="w-12 shrink-0 text-[10px] font-mono text-white/75 text-left leading-tight">
                ประทับ
                <br />
                ลายน้ำ
              </div>
            </div>

            <p className="text-[11px] text-white/85 truncate max-w-full">
              {status.kind === "starting"
                ? "กำลังเปิดกล้อง…"
                : `${modelCode} · S/N ${serialPump} · ${inspectorName}`}
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
