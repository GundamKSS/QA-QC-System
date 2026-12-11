"use client";

import { useState } from "react";
import type { InspectionTemplateStatus } from "@/lib/inspections/template-sync";

type SyncNotice = {
  message: string;
  reopenedStepSeqs?: number[];
};

type Props = {
  updateStatus: InspectionTemplateStatus | null;
  syncNotice: SyncNotice | null;
  syncError: string | null;
  isSyncing: boolean;
  answeredCount: number;
  serialPump: string;
  onMergeUpdate: () => void;
  onConfirmReset: () => void;
  onDismissNotice: () => void;
  onJumpToSeq?: (seq: number) => void;
};

/**
 * Live template update notification banner & confirmation modal for Screen S06 (Inspection Runner).
 * - Case 1 (`same_template_updated`): Head QC added/updated defects in the same template ->
 *   one-tap update that merges and preserves all already-checked answers/photos.
 * - Case 2 (`different_template`): Model switched to a completely different template ->
 *   explicit confirmation dialog to reset and start fresh in the new template.
 */
export function TemplateUpdateBanner({
  updateStatus,
  syncNotice,
  syncError,
  isSyncing,
  answeredCount,
  serialPump,
  onMergeUpdate,
  onConfirmReset,
  onDismissNotice,
  onJumpToSeq,
}: Props) {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const showSameTemplate = updateStatus?.kind === "same_template_updated";
  const showDifferentTemplate = updateStatus?.kind === "different_template";
  const diff = updateStatus?.diff ?? null;

  if (!showSameTemplate && !showDifferentTemplate && !syncNotice) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {showSameTemplate && updateStatus && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-ember-500/60 bg-ember-500/10 p-3.5 sm:p-4 space-y-3 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-ember-500 px-2 py-0.5 text-[11px] font-bold text-carbon-950">
                  อัปเดตจาก Head QC
                </span>
                <span className="font-mono text-[11px] font-semibold text-ember-400">
                  v{updateStatus.current.versionNo} → v{updateStatus.latest.versionNo}
                </span>
                {updateStatus.latest.publishedByName && (
                  <span className="text-[11px] text-ti-300">
                    โดย {updateStatus.latest.publishedByName}
                  </span>
                )}
              </div>
              <p className="text-sm font-bold text-ti-50 leading-snug">
                มีการเพิ่ม/ปรับปรุงรายการ Defect ในเทมเพลต {updateStatus.latest.templateName}
              </p>
              {diff && (diff.addedDefectCount > 0 || diff.addedItemCount > 0 || diff.removedDefectCount > 0 || diff.removedItemCount > 0) && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {diff.addedDefectCount > 0 && (
                    <span className="rounded-lg border border-ember-500/40 bg-carbon-900/70 px-2 py-0.5 text-[11px] font-semibold text-ember-400">
                      +{diff.addedDefectCount} จุดตรวจใหม่
                    </span>
                  )}
                  {diff.addedItemCount > 0 && (
                    <span className="rounded-lg border border-ember-500/40 bg-carbon-900/70 px-2 py-0.5 text-[11px] font-semibold text-ember-400">
                      +{diff.addedItemCount} หัวข้อใหม่
                    </span>
                  )}
                  {diff.affectedStepSeqs.length > 0 && (
                    <span className="rounded-lg border border-carbon-700 bg-carbon-900/60 px-2 py-0.5 text-[11px] text-ti-200">
                      หัวข้อที่ {diff.affectedStepSeqs.join(", ")}
                    </span>
                  )}
                </div>
              )}
              <p className="text-xs text-ti-200 leading-relaxed">
                กดอัปเดตเพื่อดึงรายการ Defect ใหม่เข้ามาตรวจต่อได้ทันที — ผลที่ตรวจและรูปถ่ายไว้แล้วจะยังอยู่ครบ
              </p>
              {syncError && (
                <p role="alert" className="text-xs font-medium text-fail">
                  {syncError}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={isSyncing}
              onClick={onMergeUpdate}
              className="min-h-11 shrink-0 rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 px-4 py-2.5 text-xs sm:text-sm font-bold text-carbon-950 shadow-sm transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer"
            >
              {isSyncing ? "กำลังอัปเดต…" : "อัปเดตรายการตรวจ"}
            </button>
          </div>
        </div>
      )}

      {showDifferentTemplate && updateStatus && (
        <div
          role="alert"
          className="rounded-2xl border border-fail/60 bg-fail/10 p-3.5 sm:p-4 space-y-3 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center rounded-full bg-fail px-2 py-0.5 text-[11px] font-bold text-white">
                  เปลี่ยนเทมเพลตใหม่
                </span>
                <span className="font-mono text-[11px] text-ti-300">
                  {updateStatus.current.templateName} (v{updateStatus.current.versionNo}) →{" "}
                  {updateStatus.latest.templateName} (v{updateStatus.latest.versionNo})
                </span>
              </div>
              <p className="text-sm font-bold text-ti-50 leading-snug">
                รุ่นนี้ถูกเปลี่ยนไปใช้เทมเพลต &ldquo;{updateStatus.latest.templateName}&rdquo;
              </p>
              <p className="text-xs text-ti-200 leading-relaxed">
                เนื่องจากเปลี่ยนเป็นเทมเพลตคนละชุด กรุณากดยืนยันเพื่อเริ่มตรวจใหม่ในเทมเพลตใหม่ (ใช้ Serial เดิมต่อได้ทันที)
              </p>
              {syncError && (
                <p role="alert" className="text-xs font-medium text-fail">
                  {syncError}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => setConfirmResetOpen(true)}
              className="min-h-11 shrink-0 rounded-control bg-fail hover:opacity-90 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-sm transition-all active:scale-[0.99] disabled:opacity-60 cursor-pointer"
            >
              {isSyncing ? "กำลังเปลี่ยนเทมเพลต…" : "ยืนยันเริ่มใหม่ในเทมเพลตใหม่"}
            </button>
          </div>
        </div>
      )}

      {syncNotice && !showSameTemplate && !showDifferentTemplate && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-pass/50 bg-pass/10 px-3.5 py-3 text-xs text-pass shadow-sm flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-semibold">{syncNotice.message}</span>
            {onJumpToSeq && syncNotice.reopenedStepSeqs && syncNotice.reopenedStepSeqs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {syncNotice.reopenedStepSeqs.map((seq) => (
                  <button
                    key={seq}
                    type="button"
                    onClick={() => onJumpToSeq(seq)}
                    className="rounded-lg border border-pass/50 bg-carbon-900/70 px-2 py-1 text-[11px] font-semibold text-pass hover:bg-pass/20 cursor-pointer"
                  >
                    ไปหัวข้อที่ {seq} →
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onDismissNotice}
            className="shrink-0 px-1 text-pass/80 hover:text-pass cursor-pointer"
            aria-label="ปิดข้อความแจ้งเตือน"
          >
            ✕
          </button>
        </div>
      )}

      {confirmResetOpen && showDifferentTemplate && updateStatus && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="switch-template-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-carbon-600 bg-carbon-800 p-5 space-y-4 shadow-xl">
            <h2 id="switch-template-title" className="text-base font-bold text-ti-50">
              ยืนยันเริ่มตรวจใหม่ในเทมเพลตใหม่?
            </h2>
            <div className="space-y-2 text-xs text-ti-200 leading-relaxed">
              <p>
                เครื่อง <span className="font-mono font-semibold text-ember-400">{serialPump}</span>{" "}
                จะเปลี่ยนจากเทมเพลต{" "}
                <span className="font-semibold text-ti-100">
                  {updateStatus.current.templateName} (v{updateStatus.current.versionNo})
                </span>{" "}
                เป็น{" "}
                <span className="font-semibold text-ember-400">
                  {updateStatus.latest.templateName} (v{updateStatus.latest.versionNo})
                </span>
              </p>
              <p className="rounded-xl border border-fail/40 bg-fail/10 px-3 py-2 text-ti-100">
                {answeredCount > 0
                  ? `ผลตรวจที่บันทึกค้างไว้ในเทมเพลตเดิม (${answeredCount} หัวข้อ) จะถูกล้างออก เพื่อเริ่มตรวจใหม่ในเทมเพลตใหม่ (ยังคงจอง Serial เดิม ไม่ต้องสแกนใหม่)`
                  : "ระบบจะโหลดหัวข้อตรวจของเทมเพลตใหม่ให้ทันที (ยังคงจอง Serial เดิม ไม่ต้องสแกนใหม่)"}
              </p>
            </div>
            {syncError && (
              <p role="alert" className="text-xs font-medium text-fail">
                {syncError}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => setConfirmResetOpen(false)}
                className="h-10 rounded-xl border border-ti-600 px-3.5 text-xs text-ti-200 hover:border-ti-400 disabled:opacity-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => {
                  setConfirmResetOpen(false);
                  onConfirmReset();
                }}
                className="h-10 rounded-xl bg-ember-500 hover:bg-ember-400 px-4 text-xs font-semibold text-white shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {isSyncing ? "กำลังเริ่มใหม่…" : "ยืนยัน เริ่มตรวจใหม่"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
