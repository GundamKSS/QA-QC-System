"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { InspectionRunnerView } from "@/components/inspections/InspectionRunnerView";
import { useOpenLocalScreen } from "@/components/inspections/OfflineRunnerHost";
import { claimUnitApi, fetchInspectionTemplate } from "@/lib/inspections/client";
import { enqueueOfflineClaim, newInspectionId, useNetworkSync } from "@/lib/inspections/offline-sync";
import { validateSerial } from "@/lib/inspections/rules";
import type { InspectionQuota, InspectionTemplateData, StoredInspection } from "@/lib/inspections/store";
import type { InspectionRole, SerialEntryMode } from "@/lib/inspections/types";
import { LiveQuotaBadge } from "./LiveQuotaBadge";
import { SerialInputGroup } from "./SerialInputGroup";

export type WorkOrderInfo = {
  id: string;
  woNo: string;
  planId: number;
  modelCode: string;
  description?: string | null;
  calledQty?: number;
  qtyNeed: number;
  qtyDone: number;
  vendorName?: string | null;
  role?: InspectionRole;
};

type Props = {
  isOpen: boolean;
  workOrder: WorkOrderInfo;
  existingSerials?: string[];
  initialSerial?: string;
  initialEntryMode?: SerialEntryMode;
  onClose: () => void;
  onStarted?: (inspection: StoredInspection) => void;
};

/**
 * Screen S05: Start / Scan Serial Modal & Claim Flow.
 * Allows inspectors to scan/enter unit serial numbers, check live work-order quotas,
 * and lock the unit for inspection before proceeding to the Checklist Runner (S06).
 * Recording mode (LIVE vs PAPER_BACKFILL) is automatically selected from network ping.
 */
