"use client";

import Link from "next/link";
import type { IslandStatusBadge } from "@/components/shell/DynamicIslandProvider";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";

export type ReportJumpSectionId =
  | "report-workflow-panel"
  | "exec-summary"
  | "defect-table"
  | "unit-drilldown"
  | "photo-gallery"
  | "approval-signoff";

const WORKFLOW_STEPS = [
  { key: "qc", label: "ตรวจ QC" },
  { key: "qc_review", label: "ตรวจทาน QC" },
  { key: "qa", label: "สุ่ม QA" },
  { key: "report_review", label: "รออนุมัติ" },
  { key: "approved", label: "ล็อกแล้ว" },
] as const;

export function reportWorkflowStage(planStatus: string): number {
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

export function getReportWorkflowIslandBadge(
  planStatus: string,
  pendingReturnCount = 0,
  pendingReworkCount = 0,
  pendingAdminEditCount = 0,
  pendingAdminReworkCount = 0,
): IslandStatusBadge {
  if (pendingAdminEditCount > 0) {
    return {
      label: `กำลังแก้ไขโดย Admin (${pendingAdminEditCount})`,
      tone: "warning",
      pulse: true,
      title: `${planStatusLabel(planStatus as PlanStatus)} · มีเครื่องกำลังแก้ไขโดย Admin ${pendingAdminEditCount} เครื่อง`,
    };
  }
  if (pendingAdminReworkCount > 0) {
    return {
      label: `Rework คำสั่ง Admin (${pendingAdminReworkCount})`,
      tone: "danger",
      pulse: true,
      title: `${planStatusLabel(planStatus as PlanStatus)} · รอตรวจซ้ำ Rework ตามคำสั่ง Admin ${pendingAdminReworkCount} เครื่อง`,
    };
  }
  if (pendingReturnCount > 0) {
    return {
      label: `ตีกลับแก้ ${pendingReturnCount}`,
      tone: "danger",
      pulse: true,
      title: `${planStatusLabel(planStatus as PlanStatus)} · มีเครื่องตีกลับแก้ไขค้าง ${pendingReturnCount} เครื่อง`,
    };
  }
  if (planStatus === "COMPLETED") {
    return {
      label: "อนุมัติ & ล็อกแล้ว",
      tone: "success",
      title: "รายงานฉบับนี้ผ่านการอนุมัติและล็อกแล้ว",
    };
  }
  if (planStatus === "REPORT_REVIEW") {
    return {
      label: "รออนุมัติ Report",
      tone: "warning",
      pulse: true,
      title: "รอ QA Head อนุมัติและล็อกรายงาน",
    };
  }
  if (planStatus === "QC_REVIEW") {
    return {
      label: "รอตรวจทาน QC",
      tone: "warning",
      pulse: true,
      title: "รอ QC Head ตรวจทานรายงาน QC",
    };
  }
  if (planStatus === "QA_PENDING" || planStatus === "QA_IN_PROGRESS") {
    return {
      label: pendingReworkCount > 0 ? `QA · Rework ${pendingReworkCount}` : planStatusLabel(planStatus as PlanStatus),
      tone: pendingReworkCount > 0 ? "warning" : "info",
      pulse: true,
      title: planStatusLabel(planStatus as PlanStatus),
    };
  }
  return {
    label: pendingReworkCount > 0 ? `Rework ${pendingReworkCount}` : planStatusLabel(planStatus as PlanStatus),
    tone: pendingReworkCount > 0 ? "warning" : "neutral",
    pulse: pendingReworkCount > 0,
    title: planStatusLabel(planStatus as PlanStatus),
  };
}

type Props = {
  planId: number;
  planStatus: string;
  canViewPlan: boolean;
  hasWorkflowAction: boolean;
  pendingReturnCount: number;
  pendingReworkCount: number;
  reportScope: "ALL" | "QC" | "QA";
  onChangeScope: (next: "ALL" | "QC" | "QA") => void;
  totalDefectCount: number;
  qcDefectCount: number;
  qaDefectCount: number;
  mediaFilter: "ALL" | "PHOTO" | "VIDEO";
  onChangeMediaFilter: (next: "ALL" | "PHOTO" | "VIDEO") => void;
  photoCount: number;
  videoCount: number;
  showDetails: boolean;
  printPreview: boolean;
  canPrint: boolean;
  printing: boolean;
  excelHref: string;
  onTogglePrintPreview: () => void;
  onPrint: () => void;
  onJumpToSection: (sectionId: ReportJumpSectionId, requiresDetails?: boolean) => void;
  onCollapse: () => void;
};

export function ReportIslandPanel({
  planId,
  planStatus,
  canViewPlan,
  hasWorkflowAction,
  pendingReturnCount,
  pendingReworkCount,
  reportScope,
  onChangeScope,
  totalDefectCount,
  qcDefectCount,
  qaDefectCount,
  mediaFilter,
  onChangeMediaFilter,
  photoCount,
  videoCount,
  showDetails,
  printPreview,
  canPrint,
  printing,
  excelHref,
  onTogglePrintPreview,
  onPrint,
  onJumpToSection,
  onCollapse,
}: Props) {
  const stage = reportWorkflowStage(planStatus);
  const isLocked = planStatus === "COMPLETED";

  return (
    <div className="space-y-3 text-xs">
      {/* 1. Document Workflow Status */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-ti-200">สถานะการเดินเอกสาร</span>
            {pendingReworkCount > 0 && (
              <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                Rework ค้าง {pendingReworkCount}
              </span>
            )}
            {pendingReturnCount > 0 && (
              <span className="rounded-full border border-fail/45 bg-fail/15 px-2 py-0.5 text-[10px] font-semibold text-fail">
                ตีกลับแก้ {pendingReturnCount}
              </span>
            )}
          </div>
          {!printPreview && (
            <button
              type="button"
              onClick={() => onJumpToSection("report-workflow-panel", false)}
              className="cursor-pointer rounded-full border border-carbon-700/70 bg-carbon-900/50 px-2.5 py-0.5 text-[11px] font-medium text-ti-200 transition-colors hover:border-ember-500/60 hover:text-ember-500"
            >
              {hasWorkflowAction ? "ดำเนินการเอกสาร ↑" : "ดูขั้นตอนเอกสาร ↑"}
            </button>
          )}
        </div>

        <ol className="grid grid-cols-5 gap-1" aria-label="ความคืบหน้าการเดินเอกสาร">
          {WORKFLOW_STEPS.map((step, idx) => {
            const done = stage > idx || (isLocked && idx === 4);
            const current = stage === idx && !isLocked;
            return (
              <li
                key={step.key}
                aria-current={current ? "step" : undefined}
                className={`flex items-center justify-center gap-1 rounded-full border px-1.5 py-1 text-[10px] font-medium ${
                  done
                    ? "border-pass/45 bg-pass/15 text-pass"
                    : current
                      ? "border-ember-500/60 bg-ember-500/15 font-semibold text-ember-500"
                      : "border-carbon-700/50 bg-carbon-900/35 text-ti-400"
                }`}
              >
                <span aria-hidden="true" className="font-mono text-[9px] font-bold">
                  {done ? "✓" : idx + 1}
                </span>
                <span className="truncate">{step.label}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* 2. Scope & Media Filters */}
      {!printPreview && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-700/40 pt-2.5">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="ตัวกรองมุมมองรายงาน">
            {(
              [
                { id: "ALL", label: `ทั้งหมด (${totalDefectCount})` },
                { id: "QC", label: `QC (${qcDefectCount})` },
                { id: "QA", label: `QA (${qaDefectCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={reportScope === tab.id}
                onClick={() => onChangeScope(tab.id)}
                className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  reportScope === tab.id
                    ? tab.id === "QA"
                      ? "bg-cyan-600 font-semibold text-white"
                      : "bg-ember-500 font-semibold text-white"
                    : "border border-carbon-700/60 bg-carbon-900/45 text-ti-200 hover:bg-carbon-700/40"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {showDetails && (photoCount > 0 || videoCount > 0) && (
            <div className="flex items-center gap-1" aria-label="ตัวกรองสื่อหลักฐาน">
              {(
                [
                  { id: "ALL", label: "สื่อทั้งหมด" },
                  { id: "PHOTO", label: `รูป (${photoCount})` },
                  { id: "VIDEO", label: `วิดีโอ (${videoCount})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeMediaFilter(item.id)}
                  className={`cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    mediaFilter === item.id
                      ? "bg-carbon-700 font-semibold text-ti-50"
                      : "text-ti-400 hover:bg-carbon-700/35 hover:text-ti-100"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Jump to Section */}
      {!printPreview && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-carbon-700/40 pt-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-ti-400">ข้ามไปหมวด:</span>
          {(
            [
              { id: "exec-summary", label: "สรุปผล", requiresDetails: false },
              { id: "defect-table", label: "ข้อบกพร่อง", requiresDetails: false },
              { id: "unit-drilldown", label: "รายเครื่อง", requiresDetails: true },
              { id: "photo-gallery", label: "รูปหลักฐาน", requiresDetails: true },
              { id: "approval-signoff", label: "ลายเซ็น", requiresDetails: true },
            ] as const
          ).map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => onJumpToSection(sec.id, sec.requiresDetails)}
              className="cursor-pointer rounded-full border border-carbon-700/60 bg-carbon-900/40 px-2.5 py-1 text-[11px] font-medium text-ti-200 transition-colors hover:border-ember-500/50 hover:bg-ember-500/10 hover:text-ember-500"
            >
              {sec.label}
            </button>
          ))}
        </div>
      )}

      {/* 4. Quick Actions */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-carbon-700/40 pt-2.5">
        <button
          type="button"
          disabled={!canPrint || printing}
          onClick={() => {
            onTogglePrintPreview();
            onCollapse();
          }}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
            printPreview
              ? "border-ember-500 bg-ember-500/15 text-ember-500"
              : "border-carbon-700/70 bg-carbon-900/50 text-ti-100 hover:bg-carbon-700/40"
          }`}
        >
          <span>{printPreview ? "← มุมมองปกติ" : "ตัวอย่าง A4"}</span>
        </button>

        <a
          href={excelHref}
          download
          onClick={onCollapse}
          className="inline-flex items-center gap-1.5 rounded-full border border-pass/45 bg-pass/15 px-3 py-1.5 text-[11px] font-semibold text-pass transition-colors hover:bg-pass hover:text-white"
        >
          <span>Excel{reportScope === "ALL" ? "" : ` (${reportScope})`}</span>
        </a>

        {printPreview && (
          <button
            type="button"
            disabled={!canPrint || printing}
            onClick={() => {
              onCollapse();
              onPrint();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-ember-500 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-ember-400 disabled:opacity-50"
          >
            <span>{printing ? "กำลังเตรียม…" : "พิมพ์ / PDF"}</span>
          </button>
        )}

        {canViewPlan && (
          <Link
            href={`/plans/${planId}`}
            onClick={onCollapse}
            className="ml-auto inline-flex items-center gap-1 rounded-full border border-carbon-700/70 bg-carbon-900/40 px-2.5 py-1.5 text-[11px] font-medium text-ti-200 transition-colors hover:border-carbon-500 hover:text-ti-50"
          >
            <span>ดูแผน →</span>
          </Link>
        )}
      </div>
    </div>
  );
}
