"use client";

import { useState } from "react";
import "@/components/reports/report-workflow.css";
import type { ProgramRole, Role } from "@/lib/auth/types";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import type { ReportUnitItem, ReportWorkflowState } from "@/lib/reports/types";
import {
  canPerformReportAction,
  DEFAULT_RETURN_BUSINESS_DAYS,
  isPlanStatusAllowedForAction,
  MIN_WORKFLOW_REASON_LENGTH,
  type ReportWorkflowAction,
} from "@/lib/reports/workflow-rules";

type Props = {
  planId: number;
  planNo: string;
  planStatus: string;
  qcDone: number;
  qcRequired: number;
  qaDone: number;
  qaRequired: number;
  units: ReportUnitItem[];
  workflow?: ReportWorkflowState;
  roles: readonly Role[];
  programRole?: ProgramRole;
  /** Controlled pre-selected unit when user clicks "ตีกลับแก้" from a table row. */
  returnTargetUnitId?: string | null;
  onClearReturnTarget?: () => void;
  onCompleted: () => void;
};

type ActivePanel = "qc_review" | "submit_report_review" | "approve" | "reopen" | "return_unit" | null;

function formatThaiDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("th-TH", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function stepState(planStatus: string): number {
  switch (planStatus) {
    case "COMPLETED":
      return 4;
    case "REPORT_REVIEW":
      return 3;
    case "QA_PENDING":
    case "QA_IN_PROGRESS":
      return 2;
    case "QC_REVIEW":
      return 1;
    default:
      return 0;
  }
}

export function ReportWorkflowPanel({
  planId,
  planNo,
  planStatus,
  qcDone,
  qcRequired,
  qaDone,
  qaRequired,
  units,
  workflow,
  roles,
  programRole,
  returnTargetUnitId,
  onClearReturnTarget,
  onCompleted,
}: Props) {
  const { notify } = useDynamicIslandActions();
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [remarks, setRemarks] = useState("");
  const [reason, setReason] = useState("");
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [dueBusinessDays, setDueBusinessDays] = useState(DEFAULT_RETURN_BUSINESS_DAYS);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Sync external row click ("ตีกลับแก้" on a specific Serial in the unit table)
  const [lastExternalTarget, setLastExternalTarget] = useState<string | null>(null);
  if (returnTargetUnitId && returnTargetUnitId !== lastExternalTarget) {
    setLastExternalTarget(returnTargetUnitId);
    setSelectedUnitId(returnTargetUnitId);
    setActivePanel("return_unit");
    setErrorMsg(null);
  }

  const isLocked = workflow?.isLocked ?? planStatus === "COMPLETED";
  const pendingReturns = units.filter((u) => Boolean(u.correctionStatus));
  const pendingReturnCount = workflow?.pendingReturnCount ?? pendingReturns.length;
  const pendingReworkCount = workflow?.pendingReworkCount ?? 0;
  const adminActiveUnits = units.filter(
    (u) => u.adminStatus?.phase === "EDITING" || u.adminStatus?.phase === "REWORK_PENDING",
  );
  const pendingAdminEditCount =
    workflow?.pendingAdminEditCount ??
    units.filter((u) => u.adminStatus?.phase === "EDITING").length;
  const completedUnits = units.filter((u) => (u.status ?? "COMPLETED") === "COMPLETED");

  const canQcReview =
    canPerformReportAction(roles, "qc_review", programRole) &&
    isPlanStatusAllowedForAction(planStatus, "qc_review");
  const canSubmitReview =
    canPerformReportAction(roles, "submit_report_review", programRole) &&
    isPlanStatusAllowedForAction(planStatus, "submit_report_review");
  const canApprove =
    canPerformReportAction(roles, "approve", programRole) &&
    isPlanStatusAllowedForAction(planStatus, "approve");
  const canReopen =
    canPerformReportAction(roles, "reopen", programRole) &&
    isPlanStatusAllowedForAction(planStatus, "reopen");
  const canReturnUnit =
    canPerformReportAction(roles, "return_unit", programRole) &&
    isPlanStatusAllowedForAction(planStatus, "return_unit") &&
    completedUnits.length > 0;

  const hasAnyAction = canQcReview || canSubmitReview || canApprove || canReopen || canReturnUnit;
  const stage = stepState(planStatus);

  const qcBlockedReason =
    pendingAdminEditCount > 0
      ? `มีเครื่องกำลังแก้ไขโดย Admin ค้าง ${pendingAdminEditCount} เครื่อง`
      : qcDone < qcRequired
        ? `ยังตรวจ QC ไม่ครบ (${qcDone}/${qcRequired} เครื่อง)`
        : pendingReworkCount > 0
          ? `ยังมี Rework ค้าง ${pendingReworkCount} เครื่อง`
          : pendingReturnCount > 0
            ? `ยังมีเครื่องตีกลับแก้ไขค้าง ${pendingReturnCount} เครื่อง`
            : null;

  const qaBlockedReason =
    pendingAdminEditCount > 0
      ? `มีเครื่องกำลังแก้ไขโดย Admin ค้าง ${pendingAdminEditCount} เครื่อง`
      : qaRequired > 0 && qaDone < qaRequired
        ? `ยังสุ่มตรวจ QA ไม่ครบ (${qaDone}/${qaRequired} เครื่อง)`
        : pendingReworkCount > 0
          ? `ยังมี Rework ค้าง ${pendingReworkCount} เครื่อง`
          : pendingReturnCount > 0
            ? `ยังมีเครื่องตีกลับแก้ไขค้าง ${pendingReturnCount} เครื่อง`
            : null;

  function openPanel(panel: ActivePanel) {
    setErrorMsg(null);
    setRemarks("");
    setReason("");
    if (panel === "return_unit" && !selectedUnitId && completedUnits.length > 0) {
      setSelectedUnitId(completedUnits[0].id);
    }
    setActivePanel((prev) => (prev === panel ? null : panel));
  }

  function closePanel() {
    setActivePanel(null);
    setErrorMsg(null);
    onClearReturnTarget?.();
    setLastExternalTarget(null);
  }

  async function submitAction(action: ReportWorkflowAction) {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      let body: Record<string, unknown>;
      if (action === "reopen") {
        body = { action, reason: reason.trim() };
      } else if (action === "return_unit") {
        body = {
          action,
          unitInspectionId: selectedUnitId,
          reason: reason.trim(),
          dueBusinessDays,
        };
      } else {
        body = { action, remarks: remarks.trim() || null };
      }

      const res = await fetch(`/api/plans/${planId}/report/workflow`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: string;
        message?: string;
        serialPump?: string;
      } | null;

      if (!res.ok || json?.status !== "done") {
        setErrorMsg(json?.message ?? "ไม่สามารถอัปเดตสถานะรายงานได้");
        return;
      }

      const successText: Record<ReportWorkflowAction, string> = {
        qc_review: `ตรวจทานรายงาน QC แผน ${planNo} และส่งต่อ QA แล้ว`,
        submit_report_review: `ส่งรายงานแผน ${planNo} เข้าขั้นตอนรออนุมัติแล้ว`,
        approve: `อนุมัติและล็อกรายงานแผน ${planNo} เรียบร้อยแล้ว`,
        reopen: `เปิดรายงานแผน ${planNo} ใหม่เรียบร้อย (สถานะ: รออนุมัติ Report)`,
        return_unit: `ตีกลับเครื่อง ${json?.serialPump ?? ""} ให้ผู้ตรวจแก้ไขแล้ว (กำหนด ${dueBusinessDays} วันทำการ)`,
      };

      notify({
        tone: action === "return_unit" || action === "reopen" ? "warning" : "success",
        durationMs: 5000,
        message: successText[action],
      });

      closePanel();
      onCompleted();
    } catch {
      setErrorMsg("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
    }
  }

  const steps = [
    { key: "qc", label: "ตรวจ QC" },
    { key: "qc_review", label: "QC Head ตรวจทาน" },
    { key: "qa", label: "QA สุ่มตรวจ" },
    { key: "report_review", label: "รออนุมัติ Report" },
    { key: "approved", label: "อนุมัติ & ล็อก" },
  ];

  const reasonTooShort = reason.trim().length < MIN_WORKFLOW_REASON_LENGTH;

  return (
    <section
      aria-label="ขั้นตอนตรวจทาน อนุมัติ และตีกลับรายงาน"
      className="print:hidden app-panel space-y-4 rounded-panel border border-carbon-700 bg-carbon-800/90 p-4 sm:p-5"
    >
      {/* Top Bar: Lock State + Stepper */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-ti-100">
              การตรวจทาน อนุมัติ และควบคุมเวอร์ชันรายงาน (FR-RPT-05 / FR-RPT-06)
            </h2>
            {isLocked ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-pass/40 bg-pass/15 px-2.5 py-0.5 text-[11px] font-semibold text-pass">
                🔒 อนุมัติและล็อกแล้ว
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                {planStatusLabel(planStatus as PlanStatus)}
              </span>
            )}
          </div>
          <p className="text-xs text-ti-400">
            {isLocked
              ? "รายงานฉบับนี้ผ่านการอนุมัติและถูกล็อกแล้ว ห้ามแก้ไขข้อมูลจนกว่า QA Head จะกดเปิดรายงานใหม่พร้อมระบุเหตุผล"
              : "รายงานจะไม่ส่งออกอัตโนมัติ — ต้องผ่านการตรวจทานจาก QC Head และอนุมัติจาก QA Head ตามลำดับ"}
          </p>
        </div>

        {(workflow?.history?.length ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-control border border-carbon-600 px-2.5 text-xs text-ti-300 hover:border-carbon-500 hover:text-ti-100"
          >
            <span>ประวัติสถานะ ({workflow?.history.length})</span>
            <span aria-hidden="true">{historyOpen ? "▲" : "▼"}</span>
          </button>
        )}
      </div>

      {/* 5-Stage Approval Stepper */}
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {steps.map((s, idx) => {
          const done = stage > idx || (stage === 4 && idx === 4);
          const current = stage === idx && stage < 4;
          return (
            <li
              key={s.key}
              aria-current={current ? "step" : undefined}
              className={`report-workflow-step flex items-center gap-2 rounded-control border px-2.5 py-2 text-xs ${
                done
                  ? "border-pass/40 bg-pass/10 text-pass"
                  : current
                    ? "border-ember-500/60 bg-ember-500/15 font-semibold text-ember-300"
                    : "border-carbon-700/70 bg-carbon-900/40 text-ti-500"
              }`}
            >
              <span
                className={`${current ? "report-workflow-current-marker" : ""} flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                  done
                    ? "bg-pass text-black"
                    : current
                      ? "bg-ember-500 text-black"
                      : "bg-carbon-700 text-ti-400"
                }`}
              >
                {done ? "✓" : idx + 1}
              </span>
              <span className="min-w-0">
                <span className="block truncate">{s.label}</span>
                {current && (
                  <span className="mt-0.5 block text-[10px] font-normal opacity-75">
                    ขั้นตอนปัจจุบัน
                  </span>
                )}
              </span>
              {current && <span aria-hidden="true" className="report-workflow-track" />}
            </li>
          );
        })}
      </ol>

      {/* Active Admin Editing / Admin-Ordered Rework Alert Strip */}
      {adminActiveUnits.length > 0 && (
        <div className="space-y-2 rounded-control border border-ember-500/50 bg-ember-500/10 p-3">
          <p className="text-xs font-semibold text-ember-300">
            รายการที่กำลังดำเนินการตามคำสั่ง Admin ({adminActiveUnits.length} เครื่อง) — ระบบระงับการอนุมัติรายงานชั่วคราวจนกว่าจะดำเนินการครบ
          </p>
          <div className="space-y-1.5">
            {adminActiveUnits.map((u) => {
              const as = u.adminStatus!;
              return (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-carbon-700/70 bg-carbon-900/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-ti-100">{u.serialPump}</span>
                    <span className="ml-2 text-ti-400">
                      ({u.role} · โดย Admin: {as.actorName}
                      {as.assignedInspectorName ? ` · มอบหมาย: ${as.assignedInspectorName}` : ""})
                    </span>
                    {as.reason && (
                      <p className="mt-0.5 text-[11px] text-ti-300 break-words">เหตุผล: {as.reason}</p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      as.phase === "EDITING"
                        ? "border-ember-500/60 bg-ember-500/20 text-ember-300 animate-pulse"
                        : "border-fail/60 bg-fail/20 text-fail"
                    }`}
                  >
                    {as.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Returned-for-Correction Units Alert Strip */}
      {pendingReturns.length > 0 && (
        <div className="space-y-2 rounded-control border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-xs font-semibold text-amber-300">
            กำลังรอผู้ตรวจแก้ไขเครื่องที่ถูกตีกลับ ({pendingReturns.length} เครื่อง) — ห้ามอนุมัติรายงานจนกว่าผู้ตรวจจะส่งครบ
          </p>
          <div className="space-y-1.5">
            {pendingReturns.map((u) => {
              const cs = u.correctionStatus!;
              return (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-carbon-700/70 bg-carbon-900/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-ti-100">{u.serialPump}</span>
                    <span className="ml-2 text-ti-400">
                      ({u.role} · ผู้ตรวจ: {u.inspectorName} · แก้ไขครั้งที่ {cs.revisionNo})
                    </span>
                    <p className="mt-0.5 text-[11px] text-ti-300">เหตุผล: {cs.reason}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5 text-[11px]">
                    {cs.isOverdue ? (
                      <span className="rounded-full border border-fail/50 bg-fail/15 px-2 py-0.5 font-mono font-semibold text-fail">
                        เลยกำหนดแล้ว {cs.overdueHours} ชม.
                      </span>
                    ) : (
                      <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-amber-300">
                        เหลือ {Math.max(1, cs.remainingHours)} ชม.
                      </span>
                    )}
                    <span className="text-[10px] text-ti-500">กำหนดส่ง: {formatThaiDateTime(cs.dueAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Action Buttons Bar */}
      {hasAnyAction && (
        <div className="flex flex-wrap items-center gap-2 border-t border-carbon-700/70 pt-3">
          {canQcReview && (
            <button
              type="button"
              disabled={Boolean(qcBlockedReason)}
              title={qcBlockedReason ?? "ตรวจทานรายงาน QC และส่งต่อฝ่าย QA"}
              onClick={() => openPanel("qc_review")}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control bg-ember-500 px-3.5 text-xs font-semibold text-black transition hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>✓ ตรวจทาน QC &amp; ส่งต่อ QA</span>
            </button>
          )}

          {canSubmitReview && (
            <button
              type="button"
              disabled={Boolean(qaBlockedReason)}
              title={qaBlockedReason ?? "ส่งรายงานเข้าขั้นตอนรออนุมัติ"}
              onClick={() => openPanel("submit_report_review")}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control border border-cyan-500/60 bg-cyan-500/15 px-3.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500 hover:text-black disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>ส่งเข้าขั้นตอนรออนุมัติ Report</span>
            </button>
          )}

          {canApprove && (
            <button
              type="button"
              disabled={Boolean(qaBlockedReason)}
              title={qaBlockedReason ?? "อนุมัติและล็อกรายงาน"}
              onClick={() => openPanel("approve")}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control bg-pass px-4 text-xs font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>✓ อนุมัติและล็อกรายงาน</span>
            </button>
          )}

          {canReturnUnit && (
            <button
              type="button"
              onClick={() => openPanel("return_unit")}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control border border-amber-500/60 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500 hover:text-black"
            >
              <span>↩ ตีกลับเฉพาะเครื่องให้ผู้ตรวจแก้</span>
            </button>
          )}

          {canReopen && (
            <button
              type="button"
              onClick={() => openPanel("reopen")}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control border border-fail/50 bg-fail/10 px-3.5 text-xs font-semibold text-fail transition hover:bg-fail hover:text-white"
            >
              <span>🔓 เปิดรายงานใหม่เพื่อแก้ไข</span>
            </button>
          )}

          {((canQcReview && qcBlockedReason) || ((canApprove || canSubmitReview) && qaBlockedReason)) && (
            <span className="text-[11px] text-amber-400">
              {canQcReview ? qcBlockedReason : qaBlockedReason}
            </span>
          )}
        </div>
      )}

      {/* Interactive Action Confirmation Drawer */}
      {activePanel && (
        <div className="space-y-3 rounded-control border border-carbon-600 bg-carbon-900/90 p-4">
          {activePanel === "return_unit" ? (
            <>
              <div>
                <h3 className="text-sm font-semibold text-amber-300">
                  ตีกลับเฉพาะเครื่อง (Serial) ให้ผู้ตรวจแก้ไข (โหมด ข · FR-RPT-05)
                </h3>
                <p className="mt-0.5 text-xs text-ti-400">
                  ผู้ตรวจจะได้รับแจ้งเตือนและเปิด Checklist เดิมพร้อมคำตอบเดิม (รูปเก่าไม่ถูกลบ) เมื่อส่งกลับแล้วรายงานจะกลับเข้ารอตรวจทานอัตโนมัติ
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1 sm:col-span-2">
                  <span className="block text-xs font-medium text-ti-300">เลือกเครื่อง (Serial) ที่ต้องการตีกลับ *</span>
                  <select
                    value={selectedUnitId}
                    onChange={(e) => setSelectedUnitId(e.target.value)}
                    className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs text-ti-100 focus:border-ember-500 focus:outline-none"
                  >
                    {completedUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.serialPump} · {u.role} · {u.result} · ผู้ตรวจ: {u.inspectorName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-xs font-medium text-ti-300">กำหนดแก้ไข (วันทำการ) *</span>
                  <select
                    value={dueBusinessDays}
                    onChange={(e) => setDueBusinessDays(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs text-ti-100 focus:border-ember-500 focus:outline-none"
                  >
                    <option value={1}>1 วันทำการ (ค่าตั้งต้น)</option>
                    <option value={2}>2 วันทำการ</option>
                    <option value={3}>3 วันทำการ</option>
                    <option value={5}>5 วันทำการ</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="block text-xs font-medium text-ti-300">
                  เหตุผล / รายการที่ให้ผู้ตรวจแก้ไข * (อย่างน้อย {MIN_WORKFLOW_REASON_LENGTH} ตัวอักษร)
                </span>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="เช่น ข้อ 4 เลือกชื่ออาการผิด กรุณาเปลี่ยนเป็นรอยถลอกฝาข้าง และแนบรายละเอียดเพิ่ม"
                  className="w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 py-2 text-xs text-ti-100 placeholder-ti-500 focus:border-ember-500 focus:outline-none"
                />
              </label>
            </>
          ) : activePanel === "reopen" ? (
            <>
              <div>
                <h3 className="text-sm font-semibold text-fail">
                  ยืนยันเปิดรายงานที่อนุมัติแล้วใหม่ (Reopen Locked Report · BR-13)
                </h3>
                <p className="mt-0.5 text-xs text-ti-400">
                  การเปิดรายงานใหม่จะปลดล็อกแผนกลับสู่สถานะ &quot;รออนุมัติ Report&quot; ล้างลายเซ็นอนุมัติเดิม และบันทึก Audit Log พร้อมเหตุผลทุกครั้ง
                </p>
              </div>

              <label className="block space-y-1">
                <span className="block text-xs font-medium text-ti-300">
                  เหตุผลในการเปิดรายงานใหม่ * (อย่างน้อย {MIN_WORKFLOW_REASON_LENGTH} ตัวอักษร)
                </span>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="เช่น พบค่าแรง Rework ผิดพลาด / ต้องแก้ไขอาการที่บันทึกผิดใน Serial SN..."
                  className="w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 py-2 text-xs text-ti-100 placeholder-ti-500 focus:border-fail focus:outline-none"
                />
              </label>
            </>
          ) : (
            <>
              <div>
                <h3 className="text-sm font-semibold text-ti-100">
                  {activePanel === "qc_review"
                    ? "ยืนยันตรวจทานรายงาน QC และส่งต่อฝ่าย QA"
                    : activePanel === "submit_report_review"
                      ? "ส่งรายงานเข้าขั้นตอนรออนุมัติ (REPORT_REVIEW)"
                      : "ยืนยันอนุมัติและล็อกรายงานฉบับนี้ (COMPLETED)"}
                </h3>
                <p className="mt-0.5 text-xs text-ti-400">
                  {activePanel === "approve"
                    ? "เมื่ออนุมัติแล้ว รายงานจะถูกล็อกไม่สามารถแก้ไขสรุปผลหรือตีกลับเครื่องได้ (หากจำเป็นต้องแก้ในภายหลัง เฉพาะ QA Head เท่านั้นที่เปิดใหม่ได้พร้อมเหตุผล)"
                    : "ระบบจะบันทึกชื่อผู้ดำเนินการ วันเวลา และเหตุผลลงประวัติสถานะและ Audit Log"}
                </p>
              </div>

              <label className="block space-y-1">
                <span className="block text-xs font-medium text-ti-300">หมายเหตุเพิ่มเติม (ไม่บังคับ)</span>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="ระบุหมายเหตุการตรวจทาน / อนุมัติ (ถ้ามี)"
                  className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs text-ti-100 placeholder-ti-500 focus:border-ember-500 focus:outline-none"
                />
              </label>
            </>
          )}

          {errorMsg && (
            <p role="alert" className="rounded-control border border-fail/50 bg-fail/10 px-3 py-2 text-xs text-fail">
              {errorMsg}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={closePanel}
              className="h-9 rounded-control border border-carbon-600 px-3 text-xs text-ti-300 hover:border-carbon-500 hover:text-ti-100 disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                ((activePanel === "reopen" || activePanel === "return_unit") && reasonTooShort) ||
                (activePanel === "return_unit" && !selectedUnitId)
              }
              onClick={() => void submitAction(activePanel)}
              className={`h-9 cursor-pointer rounded-control px-4 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                activePanel === "reopen"
                  ? "bg-fail text-white hover:opacity-90"
                  : activePanel === "return_unit"
                    ? "bg-amber-500 text-black hover:bg-amber-400"
                    : activePanel === "approve"
                      ? "bg-pass text-black hover:opacity-90"
                      : "bg-ember-500 text-black hover:bg-ember-400"
              }`}
            >
              {submitting ? "กำลังบันทึก…" : "ยืนยันดำเนินการ"}
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Workflow History Log */}
      {historyOpen && workflow && workflow.history.length > 0 && (
        <div className="space-y-1.5 border-t border-carbon-700/70 pt-3">
          <p className="text-xs font-semibold text-ti-300">ประวัติการเปลี่ยนสถานะและการตรวจทาน</p>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {workflow.history.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded border border-carbon-700/60 bg-carbon-900/50 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-ti-100">
                    {ev.fromStatus ? `${planStatusLabel(ev.fromStatus as PlanStatus)} → ` : ""}
                    {planStatusLabel(ev.toStatus as PlanStatus)}
                  </span>
                  <span className="ml-2 text-ti-400">
                    โดย {ev.actorName}
                    {ev.employeeCode ? ` (${ev.employeeCode})` : ""}
                  </span>
                  {ev.reason && <p className="mt-0.5 text-[11px] text-ti-300">{ev.reason}</p>}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-ti-500">{formatThaiDateTime(ev.at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