export function StartInspectionModal({
  isOpen,
  workOrder,
  existingSerials = [],
  initialSerial,
  initialEntryMode,
  onClose,
  onStarted,
}: Props) {
  const router = useRouter();
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { isOnline, entryMode } = useNetworkSync();

  const [serialPump, setSerialPump] = useState(initialSerial ?? "");
  const [serialMotor, setSerialMotor] = useState("");
  const [serialEntryMode, setSerialEntryMode] = useState<SerialEntryMode>(initialEntryMode ?? "MANUAL");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ serial: string; name?: string; message: string; quota: InspectionQuota } | null>(null);
  const [quota, setQuota] = useState<InspectionQuota | null>(null);

  const [prevProps, setPrevProps] = useState({ isOpen, initialSerial, initialEntryMode });
  if (isOpen !== prevProps.isOpen || initialSerial !== prevProps.initialSerial || initialEntryMode !== prevProps.initialEntryMode) {
    setPrevProps({ isOpen, initialSerial, initialEntryMode });
    if (isOpen && initialSerial !== undefined) {
      setSerialPump(initialSerial);
      if (initialEntryMode) setSerialEntryMode(initialEntryMode);
    }
  }

  // Sync open state with native dialog
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) dialog.showModal();
    } else {
      if (dialog.open) dialog.close();
    }
  }, [isOpen]);

  const openLocalScreen = useOpenLocalScreen();
  const template = useRef<InspectionTemplateData | null>(null);
  useEffect(() => {
    template.current = null;
    if (!isOpen) return;
    let active = true;
    void fetchInspectionTemplate(workOrder.planId, workOrder.role).then((value) => {
      if (active) template.current = value;
    }).catch(() => { /* The runner offers a retry if the template was unavailable. */ });
    return () => { active = false; };
  }, [isOpen, workOrder.planId, workOrder.role]);

  const validation = validateSerial(serialPump, { existingSerials });
  const isQuotaFull = quota !== null && quota.remaining <= 0;
  const sameSerial = conflict?.name && validation.ok && validation.serial === conflict.serial &&
    (quota === conflict.quota || quota?.activeClaims.some((claim) => claim.serialPump === conflict.serial));
  const canSubmit = validation.ok && !isQuotaFull && !sameSerial && !submitting;
  const conflictMessage = conflict && (isQuotaFull || sameSerial)
    ? isQuotaFull && quota?.activeClaims.length
      ? `ไม่มีเครื่องว่างขณะนี้ · ${[...new Set(quota.activeClaims.map((claim) => claim.inspectorName))].join(", ")} กำลังตรวจอยู่`
      : conflict.message
    : null;

  function startOffline(cleanSerial: string, inspectionId: string) {
    const currentDone = quota?.qtyDone ?? workOrder.qtyDone;
    const currentInProgress = quota?.inProgress ?? 0;
    let offlineInspection: StoredInspection;
    try {
      offlineInspection = enqueueOfflineClaim({
        role: workOrder.role ?? "QC",
        inspectionId,
        planId: workOrder.planId,
        workOrderId: workOrder.id,
        woNo: workOrder.woNo,
        modelCode: workOrder.modelCode,
        serialPump: cleanSerial,
        serialMotor: serialMotor.trim() || null,
        serialEntryMode,
        inspectionNo: currentDone + currentInProgress + 1,
      });
    } catch {
      setErrorMessage("บันทึกรายการรอตรวจลงเครื่องไม่ได้ กรุณาตรวจพื้นที่ว่างหรือเชื่อมต่อแล้วลองอีกครั้ง");
      return;
    }
    const path = `/inspections/${offlineInspection.id}`;
    if (openLocalScreen) {
      openLocalScreen({ path, content: (
        <InspectionRunnerView key={offlineInspection.id} id={offlineInspection.id}
          initialInspection={offlineInspection} initialTemplate={template.current}
          onPauseOffline={() => window.history.back()} />
      ) });
    } else {
      router.push(path);
    }
    onClose();
  }

  async function handleClaimAndStart() {
    if (!validation.ok) {
      setErrorMessage(validation.message);
      return;
    }
    if (sameSerial) return;
    if (isQuotaFull) {
      setErrorMessage("ยอดตรวจครบตามใบงานแล้ว ไม่สามารถจองเพิ่มได้");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    const inspectionId = newInspectionId();
    if (!isOnline) {
      startOffline(validation.serial, inspectionId);
      setSubmitting(false);
      return;
    }

    try {
      const res = await claimUnitApi({
        inspectionId,
        planId: workOrder.planId,
        workOrderId: workOrder.id,
        role: workOrder.role ?? "QC",
        serialPump: validation.serial,
        serialMotor: serialMotor.trim() || null,
        serialEntryMode,
        entryMode,
      });

      if (res.status === "claimed") {
        onStarted?.(res.inspection);
        router.push(`/inspections/${res.inspection.id}`);
        onClose();
      } else if (res.httpStatus === 409 && res.quota) {
        setQuota(res.quota);
        setConflict({ serial: validation.serial, name: res.inspectorName, message: res.message, quota: res.quota });
        setErrorMessage(res.quota.remaining > 0 && !res.inspectorName ? res.message : null);
      } else if (res.inspectorName) {
        setErrorMessage(`เครื่องนี้กำลังถูกตรวจโดย ${res.inspectorName} — กรุณาเลือกเครื่องอื่น`);
      } else if (res.httpStatus === 503) {
        // Fallback to offline queue if database is temporarily unreachable
        startOffline(validation.serial, inspectionId);
      } else {
        setErrorMessage(res.message || "ไม่สามารถจองเครื่องนี้ได้");
      }
    } catch {
      // Network drop during claim -> queue offline and continue seamlessly
      startOffline(validation.serial, inspectionId);
    } finally {
      setSubmitting(false);
    }
  }

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(38rem,calc(100vw-2rem))] app-panel rounded-panel border border-carbon-600 bg-carbon-800 p-0 text-ti-50 backdrop:bg-black/75"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-carbon-700 p-4 sm:p-5">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-lg text-ti-50">
            {workOrder.qtyDone > 0
              ? `ตรวจเครื่องถัดไป (เครื่องที่ ${workOrder.qtyDone + 1})`
              : `เริ่มตรวจเครื่องแรก (1/${workOrder.qtyNeed})`}{" "}
            <span className="font-mono text-sm text-ti-300">({workOrder.woNo})</span>
          </h2>
          <p className="text-xs text-ti-400">
            {workOrder.modelCode}
            {workOrder.description ? ` · ${workOrder.description}` : ""}
            {workOrder.vendorName ? ` · ${workOrder.vendorName}` : ""}
          </p>
          {workOrder.qtyDone > 0 && (
            <div className="mt-2 rounded-control border border-carbon-600 bg-carbon-900/60 p-2 text-xs text-ti-300">
              <span className="text-emerald-400 font-semibold">✓ ตรวจเสร็จแล้ว {workOrder.qtyDone} เครื่อง</span>
              <span className="text-ti-400 block text-[11px] mt-0.5">
                กรุณาสแกนหรือกรอก Serial Number ของเครื่องใหม่ที่ต้องการตรวจ
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิด"
          className="flex size-9 shrink-0 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-50"
        >
          ✕
        </button>
      </div>

      {/* Body */}
      <div className="max-h-[75vh] overflow-y-auto p-4 sm:p-5 space-y-4">
        {/* Live Pool Quota Indicator */}
        <LiveQuotaBadge
          liveQuota={quota}
          conflictQuota={conflict?.quota}
          workOrderId={workOrder.id}
          initialNeed={workOrder.qtyNeed}
          initialLimit={workOrder.role === "QC" ? workOrder.calledQty : undefined}
          initialDone={workOrder.qtyDone}
          onQuotaChange={setQuota}
        />

        {/* Conflict / Error Banner */}
        {(errorMessage || conflictMessage) && (
          <div
            role="alert"
            className="rounded-control border border-fail/60 bg-fail/10 p-3 text-xs text-fail"
          >
            <p className="font-medium">{errorMessage || conflictMessage}</p>
          </div>
        )}

        {/* Serial Inputs & Scanner */}
        <SerialInputGroup
          serialPump={serialPump}
          serialMotor={serialMotor}
          serialEntryMode={serialEntryMode}
          existingSerials={existingSerials}
          onSerialPumpChange={(val, mode) => {
            setSerialPump(val);
            if (mode) setSerialEntryMode(mode);
            setErrorMessage(null);
          }}
          onSerialMotorChange={setSerialMotor}
        />
      </div>

      {/* Footer / Actions */}
      <div className="flex items-center justify-end gap-2 border-t border-carbon-700 bg-carbon-800 p-4 sm:p-5">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="h-11 rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400"
        >
          ยกเลิก
        </button>
        <button
          type="button"
          onClick={handleClaimAndStart}
          disabled={!canSubmit}
          className="h-11 rounded-control app-primary-action bg-ember-500 hover:bg-ember-400 px-5 text-sm font-semibold text-carbon-900 disabled:opacity-50"
        >
          {submitting ? "กำลังจอง…" : workOrder.qtyDone > 0 ? "เริ่มตรวจเครื่องนี้" : "เริ่มตรวจ"}
        </button>
      </div>
    </dialog>
  );
}
