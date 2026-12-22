"use client";

import { MailIcon } from "@/components/ui/MailIcon";
import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import { AppBack } from "@/components/ui/AppBack";
import { InspectionReportLoading } from "@/components/reports/InspectionReportLoading";
import {
  getReportWorkflowIslandBadge,
  ReportIslandPanel,
  type ReportJumpSectionId,
} from "@/components/reports/ReportIslandPanel";
import { ReportWorkflowPanel } from "@/components/reports/ReportWorkflowPanel";
import { SendReportEmailModal } from "@/components/reports/SendReportEmailModal";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { LoadError } from "@/components/feedback/LoadError";
import { useApiRead } from "@/lib/api/client";
import { canCorrectQcInspection } from "@/lib/auth/roles";
import type { ProgramRole, Role } from "@/lib/auth/types";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import { formatSeverityLabel } from "@/lib/reports/metrics";
import { canPerformReportAction, isPlanStatusAllowedForAction } from "@/lib/reports/workflow-rules";
import type {
  InspectionReportDetails,
  InspectionReportOverview,
  ReportDefectItem,
  ReportPhoto,
  ReportQcCorrection,
  ReportUnitItem,
  ReportUnitPhoto,
} from "@/lib/reports/types";

type Props = {
  planId: number;
  initialShowCorrections?: boolean;
  canViewPlan?: boolean;
  canEditSummary?: boolean;
  userRoles?: readonly Role[];
  programRole?: ProgramRole;
};

type DefectSummaryDraft = {
  fixMethod: string;
  recommendation: string;
  materialCost: string;
  partsCost: string;
  laborCost: string;
};

function formatCostCell(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return value.toLocaleString("th-TH", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

type EvidenceModalState = {
  title: string;
  subtitle?: string;
  items: ReportPhoto[];
  index: number;
};

function formatStageLabel(role?: "QC" | "QA", roundNo?: number): string {
  const r = roundNo ?? 1;
  if (role === "QA") {
    return r > 1 ? `QA สุ่มตรวจซ้ำ (รอบ #${r})` : "QA สุ่มตรวจ AQL (#1)";
  }
  return r > 1 ? `QC ตรวจซ้ำ Rework (รอบ #${r})` : "QC ตรวจรับรอบแรก (#1)";
}

function formatTopicHeader(itemSeq?: number | null, topicCode?: string | null, itemTitle?: string | null): string {
  const prefix = itemSeq != null ? `ข้อที่ ${itemSeq}` : topicCode ? `หัวข้อ ${topicCode}` : "หัวข้อการตรวจ";
  return itemTitle ? `${prefix}: ${itemTitle}` : prefix;
}

function unitPhotoToReportPhoto(photo: ReportUnitPhoto): ReportPhoto {
  return {
    id: photo.id,
    unitId: photo.unitId,
    kind: "PHOTO",
    role: photo.role,
    roundNo: photo.roundNo,
    cycleNo: photo.cycleNo,
    modelCode: photo.modelCode,
    serialPump: photo.serialPump,
    serialMotor: photo.serialMotor ?? undefined,
    defectName: photo.caption,
    part: photo.slot,
    isUnitPhoto: true,
    photoSlot: photo.slot,
    uri: photo.uri,
    mime: photo.mime,
    capturedAt: photo.capturedAt,
    inspectorName: photo.inspectorName,
  };
}

export function InspectionReportView({ planId, ...permissions }: Props) {
  const url = `/api/plans/${planId}/report`;
  const { data, error, reload } = useApiRead<InspectionReportOverview>(`${url}?section=overview`);

  if (!data) {
    return error ? (
      <div className="min-w-0 w-full space-y-5 p-4 sm:p-6">
        <AppBack href="/reports">กลับไปรายการรายงาน</AppBack>
        <LoadError message={error} onRetry={reload} />
      </div>
    ) : <InspectionReportLoading />;
  }

  return (
    <InspectionReportContent {...permissions} data={data} url={url} overviewError={error} reloadOverview={reload} />
  );
}

function InspectionReportContent({
  data, url, canViewPlan = true, canEditSummary = false, userRoles = [], programRole, overviewError, reloadOverview, initialShowCorrections = false,
}: Omit<Props, "planId"> & {
  data: InspectionReportOverview;
  url: string;
  overviewError: string | null;
  reloadOverview: () => void;
}) {
  const [showCorrections, setShowCorrections] = useState(initialShowCorrections);
  const details = useApiRead<InspectionReportDetails>(`${url}?section=details${showCorrections ? "&showCorrections=1" : ""}`);
  const corrections = showCorrections ? details.data?.qcCorrections : undefined;
  const { collapse: collapseIsland } = useDynamicIslandActions();
  const [pendingJumpSection, setPendingJumpSection] = useState<ReportJumpSectionId | null>(null);
  const [returnTargetUnitId, setReturnTargetUnitId] = useState<string | null>(null);
  const [reportScope, setReportScope] = useState<"ALL" | "QC" | "QA">("ALL");
  const [drilldownDefect, setDrilldownDefect] = useState<ReportDefectItem | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [evidenceModal, setEvidenceModal] = useState<EvidenceModalState | null>(null);
  const [mediaFilter, setMediaFilter] = useState<"ALL" | "PHOTO" | "VIDEO">("ALL");
  const [unitSearch, setUnitSearch] = useState("");
  const [printPreview, setPrintPreview] = useState(false);
  const [printing, setPrinting] = useState(false);
  const printContent = useRef<HTMLDivElement>(null);
  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDrafts, setSummaryDrafts] = useState<Record<number, DefectSummaryDraft>>({});
  const [savingSummary, setSavingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summarySavedNotice, setSummarySavedNotice] = useState(false);

  const canPrint = details.data !== null && (!showCorrections || Boolean(corrections));
  useEffect(() => {
    if (!canPrint) return;
    const beforePrint = () => flushSync(() => setPrinting(true));
    const afterPrint = () => flushSync(() => setPrinting(false));
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [canPrint]);

  const { plan, qcSummary, qaSummary, defectBreakdown } = data;
  const detailsVisible = showDetails && details.data !== null;
  const renderPrint = canPrint && (printPreview || printing);
  const visibleDetails = detailsVisible || renderPrint ? details.data : null;
  const { defectPhotos = [], inspectedUnits = [], approvals = [], unitPhotos = [] } = visibleDetails ?? {};
  const docNoLabel = plan.docType === "PO" ? "PO No." : "INVOICE No.";
  const lotQtyLabel = plan.docType === "PO" ? "จำนวนตาม PO" : "จำนวนตาม INVOICE";

  const printReport = async () => {
    flushSync(() => setPrinting(true));
    const images = Array.from(printContent.current?.querySelectorAll("img") ?? []);
    // Allow cold evidence images to decode before the browser captures the A4 pages.
    let timeout: number | undefined;
    try {
      await Promise.race([
        Promise.allSettled([document.fonts.ready, ...images.map((image) => image.decode())]),
        new Promise<void>((resolve) => { timeout = window.setTimeout(resolve, 3000); }),
      ]);
      if (printContent.current) window.print();
    } finally {
      window.clearTimeout(timeout);
      setPrinting(false);
    }
  };

  const startEditingSummary = () => {
    const nextDrafts: Record<number, DefectSummaryDraft> = {};
    for (const item of defectBreakdown) {
      nextDrafts[item.defectId] = {
        fixMethod: item.fixMethod ?? "",
        recommendation: item.recommendation ?? "",
        materialCost: item.materialCost != null ? String(item.materialCost) : "",
        partsCost: item.partsCost != null ? String(item.partsCost) : "",
        laborCost: item.laborCost != null ? String(item.laborCost) : "",
      };
    }
    setSummaryDrafts(nextDrafts);
    setSummaryError(null);
    setSummarySavedNotice(false);
    setEditingSummary(true);
  };

  const updateDraftField = (defectId: number, field: keyof DefectSummaryDraft, value: string) => {
    setSummaryDrafts((prev) => ({
      ...prev,
      [defectId]: {
        fixMethod: prev[defectId]?.fixMethod ?? "",
        recommendation: prev[defectId]?.recommendation ?? "",
        materialCost: prev[defectId]?.materialCost ?? "",
        partsCost: prev[defectId]?.partsCost ?? "",
        laborCost: prev[defectId]?.laborCost ?? "",
        [field]: value,
      },
    }));
  };

  const handleSaveSummaries = async () => {
    setSavingSummary(true);
    setSummaryError(null);
    setSummarySavedNotice(false);
    try {
      const items = defectBreakdown.map((item) => {
        const draft = summaryDrafts[item.defectId];
        const rawFixMethod = (draft?.fixMethod ?? item.fixMethod ?? "").trim();
        const autoReworkText = (item.reworkFixMethod ?? "").trim();
        // Keep auto-pulled rework notes dynamic unless the reviewer explicitly overrides them.
        const fixMethodToSave = autoReworkText && rawFixMethod === autoReworkText ? "" : rawFixMethod;
        return {
          defectId: item.defectId,
          fixMethod: fixMethodToSave,
          recommendation: draft?.recommendation ?? item.recommendation ?? "",
          materialCost: draft?.materialCost ?? (item.materialCost != null ? String(item.materialCost) : ""),
          partsCost: draft?.partsCost ?? (item.partsCost != null ? String(item.partsCost) : ""),
          laborCost: draft?.laborCost ?? (item.laborCost != null ? String(item.laborCost) : ""),
        };
      });
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const json = (await response.json().catch(() => null)) as { status?: string; message?: string } | null;
      if (!response.ok || json?.status === "error") {
        setSummaryError(json?.message ?? "บันทึกสรุปผลการแก้ไขไม่สำเร็จ");
        return;
      }
      setEditingSummary(false);
      setSummarySavedNotice(true);
      reloadOverview();
    } catch {
      setSummaryError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSavingSummary(false);
    }
  };
  const unitPhotosAsReport = unitPhotos.map(unitPhotoToReportPhoto);

  const unitPhotoGroups = (() => {
    const groups = new Map<string, { unitId: string; serialPump: string; role: "QC" | "QA"; roundNo: number; result: string; inspectorName: string; photos: ReportUnitPhoto[] }>();
    for (const ph of unitPhotos) {
      const existing = groups.get(ph.unitId);
      if (existing) {
        existing.photos.push(ph);
      } else {
        groups.set(ph.unitId, {
          unitId: ph.unitId,
          serialPump: ph.serialPump,
          role: ph.role,
          roundNo: ph.roundNo,
          result: ph.result,
          inspectorName: ph.inspectorName,
          photos: [ph],
        });
      }
    }
    return Array.from(groups.values());
  })();

  const isCompleted = plan.status === "COMPLETED";
  const isQaAccepted = qaSummary.decision === "ACCEPT";
  const qaDecisionLabel = qaSummary.pendingCount !== undefined ? ` (${qaSummary.decision})` : "";

  const getMediaForDefect = (item: ReportDefectItem): ReportPhoto[] => {
    return defectPhotos.filter(
      (m) =>
        (m.defectCode && m.defectCode === item.defectCode) ||
        m.defectName === item.defectName
    );
  };

  const getMediaForUnit = (unit: ReportUnitItem): ReportPhoto[] => {
    const matchFn = (m: ReportPhoto) =>
      (m.unitId && m.unitId === unit.id) ||
      (m.serialPump === unit.serialPump && (m.role ?? "QC") === unit.role && (m.roundNo ?? 1) === unit.roundNo);
    return [...defectPhotos.filter(matchFn), ...unitPhotosAsReport.filter(matchFn)];
  };

  const scopedDefects =
    reportScope === "ALL"
      ? defectBreakdown
      : defectBreakdown.filter((item) => item.discoveredByRole === reportScope);
  const qcDefectCount = defectBreakdown.filter((item) => item.discoveredByRole === "QC").length;
  const qaDefectCount = defectBreakdown.filter((item) => item.discoveredByRole === "QA").length;

  const filteredGalleryMedia = defectPhotos.filter((m) => {
    if (reportScope !== "ALL" && (m.role ?? "QC") !== reportScope) return false;
    if (mediaFilter === "PHOTO") return (m.kind ?? "PHOTO") === "PHOTO";
    if (mediaFilter === "VIDEO") return m.kind === "VIDEO";
    return true;
  });

  const photoCount = defectPhotos.filter((m) => (m.kind ?? "PHOTO") === "PHOTO").length;
  const videoCount = defectPhotos.filter((m) => m.kind === "VIDEO").length;

  const filteredUnits = inspectedUnits.filter((u) => {
    if (reportScope !== "ALL" && u.role !== reportScope) return false;
    if (!unitSearch.trim()) return true;
    const q = unitSearch.toLowerCase();
    return (
      u.serialPump.toLowerCase().includes(q) ||
      u.serialMotor.toLowerCase().includes(q) ||
      (u.serialSupplier && u.serialSupplier.toLowerCase().includes(q)) ||
      u.inspectorName.toLowerCase().includes(q) ||
      (u.defectsList && u.defectsList.toLowerCase().includes(q)) ||
      (u.fixNotes && u.fixNotes.toLowerCase().includes(q))
    );
  });

  const excelParams = new URLSearchParams();
  if (reportScope !== "ALL") excelParams.set("scope", reportScope);
  if (showCorrections) excelParams.set("showCorrections", "1");
  const excelHref = `/api/plans/${plan.id}/report/excel?${excelParams}`;

  const scrollToReportSection = (sectionId: ReportJumpSectionId) => {
    const target = document.getElementById(sectionId);
    if (!target) return false;
    const top = Math.max(0, target.getBoundingClientRect().top + window.scrollY - 76);
    window.scrollTo({ top, behavior: "smooth" });
    return true;
  };

  useEffect(() => {
    if (!pendingJumpSection) return;
    if (!detailsVisible) return;
    const frame = window.requestAnimationFrame(() => {
      scrollToReportSection(pendingJumpSection);
      setPendingJumpSection(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingJumpSection, detailsVisible]);

  const handleJumpToSection = (sectionId: ReportJumpSectionId, requiresDetails = false) => {
    collapseIsland();
    if (requiresDetails && !detailsVisible) {
      setShowDetails(true);
      setPendingJumpSection(sectionId);
      return;
    }
    scrollToReportSection(sectionId);
  };

  const pendingReturnCount =
    details.data?.workflow?.pendingReturnCount ??
    inspectedUnits.filter((u) => Boolean(u.correctionStatus)).length;
  const pendingReworkCount = details.data?.workflow?.pendingReworkCount ?? 0;
  const pendingAdminEditCount =
    details.data?.workflow?.pendingAdminEditCount ??
    inspectedUnits.filter((u) => u.adminStatus?.phase === "EDITING").length;
  const pendingAdminReworkCount =
    details.data?.workflow?.pendingAdminReworkCount ??
    inspectedUnits.filter((u) => u.adminStatus?.phase === "REWORK_PENDING").length;
  const canAdminCorrect = canCorrectQcInspection({
    roles: [...(userRoles ?? [])],
    programRole,
  });

  const hasWorkflowAction = (
    ["qc_review", "submit_report_review", "approve", "reopen", "return_unit"] as const
  ).some(
    (action) =>
      canPerformReportAction(userRoles, action, programRole) &&
      isPlanStatusAllowedForAction(plan.status, action),
  );

  const islandStatusBadge = getReportWorkflowIslandBadge(
    plan.status,
    pendingReturnCount,
    pendingReworkCount,
    pendingAdminEditCount,
    pendingAdminReworkCount,
  );
  const activeIslandFilters =
    (reportScope !== "ALL" ? 1 : 0) +
    (mediaFilter !== "ALL" ? 1 : 0) +
    (unitSearch.trim() ? 1 : 0) +
    (printPreview ? 1 : 0);
  const islandFilterSummary = printPreview
    ? "A4"
    : reportScope !== "ALL"
      ? reportScope
      : undefined;

  return (
    <div className="report-official-document font-sarabun min-w-0 w-full space-y-6 p-4 pb-12 sm:p-6 print:space-y-4 print:p-0">
      <PageIsland
        title={`รายงาน ${plan.planNo}`}
        statusBadge={islandStatusBadge}
        hideExpandButton
        expandIcon="filter"
        expandLabel="เปิดเมนูรายงาน ตัวกรอง และสถานะเอกสาร"
        activeFilterCount={activeIslandFilters}
        filterSummary={islandFilterSummary}
        secondaryAction={{
          label: "ส่งเมล",
          shortLabel: "เมล",
          icon: "mail",
          ariaHaspopup: "dialog",
          onClick: () => {
            collapseIsland();
            setEmailModalOpen(true);
          },
        }}
        primaryAction={
          printPreview
            ? {
                label: "มุมมองปกติ",
                shortLabel: "ปกติ",
                icon: "none",
                onClick: () => setPrintPreview(false),
              }
            : canPrint
              ? {
                  label: printing ? "กำลังเตรียม…" : "พิมพ์ PDF",
                  shortLabel: "PDF",
                  icon: "print",
                  onClick: () => void printReport(),
                }
              : undefined
        }
        expandedContent={
          <ReportIslandPanel
            planId={plan.id}
            planStatus={plan.status}
            canViewPlan={canViewPlan}
            hasWorkflowAction={hasWorkflowAction}
            pendingReturnCount={pendingReturnCount}
            pendingReworkCount={pendingReworkCount}
            reportScope={reportScope}
            onChangeScope={setReportScope}
            totalDefectCount={defectBreakdown.length}
            qcDefectCount={qcDefectCount}
            qaDefectCount={qaDefectCount}
            mediaFilter={mediaFilter}
            onChangeMediaFilter={setMediaFilter}
            photoCount={photoCount}
            videoCount={videoCount}
            showDetails={detailsVisible}
            printPreview={printPreview}
            canPrint={canPrint}
            printing={printing}
            excelHref={excelHref}
            onTogglePrintPreview={() => setPrintPreview((prev) => !prev)}
            onPrint={() => void printReport()}
            onJumpToSection={handleJumpToSection}
            onCollapse={collapseIsland}
          />
        }
      />
      {/* Screen Action Bar (Hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-carbon-700/60 pb-4 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <AppBack href="/reports">กลับไปรายการรายงาน</AppBack>
          {canViewPlan && (
            <>
              <span className="text-ti-500">|</span>
              <Link
                href={`/plans/${plan.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-carbon-700 bg-carbon-800/80 px-3 py-1.5 text-xs font-medium text-ti-300 transition-colors hover:border-carbon-600 hover:text-ti-100"
              >
                ดูรายละเอียดแผน →
              </Link>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canPrint || printing}
            onClick={() => setPrintPreview((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-medium transition-all disabled:opacity-50 ${
              printPreview
                ? "border-ember-500 bg-ember-500/20 text-ember-300"
                : "border-carbon-700 bg-carbon-800 text-ti-200 hover:border-carbon-600 hover:text-ti-50"
            }`}
          >
            <span>{printPreview ? "← มุมมองปกติ" : "ตัวอย่างเอกสาร A4"}</span>
          </button>

          <button
            type="button"
            onClick={() => setEmailModalOpen(true)}
            className="app-mail-action inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm"
          >
            <MailIcon />
            <span>ส่งอีเมลรายงาน</span>
          </button>

          <a
            href={excelHref}
            download
            className="inline-flex items-center gap-2 rounded-lg border border-pass/50 bg-pass/15 px-3.5 py-2 text-xs sm:text-sm font-semibold text-pass transition-all hover:bg-pass hover:text-black active:scale-95"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4" />
            </svg>
            <span>
              Export Excel{reportScope === "ALL" ? " (.xlsx)" : ` (${reportScope})`}
            </span>
          </a>

          <button
            type="button"
            disabled={!canPrint || printing}
            onClick={() => void printReport()}
            className="inline-flex items-center gap-2 rounded-lg bg-ember-500 px-4 py-2 text-xs sm:text-sm font-semibold text-black shadow-lg shadow-ember-500/20 transition-all hover:bg-ember-400 active:scale-95 disabled:opacity-50"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            <span>{printing ? "กำลังเตรียมเอกสาร…" : "พิมพ์ / บันทึก PDF (A4)"}</span>
          </button>
        </div>
      </div>

      <label className="flex w-fit items-center gap-2 text-sm text-ti-200 print:hidden">
        <input type="checkbox" checked={showCorrections} onChange={(event) => setShowCorrections(event.target.checked)} />
        แสดงเหตุผลการแก้ไขผลตรวจ QC ในรายงานและไฟล์ส่งออก
      </label>
      {showCorrections && details.loading && !corrections && <p role="status" className="text-sm text-ti-400">กำลังโหลดเหตุผลการแก้ไข…</p>}
      {showCorrections && details.error && !corrections && <LoadError message={details.error} onRetry={details.reload} />}
      {overviewError && <LoadError message={overviewError} onRetry={reloadOverview} />}

      {/* Report Review / Approval / Lock / Reopen / Return-Unit Workflow Panel (FR-RPT-05 / FR-RPT-06) */}
      {!printPreview && (
        <div id="report-workflow-panel">
          <ReportWorkflowPanel
            planId={plan.id}
            planNo={plan.planNo}
            planStatus={plan.status}
            qcDone={qcSummary.totalInspected}
            qcRequired={plan.qcRequired}
            qaDone={qaSummary.totalSampled}
            qaRequired={plan.qaRequired}
            units={inspectedUnits}
            workflow={details.data?.workflow}
            roles={userRoles}
            programRole={programRole}
            returnTargetUnitId={returnTargetUnitId}
            onClearReturnTarget={() => setReturnTargetUnitId(null)}
            onCompleted={() => {
              reloadOverview();
              details.reload();
            }}
          />
        </div>
      )}

      {/* QC / QA Report Scope Switcher (FR-RPT-01) */}
      {!printPreview && (
        <div className="print:hidden flex flex-wrap items-center justify-between gap-2 rounded-panel border border-carbon-700/80 bg-carbon-800/70 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="มุมมองรายงาน QC / QA">
            {(
              [
                { id: "ALL", label: `รวมทั้งหมด (QC + QA) · ${defectBreakdown.length} อาการ` },
                { id: "QC", label: `Report QC · ${qcDefectCount} อาการ` },
                { id: "QA", label: `Report QA · ${qaDefectCount} อาการ` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={reportScope === tab.id}
                onClick={() => setReportScope(tab.id)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  reportScope === tab.id
                    ? tab.id === "QA"
                      ? "bg-cyan-500 font-semibold text-black"
                      : "bg-ember-500 font-semibold text-black"
                    : "bg-carbon-900/70 text-ti-300 hover:bg-carbon-700 hover:text-ti-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-ti-400">
            แตะตัวเลขจำนวนในตารางข้อบกพร่องเพื่อ Drill-down ดูรายเครื่องพร้อมรูปทุกรอบ
          </span>
        </div>
      )}

      {/* ============================================================== */}
      {/* 1. INTERACTIVE WEB DASHBOARD VIEW (HIDDEN DURING PRINT)         */}
      {/* ============================================================== */}
      <article
        className={`${
          printPreview ? "hidden" : "block"
        } print:hidden app-panel rounded-panel border border-carbon-700 bg-carbon-900/90 p-6 sm:p-8 shadow-xl`}
      >
          {/* Header Title & Enterprise Watermark */}
          <header className="border-b-2 border-ember-500 pb-5 print:border-black">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-ember-400 print:text-gray-700">
                    บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด · TIRAWAT AIR COMPRESSORS LIMITED
                  </span>
                  <span className="rounded bg-carbon-800 px-1.5 py-0.5 text-[10px] font-semibold text-ti-300 print:border print:border-gray-400 print:bg-gray-100 print:text-black">
                    QA-QC-CERT-S15
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-ti-50 print:text-black">
                  ใบรับรองและรายงานผลการตรวจสอบคุณภาพ (Quality Inspection Report)
                </h1>
                <p className="text-xs text-ti-400 print:text-gray-600">
                  ระบบตรวจสอบและควบคุมคุณภาพงานนำเข้าและประกอบเครื่องอัดลม (QA & QC System)
                </p>
              </div>

              <div className="text-right">
                <p className="font-mono text-sm font-bold text-ti-100 print:text-black">{plan.planNo}</p>
                <p className="text-xs text-ti-400 print:text-gray-600">
                  วันที่บันทึก: {new Date(plan.createdAt).toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" })}
                </p>
                <div className="mt-1">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold print:border ${
                      isCompleted || isQaAccepted
                        ? "bg-pass/20 text-pass border-pass/30 print:border-green-600 print:text-green-800"
                        : "bg-ember-500/20 text-ember-400 border-ember-500/30 print:border-orange-500 print:text-orange-800"
                    }`}
                  >
                    {isCompleted ? "อนุมัติเรียบร้อย (COMPLETED)" : isQaAccepted ? "QA ยอมรับรุ่น (QA ACCEPTED)" : `สถานะ: ${planStatusLabel(plan.status as PlanStatus)}`}
                  </span>
                </div>
              </div>
            </div>
          </header>

          {/* Plan & Lot Information Metadata Grid (UAT Slide 5) */}
          <section aria-labelledby="meta-info" className="mt-6">
            <h2 id="meta-info" className="sr-only">ข้อมูลล็อตและแผนตรวจ</h2>
            <div className="grid grid-cols-2 gap-4 rounded-lg border border-carbon-700/80 bg-carbon-800/40 p-4 text-xs sm:grid-cols-3 print:border-gray-300 print:bg-gray-50 print:text-black">
              <div>
                <span className="text-ti-400 print:text-gray-500">เลขที่แผนตรวจ:</span>
                <p className="font-mono font-semibold text-ti-100 print:text-black">{plan.planNo}</p>
              </div>
              <div>
                <span className="text-ti-400 print:text-gray-500">{docNoLabel}:</span>
                <p className="font-mono font-semibold text-ti-100 print:text-black">{plan.docNo}</p>
              </div>
              <div>
                <span className="text-ti-400 print:text-gray-500">รหัสสินค้า FG:</span>
                <p className="font-mono font-semibold text-ti-100 print:text-black">{plan.fgCode ?? "-"}</p>
              </div>
              <div>
                <span className="text-ti-400 print:text-gray-500">รุ่นสินค้า (Model):</span>
                <p className="font-mono font-semibold text-ti-100 print:text-black">{plan.modelCode}</p>
                {plan.modelDescription && (
                  <p className="text-[11px] text-ti-400 print:text-gray-600">{plan.modelDescription}</p>
                )}
              </div>
              <div>
                <span className="text-ti-400 print:text-gray-500">ผู้จำหน่าย / โรงงาน:</span>
                <p className="font-medium text-ti-100 print:text-black">{plan.vendorName ?? "ภายในประเทศ (Domestic)"}</p>
              </div>
              <div>
                <span className="text-ti-400 print:text-gray-500">{lotQtyLabel}:</span>
                <p className="font-mono font-bold text-ti-100 print:text-black">{plan.lotQty.toLocaleString("th-TH")} เครื่อง</p>
              </div>
            </div>
          </section>

          {/* Executive KPI Summary Counters */}
          <section aria-labelledby="exec-summary" className="mt-6">
            <h2 id="exec-summary" className="mb-3 text-sm font-semibold text-ti-200 print:text-black">
              สรุปผลการตรวจสอบคุณภาพ (Executive Summary)
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-center">
              <div className="rounded-lg border border-carbon-700 bg-carbon-800/60 p-3 print:border-gray-300 print:bg-white">
                <p className="text-[11px] text-ti-400 print:text-gray-600">ตรวจแล้ว (QC Inspected)</p>
                <p className="font-mono text-xl font-bold text-ti-50 print:text-black">{qcSummary.totalInspected}</p>
                <p className="text-[10px] text-ti-500 print:text-gray-500">ครบตามเป้า {plan.qcRequired}</p>
              </div>

              <div className="rounded-lg border border-pass/30 bg-pass/10 p-3 print:border-green-300 print:bg-green-50">
                <p className="text-[11px] text-pass print:text-green-800">ผ่านเกณฑ์รอบแรก</p>
                <p className="font-mono text-xl font-bold text-pass print:text-green-800">{qcSummary.passCount}</p>
                <p className="text-[10px] text-pass/70 print:text-green-700">{qcSummary.firstTimePassRate}% Pass Rate</p>
              </div>

              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 print:border-amber-300 print:bg-amber-50">
                <p className="text-[11px] text-amber-400 print:text-amber-800">ผ่านงานซ่อม (Reworked)</p>
                <p className="font-mono text-xl font-bold text-amber-400 print:text-amber-800">{qcSummary.reworkCount}</p>
                <p className="text-[10px] text-amber-400/70 print:text-amber-700">แก้ไขเสร็จสมบูรณ์</p>
              </div>

              <div className="rounded-lg border border-carbon-700 bg-carbon-800/60 p-3 print:border-gray-300 print:bg-white">
                <p className="text-[11px] text-ti-400 print:text-gray-600">คัดออก (Reject)</p>
                <p className="font-mono text-xl font-bold text-ti-300 print:text-black">{qcSummary.rejectCount}</p>
                <p className="text-[10px] text-ti-500 print:text-gray-500">ส่งเคลมผู้จำหน่าย</p>
              </div>

              <div className="col-span-2 sm:col-span-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-3 print:border-cyan-300 print:bg-cyan-50">
                <p className="text-[11px] text-cyan-300 print:text-cyan-800">สุ่มตรวจ QA AQL{qaDecisionLabel}</p>
                <p className="font-mono text-xl font-bold text-cyan-300 print:text-cyan-800">
                  {qaSummary.totalSampled}/{plan.qaRequired}
                </p>
                <p className="text-[10px] text-cyan-400/80 print:text-cyan-700">
                  {qaSummary.pendingCount !== undefined
                    ? `ผ่าน ${qaSummary.passCount} · ไม่ผ่าน ${qaSummary.rejectCount} · รอผล ${qaSummary.pendingCount ?? 0} เครื่อง`
                    : qaSummary.rejectCount === 0 ? "✓ 0 Defect" : `พบ ${qaSummary.rejectCount} ข้อบกพร่อง`}
                  {!!qaSummary.repairedCount && <span className="block">ซ่อมผ่านแล้ว {qaSummary.repairedCount} เครื่อง</span>}
                </p>
              </div>
            </div>
          </section>

          {/* Defect Analysis Table (Excel Format — UAT Slide 5) */}
          <section aria-labelledby="defect-table" className="mt-8">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <div>
                <h2 id="defect-table" className="text-sm font-semibold text-ti-200 print:text-black">
                  ตารางวิเคราะห์ข้อบกพร่องที่ตรวจพบ (Defect Analysis & Rework Summary)
                </h2>
                <p className="text-[11px] text-ti-400">
                  ค่าแรงนี้ใช้ในการคำนวณค่าแรงที่โรงงานทำการแก้ไข · อ้างอิงกลุ่มตัวอย่างสุ่มตรวจ {Math.max(qcSummary.totalInspected, 1)} เครื่อง จากล็อต {plan.lotQty.toLocaleString("th-TH")} เครื่อง
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                {summarySavedNotice && !editingSummary && (
                  <span className="text-xs font-medium text-pass">✓ บันทึกสรุปผลแล้ว</span>
                )}
                {isCompleted ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-pass/40 bg-pass/10 px-2.5 py-1 text-[11px] font-medium text-pass">
                    🔒 ล็อกแล้ว (แก้ไม่ได้)
                  </span>
                ) : (
                  canEditSummary && defectBreakdown.length > 0 && !editingSummary && (
                    <button
                      type="button"
                      onClick={startEditingSummary}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-ember-500/50 bg-ember-500/10 px-3 py-1.5 text-xs font-semibold text-ember-300 transition-colors hover:bg-ember-500 hover:text-carbon-900 cursor-pointer"
                    >
                      <span>✎ กรอก/แก้ไขสรุปผล & ค่าแรง Rework</span>
                    </button>
                  )
                )}
                {editingSummary && (
                  <>
                    <button
                      type="button"
                      disabled={savingSummary}
                      onClick={() => {
                        setEditingSummary(false);
                        setSummaryError(null);
                      }}
                      className="rounded-lg border border-carbon-600 bg-carbon-800 px-3 py-1.5 text-xs font-medium text-ti-200 hover:border-ti-400 disabled:opacity-50 cursor-pointer"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      disabled={savingSummary}
                      onClick={() => void handleSaveSummaries()}
                      className="rounded-lg bg-ember-500 px-3.5 py-1.5 text-xs font-semibold text-carbon-900 hover:bg-ember-400 disabled:opacity-50 cursor-pointer"
                    >
                      {savingSummary ? "กำลังบันทึก…" : "บันทึกสรุปผล"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {summaryError && (
              <p role="alert" className="mb-2 rounded-lg border-2 border-[#dc2626] bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#991b1b]">
                ✕ {summaryError}
              </p>
            )}

            {scopedDefects.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-carbon-700 print:border-gray-400">
                <table className="w-full min-w-[1060px] border-collapse text-left text-xs print:text-[11px]">
                  <thead className="border-b border-carbon-700 bg-carbon-800/90 text-ti-200">
                    <tr>
                      <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold">No.</th>
                      <th colSpan={2} className="border border-carbon-700 px-3 py-2 text-center font-semibold">
                        {reportScope === "QA" ? "ปัญหาที่พบ : QA สุ่มตรวจ" : "ปัญหาที่พบ : QC สุ่มตรวจ"}
                      </th>
                      <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold">จำนวน</th>
                      <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold">อัตราการเกิดปัญหา</th>
                      <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold">Severity Levels</th>
                      <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold">จำนวนที่คาดว่าจะเกิด</th>
                      <th colSpan={5} className="border border-carbon-700 bg-amber-500/15 px-3 py-1.5 text-center font-semibold text-amber-200">
                        <div>สรุปผล</div>
                        <div className="text-[10px] font-normal text-amber-300/90">
                          ค่าแรงนี้ใช้ในการคำนวณค่าแรงที่โรงงานทำการแก้ไข
                        </div>
                      </th>
                      {detailsVisible && (
                        <th rowSpan={2} className="border border-carbon-700 px-2.5 py-2 text-center font-semibold print:hidden">
                          หลักฐาน
                        </th>
                      )}
                    </tr>
                    <tr className="bg-carbon-800/60 text-[11px] text-ti-300">
                      <th className="border border-carbon-700 px-3 py-1.5 font-medium">รายละเอียดภาษาไทย</th>
                      <th className="border border-carbon-700 px-3 py-1.5 font-medium">English Description</th>
                      <th className="border border-carbon-700 bg-amber-500/10 px-2.5 py-1.5 text-center font-medium text-amber-200">วิธีแก้ไข</th>
                      <th className="border border-carbon-700 bg-amber-500/10 px-2.5 py-1.5 text-center font-medium text-amber-200">คำแนะนำ</th>
                      <th className="border border-carbon-700 bg-amber-500/10 px-2.5 py-1.5 text-center font-medium text-amber-200">ค่าวัสดุที่ใช้</th>
                      <th className="border border-carbon-700 bg-amber-500/10 px-2.5 py-1.5 text-center font-medium text-amber-200">ค่าอะไหล่ Rework</th>
                      <th className="border border-carbon-700 bg-amber-500/10 px-2.5 py-1.5 text-center font-medium text-amber-200">ค่าแรง Rework</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-carbon-800">
                    {scopedDefects.map((item, idx) => {
                      const matchedMedia = getMediaForDefect(item);
                      const firstMedia = matchedMedia[0];
                      const draft = summaryDrafts[item.defectId];
                      return (
                        <tr key={item.defectId ?? idx} className="hover:bg-carbon-800/40 align-top">
                          <td className="border border-carbon-800 px-2.5 py-2 text-center font-mono text-ti-300">{idx + 1}</td>
                          <td className="border border-carbon-800 px-3 py-2 font-medium text-ti-100 min-w-[180px]">
                            <div>{item.defectName}</div>
                            {item.discoveredByRole === "QA" && (
                              <span className="mt-0.5 inline-block rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                                พบโดย QA
                              </span>
                            )}
                          </td>
                          <td className="border border-carbon-800 px-3 py-2 text-ti-300 min-w-[180px]">
                            {item.defectNameEn ?? "-"}
                          </td>
                          <td className="border border-carbon-800 px-2.5 py-2 text-center font-mono font-semibold text-ti-100">
                            <button
                              type="button"
                              onClick={() => {
                                setShowDetails(true);
                                setDrilldownDefect(item);
                              }}
                              title="กดเพื่อดูรายการ Serial และรูปหลักฐานทุกรอบที่พบอาการนี้"
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-ember-500/40 bg-ember-500/10 px-2 py-0.5 font-mono text-xs font-bold text-ember-300 transition hover:bg-ember-500 hover:text-black"
                            >
                              <span>{item.affectedUnitsCount}</span>
                              <span aria-hidden="true" className="text-[10px]">↗</span>
                            </button>
                          </td>
                          <td className="border border-carbon-800 px-2.5 py-2 text-center font-mono font-semibold text-amber-300">
                            {item.occurrenceRatePercent}%
                          </td>
                          <td className="border border-carbon-800 px-2.5 py-2 text-center">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                item.severity === "CRITICAL"
                                  ? "bg-red-500/20 text-red-300"
                                  : item.severity === "MAJOR"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-blue-500/20 text-blue-300"
                              }`}
                            >
                              {formatSeverityLabel(item.severity)}
                            </span>
                          </td>
                          <td className="border border-carbon-800 px-2.5 py-2 text-center font-mono font-bold text-ti-100">
                            {item.expectedLotCount.toLocaleString("th-TH")}
                          </td>

                          {/* Editable / Read-only Summary 5 columns */}
                          {editingSummary ? (
                            <>
                              <td className="border border-carbon-800 p-1.5 min-w-[140px]">
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={draft?.fixMethod ?? ""}
                                  onChange={(e) => updateDraftField(item.defectId, "fixMethod", e.target.value)}
                                  placeholder="เช่น เช็ดทำความสะอาด"
                                  className="h-8 w-full rounded border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-50 focus:border-ember-500"
                                />
                              </td>
                              <td className="border border-carbon-800 p-1.5 min-w-[140px]">
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={draft?.recommendation ?? ""}
                                  onChange={(e) => updateDraftField(item.defectId, "recommendation", e.target.value)}
                                  placeholder="คำแนะนำเพิ่มเติม"
                                  className="h-8 w-full rounded border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-50 focus:border-ember-500"
                                />
                              </td>
                              <td className="border border-carbon-800 p-1.5 min-w-[96px]">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={draft?.materialCost ?? ""}
                                  onChange={(e) => updateDraftField(item.defectId, "materialCost", e.target.value)}
                                  placeholder="0"
                                  className="h-8 w-full rounded border border-carbon-600 bg-carbon-900 px-2 text-right font-mono text-xs text-ti-50 focus:border-ember-500"
                                />
                              </td>
                              <td className="border border-carbon-800 p-1.5 min-w-[96px]">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={draft?.partsCost ?? ""}
                                  onChange={(e) => updateDraftField(item.defectId, "partsCost", e.target.value)}
                                  placeholder="0"
                                  className="h-8 w-full rounded border border-carbon-600 bg-carbon-900 px-2 text-right font-mono text-xs text-ti-50 focus:border-ember-500"
                                />
                              </td>
                              <td className="border border-carbon-800 p-1.5 min-w-[96px]">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={draft?.laborCost ?? ""}
                                  onChange={(e) => updateDraftField(item.defectId, "laborCost", e.target.value)}
                                  placeholder="0"
                                  className="h-8 w-full rounded border border-carbon-600 bg-carbon-900 px-2 text-right font-mono text-xs text-ti-50 focus:border-ember-500"
                                />
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="border border-carbon-800 px-2.5 py-2 text-ti-200">{item.fixMethod ?? "-"}</td>
                              <td className="border border-carbon-800 px-2.5 py-2 text-ti-200">{item.recommendation ?? "-"}</td>
                              <td className="border border-carbon-800 px-2.5 py-2 text-right font-mono text-ti-200">{formatCostCell(item.materialCost)}</td>
                              <td className="border border-carbon-800 px-2.5 py-2 text-right font-mono text-ti-200">{formatCostCell(item.partsCost)}</td>
                              <td className="border border-carbon-800 px-2.5 py-2 text-right font-mono text-ti-200">{formatCostCell(item.laborCost)}</td>
                            </>
                          )}

                          {detailsVisible && (
                            <td className="border border-carbon-800 px-2.5 py-2 print:hidden">
                              {firstMedia ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEvidenceModal({
                                      title: `หลักฐานอาการ: ${item.defectCode} · ${item.defectName}`,
                                      subtitle: `โมเดล ${plan.modelCode} · พบใน ${item.affectedUnitsCount} เครื่อง (${matchedMedia.length} ไฟล์หลักฐาน)`,
                                      items: matchedMedia,
                                      index: 0,
                                    })
                                  }
                                  className="group inline-flex items-center gap-2 rounded-lg border border-carbon-700 bg-carbon-900/80 p-1 pr-2.5 text-left transition-all hover:border-ember-500/60 hover:bg-carbon-800"
                                >
                                  <div className="relative h-9 w-12 shrink-0 overflow-hidden rounded bg-carbon-950 flex items-center justify-center">
                                    {firstMedia.kind === "VIDEO" ? (
                                      <span className="font-mono text-[10px] font-bold text-ember-400">▶ VID</span>
                                    ) : (
                                      <Image unoptimized fill
                                        src={firstMedia.uri}
                                        alt={item.defectName}
                                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                                        loading="lazy"
                                      />
                                    )}
                                    {matchedMedia.length > 1 && (
                                      <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 text-[9px] font-mono font-bold text-ember-300">
                                        +{matchedMedia.length - 1}
                                      </span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="whitespace-nowrap text-[11px] font-medium text-ember-400 group-hover:underline">
                                      {matchedMedia.length > 1 ? `ดู (${matchedMedia.length})` : "ดูรูป"}
                                    </p>
                                  </div>
                                </button>
                              ) : (
                                <span className="text-[11px] text-ti-500">-</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-carbon-700/50 bg-carbon-800/20 p-6 text-center text-xs text-ti-400 print:border-gray-200 print:text-gray-600">
                ✓ คุณภาพสมบูรณ์แบบ — ไม่พบประวัติข้อบกพร่องหรือรายการไม่ผ่านเกณฑ์ในล็อตนี้
              </div>
            )}
          </section>

          <div className="mt-6 flex flex-wrap items-center gap-3 print:hidden">
            <button
              type="button"
              aria-expanded={showDetails}
              aria-controls="inspection-report-details"
              onClick={() => setShowDetails((open) => !open)}
              className="min-h-11 rounded-control border border-ember-500/50 px-4 text-sm font-semibold text-ember-300 transition-colors hover:bg-ember-500/10"
            >
              {showDetails ? "ซ่อนรายละเอียด" : "แสดงเพิ่มเติม"}
            </button>
            {details.loading && !details.data && (
              <p role="status" className="text-xs text-ti-400">กำลังโหลดรายละเอียดรายงาน…</p>
            )}
          </div>
          {details.error && <div className="mt-3"><LoadError message={details.error} onRetry={details.reload} /></div>}

          <div id="inspection-report-details" hidden={!showDetails} aria-busy={showDetails && details.loading}>
            {detailsVisible && (
              <>
                {/* Evidence Photos & Videos Gallery with Full Inspection Context */}
                {defectPhotos.length > 0 && (
                  <section aria-labelledby="photo-gallery" className="mt-8 print:break-before-page">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 id="photo-gallery" className="text-sm font-semibold text-ti-200 print:text-black">
                          ภาพถ่ายและวิดีโอหลักฐานจุดบกพร่อง (Inspection Evidence Photos & Videos)
                        </h2>
                        <p className="text-xs text-ti-400 print:text-gray-600">
                          ระบุขั้นตอนการตรวจ, โมเดล, Serial เครื่อง, หัวข้อ Checklist และจุดที่พบข้อบกพร่องอย่างละเอียด (คลิกเพื่อดูภาพขยายหรือเล่นวิดีโอ)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                        <button
                          type="button"
                          onClick={() => setMediaFilter("ALL")}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                            mediaFilter === "ALL"
                              ? "bg-ember-500 text-black font-semibold"
                              : "bg-carbon-800 text-ti-300 hover:bg-carbon-700"
                          }`}
                        >
                          ทั้งหมด ({defectPhotos.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setMediaFilter("PHOTO")}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                            mediaFilter === "PHOTO"
                              ? "bg-ember-500 text-black font-semibold"
                              : "bg-carbon-800 text-ti-300 hover:bg-carbon-700"
                          }`}
                        >
                          รูปภาพ ({photoCount})
                        </button>
                        {videoCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setMediaFilter("VIDEO")}
                            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                              mediaFilter === "VIDEO"
                                ? "bg-ember-500 text-black font-semibold"
                                : "bg-carbon-800 text-ti-300 hover:bg-carbon-700"
                            }`}
                          >
                            วิดีโอ ({videoCount})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEvidenceModal({
                              title: `หลักฐานจุดบกพร่องทั้งหมด (${filteredGalleryMedia.length} รายการ)`,
                              subtitle: `แผน ${plan.planNo} · โมเดล ${plan.modelCode} (${plan.brandName})`,
                              items: filteredGalleryMedia,
                              index: 0,
                            })
                          }
                          className="rounded-lg border border-ember-500/40 bg-ember-500/10 px-2.5 py-1 text-xs font-medium text-ember-400 transition-colors hover:bg-ember-500 hover:text-black"
                        >
                          เปิดดูแบบสไลด์ทั้งหมด ↗
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2">
                      {filteredGalleryMedia.map((photo, idx) => (
                        <div
                          key={photo.id}
                          onClick={() =>
                            setEvidenceModal({
                              title: `หลักฐานจุดบกพร่อง — เครื่อง S/N: ${photo.serialPump}`,
                              subtitle: `${formatStageLabel(photo.role, photo.roundNo)} · โมเดล ${photo.modelCode ?? plan.modelCode}`,
                              items: filteredGalleryMedia,
                              index: idx,
                            })
                          }
                          className="group flex flex-col cursor-pointer overflow-hidden rounded-xl border border-carbon-700 bg-carbon-800/90 transition-all hover:border-ember-500/70 hover:shadow-lg print:border-gray-400 print:bg-white"
                        >
                          {/* Top Stage & Severity Bar */}
                          <div className="flex items-center justify-between gap-2 border-b border-carbon-700/70 bg-carbon-900/70 px-3 py-1.5 text-[10px] print:border-gray-300 print:bg-gray-100">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${
                                photo.role === "QA"
                                  ? "bg-cyan-500/20 text-cyan-300 print:text-cyan-800"
                                  : (photo.roundNo ?? 1) > 1
                                  ? "bg-amber-500/20 text-amber-300 print:text-amber-800"
                                  : "bg-ember-500/20 text-ember-400 print:text-orange-800"
                              }`}
                            >
                              {formatStageLabel(photo.role, photo.roundNo)}
                            </span>

                            <div className="flex items-center gap-1.5">
                              {photo.severity && (
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono font-semibold ${
                                    photo.severity === "CRITICAL"
                                      ? "bg-red-500/20 text-red-300 print:text-red-700"
                                      : photo.severity === "MAJOR"
                                      ? "bg-amber-500/20 text-amber-300 print:text-amber-800"
                                      : "bg-blue-500/20 text-blue-300 print:text-blue-800"
                                  }`}
                                >
                                  {photo.severity}
                                </span>
                              )}
                              <span className="rounded bg-carbon-800 px-1.5 py-0.5 font-mono text-ti-300 print:border print:bg-white print:text-black">
                                {photo.kind === "VIDEO" ? "VIDEO" : "PHOTO"}
                              </span>
                            </div>
                          </div>

                          {/* Media Preview */}
                          <div className="relative aspect-video w-full bg-carbon-950 flex items-center justify-center overflow-hidden">
                            {photo.uri ? (
                              photo.kind === "VIDEO" ? (
                                <>
                                  <video
                                    src={photo.uri}
                                    muted
                                    playsInline
                                    preload="metadata"
                                    className="h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-105"
                                  />
                                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/35 text-ember-400">
                                    <span className="flex h-11 w-11 items-center justify-center rounded-full border border-ember-500/60 bg-black/75 text-lg shadow-lg">
                                      ▶
                                    </span>
                                    <span className="rounded bg-black/75 px-2 py-0.5 text-[11px] font-medium text-ti-100">
                                      คลิกเพื่อเล่นวิดีโอหลักฐาน
                                    </span>
                                  </div>
                                </>
                              ) : (
                                <Image unoptimized fill
                                  src={photo.uri}
                                  alt={photo.defectName}
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                  loading="lazy"
                                />
                              )
                            ) : (
                              <span className="text-[11px] text-ti-500">ไม่มีไฟล์ภาพ</span>
                            )}
                            <div className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-medium text-ti-100 opacity-0 transition-opacity group-hover:opacity-100 print:hidden">
                              คลิกดูรายละเอียดขยาย ↗
                            </div>
                          </div>

                          {/* Structured Context Metadata */}
                          <div className="flex flex-1 flex-col justify-between space-y-2 p-3 text-xs print:text-[10px]">
                            <div className="space-y-1.5">
                              {/* Model & Serials */}
                              <div className="flex flex-wrap items-center justify-between gap-1 rounded bg-carbon-900/60 px-2 py-1 text-[11px] print:bg-gray-100">
                                <span className="font-mono font-semibold text-ti-200 print:text-black">
                                  รุ่น: {photo.modelCode ?? plan.modelCode}
                                </span>
                                <span className="font-mono text-ember-400 print:text-black">
                                  S/N ปั๊ม: {photo.serialPump}
                                </span>
                              </div>

                              {/* Checklist Topic & Item */}
                              <div className="space-y-0.5">
                                <p className="text-[10px] font-medium uppercase tracking-wide text-ti-400 print:text-gray-600">
                                  หัวข้อและรายการที่ตรวจ
                                </p>
                                <p className="font-medium text-ti-100 line-clamp-2 print:text-black">
                                  {formatTopicHeader(photo.itemSeq, photo.topicCode, photo.itemTitle)}
                                </p>
                              </div>

                              {/* Defect & Part */}
                              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 print:border-gray-300 print:bg-gray-50">
                                <p className="font-semibold text-amber-300 print:text-black">
                                  อาการ: {photo.defectCode ? `${photo.defectCode} · ` : ""}
                                  {photo.defectName}
                                </p>
                                <p className="text-[11px] text-ti-300 print:text-gray-700">
                                  จุด/รายการย่อย: <span className="font-medium text-ti-100 print:text-black">{photo.part ?? "ไม่ระบุชิ้นส่วนย่อย"}</span>
                                </p>
                                {photo.itemRemark && (
                                  <p className="mt-0.5 text-[11px] italic text-ti-400 print:text-gray-600">
                                    หมายเหตุ: “{photo.itemRemark}”
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Inspector & Time Footer */}
                            <div className="flex items-center justify-between border-t border-carbon-700/50 pt-2 text-[10px] text-ti-400 print:border-gray-200 print:text-gray-600">
                              <span>ผู้ตรวจ: {photo.inspectorName}</span>
                              <span className="font-mono">
                                {new Date(photo.capturedAt).toLocaleString("th-TH", {
                                  day: "numeric",
                                  month: "short",
                                  year: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Unit Walkaround Delivery Photos Gallery (4 sides + optional extras) */}
                {unitPhotoGroups.length > 0 && (
                  <section aria-labelledby="unit-walkaround-gallery" className="mt-8">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 id="unit-walkaround-gallery" className="text-sm font-semibold text-ti-200 print:text-black">
                          ภาพถ่ายรอบตัวเครื่องหลังตรวจผ่าน (Unit Delivery Photos)
                        </h2>
                        <p className="text-xs text-ti-400 print:text-gray-600">
                          บันทึกภาพรอบตัวเครื่อง 4 ด้านและจุดสำคัญพร้อมลายน้ำ รุ่น / Serial / ผู้ตรวจ / วันเวลา ({unitPhotos.length} ภาพจาก {unitPhotoGroups.length} เครื่อง)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setEvidenceModal({
                            title: `ภาพถ่ายรอบตัวเครื่องทั้งหมด (${unitPhotos.length} ภาพ)`,
                            subtitle: `แผน ${plan.planNo} · โมเดล ${plan.modelCode} (${plan.brandName})`,
                            items: unitPhotosAsReport,
                            index: 0,
                          })
                        }
                        className="rounded-lg border border-pass/40 bg-pass/10 px-2.5 py-1 text-xs font-medium text-pass transition-colors hover:bg-pass hover:text-white print:hidden cursor-pointer"
                      >
                        เปิดดูสไลด์ทั้งหมด ↗
                      </button>
                    </div>

                    <div className="space-y-4">
                      {unitPhotoGroups.map((group) => {
                        const groupItems = group.photos.map(unitPhotoToReportPhoto);
                        return (
                          <div
                            key={group.unitId}
                            className="rounded-xl border border-carbon-700 bg-carbon-800/70 p-3.5 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-700/60 pb-2 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-ti-50">
                                  S/N: {group.serialPump}
                                </span>
                                <span className="rounded bg-carbon-900 px-2 py-0.5 font-mono text-[10px] text-ti-300">
                                  {formatStageLabel(group.role, group.roundNo)}
                                </span>
                                <span
                                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                    group.result === "CONCESSION"
                                      ? "bg-amber-500/20 text-amber-300"
                                      : "bg-pass/20 text-pass"
                                  }`}
                                >
                                  {group.result}
                                </span>
                              </div>
                              <span className="text-[11px] text-ti-400">
                                ผู้ตรวจ: {group.inspectorName} · {group.photos.length} ภาพ
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                              {group.photos.map((photo, idx) => (
                                <button
                                  key={photo.id}
                                  type="button"
                                  onClick={() =>
                                    setEvidenceModal({
                                      title: `ภาพถ่ายรอบตัวเครื่อง — S/N: ${group.serialPump}`,
                                      subtitle: `${formatStageLabel(group.role, group.roundNo)} · โมเดล ${photo.modelCode}`,
                                      items: groupItems,
                                      index: idx,
                                    })
                                  }
                                  className="group overflow-hidden rounded-lg border border-carbon-700 bg-carbon-900 text-left transition-all hover:border-ember-500/70 cursor-pointer"
                                >
                                  <div className="relative aspect-[4/3] w-full bg-black overflow-hidden">

                                    <Image unoptimized fill
                                      src={photo.uri}
                                      alt={`${photo.caption} - ${photo.serialPump}`}
                                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                      loading="lazy"
                                    />
                                    <span className="absolute top-1.5 left-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-ti-100">
                                      {photo.caption}
                                    </span>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Inspected Units Drill-Down Table */}
                <section aria-labelledby="unit-drilldown" className="mt-8">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
                    <h2 id="unit-drilldown" className="text-sm font-semibold text-ti-200 print:text-black">
                      บันทึกการตรวจสอบรายเครื่อง (Serial Unit Inspection Log)
                    </h2>
                    <div className="print:hidden">
                      <input
                        type="search"
                        placeholder="ค้นหา Serial / ผู้ตรวจ..."
                        value={unitSearch}
                        onChange={(e) => setUnitSearch(e.target.value)}
                        className="h-8 rounded-lg border border-carbon-700 bg-carbon-800 px-3 text-xs text-ti-100 placeholder-ti-500 focus:border-ember-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="max-h-96 overflow-y-auto rounded-lg border border-carbon-700 print:max-h-none print:border-gray-400">
                    <table className="w-full text-left text-xs print:text-[10px]">
                      <thead className="sticky top-0 z-10 border-b border-carbon-700 bg-carbon-800 text-ti-300 print:static print:border-gray-400 print:bg-gray-100 print:text-black">
                        <tr>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">ลำดับ</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">Serial ปั๊ม</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">Serial มอเตอร์</th>
                          <th className="whitespace-nowrap px-3 py-2 text-center font-medium">ขั้นตอน / ฝ่าย</th>
                          <th className="whitespace-nowrap px-3 py-2 text-center font-medium">รอบที่</th>
                          <th className="whitespace-nowrap px-3 py-2 text-center font-medium">ผลการตรวจ</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">ข้อบกพร่องที่พบ</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">วิธีแก้ไข (Rework)</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium print:hidden">หลักฐานที่ถ่าย</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">ผู้ตรวจสอบ</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">เวลาบันทึก</th>
                          {(canAdminCorrect ||
                            (canPerformReportAction(userRoles, "return_unit", programRole) &&
                              isPlanStatusAllowedForAction(plan.status, "return_unit"))) && (
                              <th className="whitespace-nowrap px-3 py-2 text-right font-medium print:hidden">จัดการ</th>
                            )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-carbon-800 print:divide-gray-300">
                        {filteredUnits.map((unit, idx) => {
                          const unitMedia = getMediaForUnit(unit);
                          const firstUnitMedia = unitMedia[0];
                          const canReturnRow =
                            canPerformReportAction(userRoles, "return_unit", programRole) &&
                            isPlanStatusAllowedForAction(plan.status, "return_unit");
                          const showActionCol = canAdminCorrect || canReturnRow;
                          return (
                            <tr key={unit.id} className="hover:bg-carbon-800/30 print:hover:bg-transparent">
                              <td className="px-3 py-1.5 font-mono text-ti-500 print:text-gray-600">{idx + 1}</td>
                              <td className="whitespace-nowrap px-3 py-1.5 font-mono font-semibold text-ti-100 print:text-black">
                                <div>{unit.serialPump}</div>
                                {unit.adminStatus && (
                                  <span
                                    className={`mt-0.5 mr-1 inline-block rounded px-1.5 py-0.5 font-sans text-[10px] font-semibold ${
                                      unit.adminStatus.phase === "EDITING"
                                        ? "bg-ember-500/20 text-ember-300 animate-pulse print:text-amber-800"
                                        : unit.adminStatus.phase === "REWORK_PENDING"
                                          ? "bg-fail/20 text-fail print:text-red-700"
                                          : unit.adminStatus.phase === "REWORK_COMPLETED"
                                            ? "bg-pass/20 text-pass print:text-green-700"
                                            : "bg-amber-500/20 text-amber-300 print:text-amber-800"
                                    }`}
                                    title={
                                      unit.adminStatus.reason
                                        ? `${unit.adminStatus.actorName}: ${unit.adminStatus.reason}`
                                        : `ดำเนินการโดย ${unit.adminStatus.actorName}`
                                    }
                                  >
                                    {unit.adminStatus.label}
                                  </span>
                                )}
                                {unit.correctionStatus ? (
                                  <span
                                    className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                      unit.correctionStatus.isOverdue
                                        ? "bg-fail/20 text-fail"
                                        : "bg-amber-500/20 text-amber-300"
                                    }`}
                                    title={unit.correctionStatus.reason}
                                  >
                                    {unit.correctionStatus.isOverdue
                                      ? `ตีกลับแก้ · เลยกำหนด ${unit.correctionStatus.overdueHours} ชม.`
                                      : `ตีกลับแก้ · รอส่ง`}
                                  </span>
                                ) : (unit.revisionCount ?? 0) > 0 ? (
                                  <span className="mt-0.5 inline-block rounded bg-carbon-800 px-1.5 py-0.5 text-[10px] text-ti-400">
                                    แก้แล้ว {unit.revisionCount} ครั้ง
                                  </span>
                                ) : null}
                              </td>
                              <td className="whitespace-nowrap px-3 py-1.5 font-mono text-ti-300 print:text-gray-700">{unit.serialMotor}</td>
                              <td className="whitespace-nowrap px-3 py-1.5 text-center">
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                    unit.role === "QA" ? "bg-cyan-500/20 text-cyan-300 print:text-cyan-800" : "bg-carbon-800 text-ti-300 print:text-black"
                                  }`}
                                >
                                  {unit.role}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-1.5 text-center font-mono text-ti-400 print:text-gray-600">
                                {unit.roundNo > 1 ? `Rework (${unit.roundNo})` : "ปกติ (1)"}
                              </td>
                              <td className="whitespace-nowrap px-3 py-1.5 text-center">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    unit.result === "PASS"
                                      ? "bg-pass/20 text-pass print:text-green-700"
                                      : "bg-fail/20 text-fail print:text-red-700"
                                  }`}
                                >
                                  {unit.result === "PASS" ? "PASS" : unit.failureDecision ?? "FAIL"}
                                </span>
                              </td>
                              <td className="px-3 py-1.5 text-ti-300 print:text-gray-800">{unit.defectsList ?? "-"}</td>
                              <td className="px-3 py-1.5 text-ti-200 print:text-gray-800">{unit.fixNotes ?? "-"}</td>
                              <td className="whitespace-nowrap px-3 py-1.5 print:hidden">
                                {firstUnitMedia ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEvidenceModal({
                                        title: `หลักฐานการตรวจเครื่อง S/N: ${unit.serialPump}`,
                                        subtitle: `${formatStageLabel(unit.role, unit.roundNo)} · โมเดล ${plan.modelCode} · ผู้ตรวจ ${unit.inspectorName}`,
                                        items: unitMedia,
                                        index: 0,
                                      })
                                    }
                                    className="group inline-flex items-center gap-2 rounded-lg border border-carbon-700 bg-carbon-900/90 p-1 pr-2.5 text-left transition-all hover:border-ember-500/60 hover:bg-carbon-800"
                                  >
                                    <div className="relative h-8 w-11 shrink-0 overflow-hidden rounded bg-carbon-950 flex items-center justify-center">
                                      {firstUnitMedia.kind === "VIDEO" ? (
                                        <span className="font-mono text-[9px] font-bold text-ember-400">▶ VID</span>
                                      ) : (
                                        <Image unoptimized fill
                                          src={firstUnitMedia.uri}
                                          alt={firstUnitMedia.defectName}
                                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                                          loading="lazy"
                                        />
                                      )}
                                      {unitMedia.length > 1 && (
                                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/85 px-1 text-[9px] font-mono font-bold text-ember-300">
                                          +{unitMedia.length - 1}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[11px] font-medium text-ember-400 group-hover:underline">
                                      {unitMedia.length > 1 ? `ดูเพิ่ม (${unitMedia.length} ไฟล์)` : "ดูรูปหลักฐาน"}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-ti-500">-</span>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-1.5 text-ti-200 print:text-black">{unit.inspectorName}</td>
                              <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-ti-400 print:text-gray-600">
                                {unit.completedAt ? new Date(unit.completedAt).toLocaleString("th-TH") : "-"}
                              </td>
                              {showActionCol && (
                                <td className="whitespace-nowrap px-3 py-1.5 text-right print:hidden">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                    {canAdminCorrect && (unit.status ?? "COMPLETED") === "COMPLETED" && (
                                      <Link
                                        href={`/inspections/${unit.id}/correction?planId=${plan.id}&from=report`}
                                        className="rounded border border-ember-500/45 bg-ember-500/10 px-2 py-1 text-[11px] font-semibold text-ember-300 transition hover:bg-ember-500 hover:text-black"
                                      >
                                        แก้ไขเช็กลิสต์
                                      </Link>
                                    )}
                                    {canReturnRow &&
                                      (unit.correctionStatus ? (
                                        <span className="text-[11px] text-amber-400">รอผู้ตรวจส่ง</span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setReturnTargetUnitId(unit.id);
                                            window.scrollTo({ top: 0, behavior: "smooth" });
                                          }}
                                          className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500 hover:text-black"
                                        >
                                          ↩ ตีกลับแก้
                                        </button>
                                      ))}
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Digital Signatures & Approvals (FR-RPT-06) */}
                <section aria-labelledby="approval-signoff" className="mt-10 border-t border-carbon-700/80 pt-6 print:border-gray-400">
                  <h2 id="approval-signoff" className="mb-4 text-sm font-semibold text-ti-200 print:text-black">
                    การลงนามอนุมัติผลตรวจสอบทางอิเล็กทรอนิกส์ (Digital Signatures & Approvals)
                  </h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {approvals.map((appr, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-carbon-700 bg-carbon-800/50 p-4 text-center print:border-gray-400 print:bg-white"
                      >
                        <p className="text-xs font-semibold text-ti-200 print:text-black">{appr.title}</p>
                        <div className="my-3 min-h-[48px] flex flex-col items-center justify-center">
                          {appr.status === "APPROVED" ? (
                            <div className="flex flex-col items-center">
                              <span className="font-mono text-xs font-bold text-pass print:text-green-800">
                                [DIGITALLY SIGNED]
                              </span>
                              <p className="text-sm font-medium text-ti-100 print:text-black">{appr.name}</p>
                            </div>
                          ) : (
                            <span className="text-xs text-ti-500 italic print:text-gray-500">รอการตรวจสอบและลงนาม</span>
                          )}
                        </div>
                        <div className="border-t border-carbon-700/60 pt-2 text-[10px] text-ti-400 print:border-gray-300 print:text-gray-600">
                          <p>รหัสพนักงาน: {appr.employeeCode}</p>
                          <p>วันที่ลงนาม: {appr.signedAt ? new Date(appr.signedAt).toLocaleString("th-TH") : "-"}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>

          {corrections && <QcCorrectionHistory entries={corrections} />}

          {/* Footer Note */}
          <footer className="mt-8 border-t border-carbon-800 pt-4 text-center text-[10px] text-ti-500 print:border-gray-300 print:text-gray-500">
            เอกสารนี้ออกโดยระบบอัตโนมัติ QA & QC System · บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED) · เอกสารฉบับนี้มีผลสมบูรณ์ตามกฎหมายธุรกรรมทางอิเล็กทรอนิกส์
          </footer>
        </article>

        {/* ============================================================== */}
        {/* 2. OFFICIAL A4 FORMAL PRINT CERTIFICATE & REPORT                */}
        {/*    (Shown when Print Preview is toggled OR during window.print) */}
        {/* ============================================================== */}
        {renderPrint && (() => {
          const printPhotosOnly = defectPhotos.filter((m) => (m.kind ?? "PHOTO") === "PHOTO");
          const printVideosOnly = defectPhotos.filter((m) => m.kind === "VIDEO");
          const formatMediaCountText = (items: ReportPhoto[]) => {
            if (items.length === 0) return "-";
            const pCount = items.filter((i) => (i.kind ?? "PHOTO") === "PHOTO").length;
            const vCount = items.filter((i) => i.kind === "VIDEO").length;
            const parts: string[] = [];
            if (pCount > 0) parts.push(`ภาพถ่าย ${pCount} ไฟล์`);
            if (vCount > 0) parts.push(`วิดีโอ ${vCount} ไฟล์`);
            return parts.join(", ");
          };

          return (
            <div ref={printContent} className={`${printPreview ? "block" : "hidden"} print:block overflow-x-auto`}>
              <div className="report-official-document mx-auto min-w-[720px] max-w-[210mm] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 text-slate-900 shadow-2xl print:min-w-0 print:max-w-none print:rounded-none print:border-none print:p-0 print:shadow-none">
                {/* Official Letterhead & ISO Document Control Box */}
                <header className="border-b-2 border-slate-900 pb-4">
                  <div className="flex items-start justify-between gap-6">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="inline-block border border-slate-900 bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold tracking-widest text-white">
                          TRW × PUMA
                        </span>
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                          TIRAWAT AIR COMPRESSORS LIMITED
                        </span>
                      </div>
                      <h1 className="text-lg font-bold tracking-tight text-slate-950">
                        บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED)
                      </h1>
                      <h2 className="text-base font-bold text-slate-800">
                        ใบรับรองและรายงานผลการตรวจสอบคุณภาพสินค้า (Official Quality Inspection Report)
                      </h2>
                    </div>

                    {/* ISO Document Control Table */}
                    <table className="shrink-0 border-collapse border border-slate-800 text-[10px]">
                      <tbody>
                        <tr>
                          <td className="border border-slate-400 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                            เลขที่รายงาน (Report No.)
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1 font-mono font-bold text-slate-950">
                            QIR-{plan.planNo}
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-400 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                            รหัสเอกสาร (Form Code)
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1 font-mono text-slate-800">
                            FM-QA-S15 (Rev.02)
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-400 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                            วันที่ออกเอกสาร (Issue Date)
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1 font-mono text-slate-800">
                            {new Date(plan.updatedAt || plan.createdAt).toLocaleDateString("th-TH", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })}
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-400 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                            สถานะแผน (Lot Status)
                          </td>
                          <td className="border border-slate-400 px-2.5 py-1 font-semibold text-slate-900">
                            {planStatusLabel(plan.status as PlanStatus)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </header>

                {/* Section 1: Lot Identification (UAT Slide 5) */}
                <section className="mt-4">
                  <h3 className="mb-1.5 border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                    ส่วนที่ 1: ข้อมูลประจำล็อต (Lot Identification)
                  </h3>
                  <table className="w-full border-collapse border border-slate-400 text-[11px]">
                    <tbody>
                      <tr>
                        <th className="w-[18%] border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          เลขที่แผนตรวจ
                        </th>
                        <td className="w-[32%] border border-slate-400 px-2.5 py-1.5 font-mono font-bold text-slate-950">
                          {plan.planNo}
                        </td>
                        <th className="w-[18%] border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          {docNoLabel}
                        </th>
                        <td className="w-[32%] border border-slate-400 px-2.5 py-1.5 font-mono font-semibold text-slate-900">
                          {plan.docNo}
                        </td>
                      </tr>
                      <tr>
                        <th className="border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          รุ่นสินค้า (Model)
                        </th>
                        <td className="border border-slate-400 px-2.5 py-1.5 font-mono font-bold text-slate-950">
                          {plan.modelCode} {plan.modelDescription ? `(${plan.modelDescription})` : ""}
                        </td>
                        <th className="border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          รหัสสินค้า FG
                        </th>
                        <td className="border border-slate-400 px-2.5 py-1.5 font-mono font-bold text-slate-950">
                          {plan.fgCode ?? "-"}
                        </td>
                      </tr>
                      <tr>
                        <th className="border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          ผู้จำหน่าย / โรงงาน
                        </th>
                        <td className="border border-slate-400 px-2.5 py-1.5 text-slate-900">
                          {plan.vendorName ?? "ภายในประเทศ (Domestic)"}
                        </td>
                        <th className="border border-slate-400 bg-slate-100 px-2.5 py-1.5 text-left font-semibold text-slate-700">
                          {lotQtyLabel}
                        </th>
                        <td className="border border-slate-400 px-2.5 py-1.5 font-mono font-bold text-slate-950">
                          {plan.lotQty.toLocaleString("th-TH")} เครื่อง
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </section>

                {/* Section 2: Executive Summary (UAT Slide 5 — removed ผลการตัดสินล็อต) */}
                <section className="mt-4">
                  <h3 className="mb-1.5 border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                    ส่วนที่ 2: สรุปผลการตรวจสอบคุณภาพ (Executive Inspection Summary)
                  </h3>
                  <table className="w-full border-collapse border border-slate-400 text-center text-[11px]">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700">
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">ตรวจ QC ทั้งหมด</th>
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">ผ่านรอบแรก (Pass)</th>
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">แก้ไขงาน (Rework)</th>
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">อนุโลม (Concession)</th>
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">คัดออก (Reject)</th>
                        <th className="border border-slate-400 px-2 py-1.5 font-semibold">สุ่มตรวจ QA AQL</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="border border-slate-400 px-2 py-2 font-mono font-bold text-slate-950">
                          {qcSummary.totalInspected} / {plan.qcRequired} เครื่อง
                        </td>
                        <td className="border border-slate-400 px-2 py-2 font-mono font-bold text-emerald-800">
                          {qcSummary.passCount} เครื่อง ({qcSummary.firstTimePassRate}%)
                        </td>
                        <td className="border border-slate-400 px-2 py-2 font-mono font-semibold text-amber-800">
                          {qcSummary.reworkCount} เครื่อง
                        </td>
                        <td className="border border-slate-400 px-2 py-2 font-mono text-slate-800">
                          {qcSummary.concessionCount} เครื่อง
                        </td>
                        <td className="border border-slate-400 px-2 py-2 font-mono font-semibold text-red-800">
                          {qcSummary.rejectCount} เครื่อง
                        </td>
                        <td className="border border-slate-400 px-2 py-2 font-mono font-semibold text-slate-900">
                          {qaSummary.totalSampled} / {plan.qaRequired} เครื่อง{qaDecisionLabel}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </section>

                {/* Section 3: Defect Analysis & Rework Summary (UAT Slide 5 Excel Format) */}
                <section className="mt-4">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                      ส่วนที่ 3: ตารางวิเคราะห์ข้อบกพร่องที่ตรวจพบ (Defect Analysis & Rework Summary)
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-medium text-slate-600">
                        ค่าแรงนี้ใช้ในการคำนวณค่าแรงที่โรงงานทำการแก้ไข
                      </span>
                      {!isCompleted && canEditSummary && defectBreakdown.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPrintPreview(false);
                            startEditingSummary();
                          }}
                          className="rounded border border-amber-600 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 print:hidden cursor-pointer"
                        >
                          ✎ แก้ไขสรุปผล/ค่าแรง
                        </button>
                      )}
                    </div>
                  </div>

                  {defectBreakdown.length > 0 ? (
                    <table className="w-full border-collapse border border-slate-400 text-[9.5px]">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800">
                          <th rowSpan={2} className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold">No.</th>
                          <th colSpan={2} className="border border-slate-400 px-2 py-1.5 text-center font-semibold">
                            ปัญหาที่พบ : QC สุ่มตรวจ
                          </th>
                          <th rowSpan={2} className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold">จำนวน</th>
                          <th rowSpan={2} className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold">อัตราการเกิดปัญหา</th>
                          <th rowSpan={2} className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold">Severity Levels</th>
                          <th rowSpan={2} className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold">จำนวนที่คาดว่าจะเกิด</th>
                          <th colSpan={5} className="border border-slate-400 bg-amber-100/70 px-2 py-1 text-center font-bold text-slate-900">
                            สรุปผล
                          </th>
                        </tr>
                        <tr className="bg-slate-50 text-slate-700">
                          <th className="border border-slate-400 px-2 py-1 text-left font-semibold">ภาษาไทย</th>
                          <th className="border border-slate-400 px-2 py-1 text-left font-semibold">English</th>
                          <th className="border border-slate-400 bg-amber-50 px-1.5 py-1 text-center font-semibold">วิธีแก้ไข</th>
                          <th className="border border-slate-400 bg-amber-50 px-1.5 py-1 text-center font-semibold">คำแนะนำ</th>
                          <th className="border border-slate-400 bg-amber-50 px-1.5 py-1 text-center font-semibold">ค่าวัสดุที่ใช้</th>
                          <th className="border border-slate-400 bg-amber-50 px-1.5 py-1 text-center font-semibold">ค่าอะไหล่ Rework</th>
                          <th className="border border-slate-400 bg-amber-50 px-1.5 py-1 text-center font-semibold">ค่าแรง Rework</th>
                        </tr>
                      </thead>
                      <tbody>
                        {defectBreakdown.map((item, idx) => (
                          <tr key={item.defectId ?? idx} className="break-inside-avoid">
                            <td className="border border-slate-400 px-1.5 py-1.5 text-center font-mono">{idx + 1}</td>
                            <td className="border border-slate-400 px-2 py-1.5 font-medium text-slate-950">
                              {item.defectName}
                            </td>
                            <td className="border border-slate-400 px-2 py-1.5 text-slate-700">
                              {item.defectNameEn ?? "-"}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-center font-mono font-bold text-slate-950">
                              {item.affectedUnitsCount}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-center font-mono font-semibold text-slate-900">
                              {item.occurrenceRatePercent}%
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-center font-semibold text-slate-900">
                              {formatSeverityLabel(item.severity)}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-center font-mono font-bold text-slate-950">
                              {item.expectedLotCount.toLocaleString("th-TH")}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-slate-900">
                              {item.fixMethod ?? "-"}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-slate-900">
                              {item.recommendation ?? "-"}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-right font-mono text-slate-900">
                              {formatCostCell(item.materialCost)}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-right font-mono text-slate-900">
                              {formatCostCell(item.partsCost)}
                            </td>
                            <td className="border border-slate-400 px-1.5 py-1.5 text-right font-mono text-slate-900">
                              {formatCostCell(item.laborCost)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="border border-slate-400 bg-slate-50 px-4 py-3 text-center text-xs font-medium text-slate-700">
                      ✓ ไม่พบข้อบกพร่องหรือรายการไม่ผ่านเกณฑ์ในล็อตการตรวจสอบนี้
                    </div>
                  )}
                </section>

                {/* Section 4: Serial Unit Inspection Log */}
                <section className="mt-4">
                  <h3 className="mb-1.5 border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                    ส่วนที่ 4: บันทึกผลการตรวจสอบรายเครื่อง (Serial Unit Inspection Log — รวม {inspectedUnits.length} รายการ)
                  </h3>
                  <table className="w-full border-collapse border border-slate-400 text-[10px]">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800">
                        <th className="border border-slate-400 px-2 py-1.5 text-center font-semibold">ลำดับ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">Serial ปั๊ม</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">Serial มอเตอร์</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-center font-semibold">ฝ่าย</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-center font-semibold">รอบการตรวจ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-center font-semibold">ผลการตรวจ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">อาการบกพร่องที่พบ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">วิธีแก้ไข (Rework)</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">หลักฐานแนบ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">ผู้ตรวจสอบ</th>
                        <th className="border border-slate-400 px-2 py-1.5 text-left font-semibold">วัน-เวลาที่บันทึก</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inspectedUnits.map((unit, idx) => {
                        const unitMedia = getMediaForUnit(unit);
                        return (
                          <tr key={unit.id} className="break-inside-avoid">
                            <td className="border border-slate-400 px-2 py-1 text-center font-mono">{idx + 1}</td>
                            <td className="border border-slate-400 px-2 py-1 font-mono font-bold text-slate-950">
                              <div>{unit.serialPump}</div>
                              {unit.adminStatus && (
                                <div className="mt-0.5 font-sans text-[9px] font-semibold text-amber-800">
                                  [{unit.adminStatus.label}]
                                </div>
                              )}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 font-mono text-slate-700">
                              {unit.serialMotor}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-center font-mono font-semibold">
                              {unit.role}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-center font-mono">
                              {unit.roundNo > 1 ? `Rework (#${unit.roundNo})` : "รอบปกติ (#1)"}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-center font-mono font-bold">
                              {unit.result === "PASS" ? "PASS" : unit.failureDecision ?? "FAIL"}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-slate-800">
                              {unit.defectsList ?? "-"}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-slate-900">
                              {unit.fixNotes ?? "-"}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-slate-700">
                              {formatMediaCountText(unitMedia)}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-slate-900">
                              {unit.inspectorName}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 font-mono text-slate-700">
                              {unit.completedAt ? new Date(unit.completedAt).toLocaleString("th-TH") : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>

                {/* Section 5: Official Photographic Evidence & Digital Video Reference Log */}
                {(printPhotosOnly.length > 0 || printVideosOnly.length > 0) && (
                  <section className="mt-5 break-before-page">
                    <div className="mb-2 flex items-center justify-between border-b border-slate-400 pb-1">
                      <h3 className="border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                        ส่วนที่ 5: ทะเบียนภาพถ่ายหลักฐานและรายการสื่อประกอบการตรวจสอบ (Inspection Evidence Record)
                      </h3>
                      <span className="font-mono text-[10px] font-semibold text-slate-700">
                        ภาพถ่ายแนบเอกสาร {printPhotosOnly.length} ภาพ · ไฟล์วิดีโออ้างอิงในระบบ {printVideosOnly.length} ไฟล์
                      </span>
                    </div>

                    {/* 5.1 Printed Photographic Evidence Grid (Photos Only) */}
                    {printPhotosOnly.length > 0 && (
                      <div className="grid grid-cols-2 gap-3.5">
                        {printPhotosOnly.map((photo, idx) => (
                          <div
                            key={photo.id}
                            className="break-inside-avoid border border-slate-500 bg-white"
                          >
                            {/* Photo Header Bar */}
                            <div className="flex items-center justify-between border-b border-slate-400 bg-slate-100 px-2.5 py-1 text-[10px]">
                              <span className="font-bold text-slate-900">
                                ภาพถ่ายหลักฐานที่ #{idx + 1} · {formatStageLabel(photo.role, photo.roundNo)}
                              </span>
                              <span className="font-mono font-bold text-slate-800">
                                ความรุนแรง: {photo.severity ?? "MAJOR"}
                              </span>
                            </div>

                            {/* Photo Frame */}
                            <div className="relative flex h-44 w-full items-center justify-center border-b border-slate-300 bg-slate-50 p-1.5">
                              <Image unoptimized fill
                                src={photo.uri}
                                alt={photo.defectName}
                                className="object-contain p-1.5" loading="eager"
                              />
                            </div>

                            {/* Formal Evidence Specification Table */}
                            <table className="w-full border-collapse text-[10px]">
                              <tbody>
                                <tr className="border-b border-slate-300">
                                  <th className="w-[28%] bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                    รุ่น / Serial เครื่อง:
                                  </th>
                                  <td className="px-2 py-1 font-mono font-semibold text-slate-950">
                                    {photo.modelCode ?? plan.modelCode} · S/N ปั๊ม: {photo.serialPump}
                                  </td>
                                </tr>
                                <tr className="border-b border-slate-300">
                                  <th className="bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                    หัวข้อการตรวจ:
                                  </th>
                                  <td className="px-2 py-1 text-slate-900">
                                    {formatTopicHeader(photo.itemSeq, photo.topicCode, photo.itemTitle)}
                                  </td>
                                </tr>
                                <tr className="border-b border-slate-300">
                                  <th className="bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                    อาการและจุดที่พบ:
                                  </th>
                                  <td className="px-2 py-1 font-semibold text-slate-950">
                                    {photo.defectCode ? `${photo.defectCode} · ` : ""}
                                    {photo.defectName} (จุด/ชิ้นส่วน: {photo.part ?? "ไม่ระบุ"})
                                  </td>
                                </tr>
                                <tr>
                                  <th className="bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                    ผู้ถ่าย / วัน-เวลา:
                                  </th>
                                  <td className="px-2 py-1 text-slate-800">
                                    {photo.inspectorName} · {new Date(photo.capturedAt).toLocaleString("th-TH")}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* 5.2 Digital Video Evidence Summary Box (No video player printed, formal reference table instead) */}
                    {printVideosOnly.length > 0 && (
                      <div className="mt-4 break-inside-avoid border border-slate-600 bg-slate-50 p-3">
                        <div className="mb-1.5 flex items-center justify-between">
                          <p className="text-[11px] font-bold text-slate-900">
                            บันทึกอ้างอิงไฟล์วิดีโอหลักฐานในระบบดิจิทัล (Digital Video Evidence Record — รวม {printVideosOnly.length} ไฟล์)
                          </p>
                          <span className="font-mono text-[10px] font-semibold text-slate-700">
                            อ้างอิงแผนเลขที่: {plan.planNo}
                          </span>
                        </div>
                        <p className="mb-2 text-[10px] text-slate-700">
                          หมายเหตุ: รายงานฉบับนี้มีไฟล์วิดีโอหลักฐานบันทึกไว้ในระบบจำนวน <strong>{printVideosOnly.length} ไฟล์</strong>{" "}
                          (ไม่แสดงผลเป็นวิดีโอบนเอกสารสิ่งพิมพ์ สามารถเปิดตรวจสอบไฟล์วิดีโอต้นฉบับได้ในระบบ QA & QC System) โดยมีรายละเอียดดังนี้:
                        </p>
                        <table className="w-full border-collapse border border-slate-400 bg-white text-[10px]">
                          <thead>
                            <tr className="bg-slate-100 text-slate-800">
                              <th className="border border-slate-400 px-2 py-1 text-center font-semibold">รหัสไฟล์</th>
                              <th className="border border-slate-400 px-2 py-1 text-left font-semibold">ขั้นตอนการตรวจ</th>
                              <th className="border border-slate-400 px-2 py-1 text-left font-semibold">รุ่น / Serial ปั๊ม</th>
                              <th className="border border-slate-400 px-2 py-1 text-left font-semibold">หัวข้อและรายการที่ตรวจ</th>
                              <th className="border border-slate-400 px-2 py-1 text-left font-semibold">อาการและจุดที่พบ</th>
                              <th className="border border-slate-400 px-2 py-1 text-left font-semibold">ผู้บันทึก / เวลา</th>
                            </tr>
                          </thead>
                          <tbody>
                            {printVideosOnly.map((vid, idx) => (
                              <tr key={vid.id}>
                                <td className="border border-slate-400 px-2 py-1 text-center font-mono font-bold text-slate-900">
                                  VID-{String(idx + 1).padStart(2, "0")}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-slate-900">
                                  {formatStageLabel(vid.role, vid.roundNo)}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 font-mono font-semibold text-slate-950">
                                  {vid.modelCode ?? plan.modelCode} / {vid.serialPump}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-slate-800">
                                  {formatTopicHeader(vid.itemSeq, vid.topicCode, vid.itemTitle)}
                                </td>
                                <td className="border border-slate-400 px-2 py-1 font-medium text-slate-900">
                                  {vid.defectCode ? `${vid.defectCode} · ` : ""}
                                  {vid.defectName} ({vid.part ?? "ไม่ระบุชิ้นส่วน"})
                                </td>
                                <td className="border border-slate-400 px-2 py-1 text-slate-700">
                                  {vid.inspectorName} · {new Date(vid.capturedAt).toLocaleString("th-TH")}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {/* Section 5.5: Official Unit Walkaround Delivery Photos (A4 Print) */}
                {unitPhotos.length > 0 && (
                  <section className="mt-5 break-before-page">
                    <div className="mb-2 flex items-center justify-between border-b border-slate-400 pb-1">
                      <h3 className="border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                        ภาพถ่ายรอบตัวเครื่องหลังตรวจผ่าน (Unit Delivery Photo Record)
                      </h3>
                      <span className="font-mono text-[10px] font-semibold text-slate-700">
                        รวม {unitPhotos.length} ภาพ ({unitPhotoGroups.length} เครื่อง)
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                      {unitPhotos.map((photo, idx) => (
                        <div
                          key={photo.id}
                          className="break-inside-avoid border border-slate-500 bg-white"
                        >
                          <div className="flex items-center justify-between border-b border-slate-400 bg-slate-100 px-2.5 py-1 text-[10px]">
                            <span className="font-bold text-slate-900">
                              ภาพตัวเครื่อง #{idx + 1} · {photo.caption}
                            </span>
                            <span className="font-mono font-bold text-emerald-800">
                              {photo.result}
                            </span>
                          </div>
                          <div className="relative flex h-44 w-full items-center justify-center border-b border-slate-300 bg-slate-50 p-1.5">

                            <Image unoptimized fill
                              src={photo.uri}
                              alt={`${photo.caption} - ${photo.serialPump}`}
                              className="object-contain p-1.5" loading="eager"
                            />
                          </div>
                          <table className="w-full border-collapse text-[10px]">
                            <tbody>
                              <tr className="border-b border-slate-300">
                                <th className="w-[30%] bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                  รุ่น / Serial ปั๊ม:
                                </th>
                                <td className="px-2 py-1 font-mono font-semibold text-slate-950">
                                  {photo.modelCode} · S/N: {photo.serialPump}
                                </td>
                              </tr>
                              <tr className="border-b border-slate-300">
                                <th className="bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                  มุมกล้อง / จุดถ่าย:
                                </th>
                                <td className="px-2 py-1 font-semibold text-slate-900">
                                  {photo.caption} ({photo.slot})
                                </td>
                              </tr>
                              <tr>
                                <th className="bg-slate-50 px-2 py-1 text-left font-semibold text-slate-700">
                                  ผู้ตรวจ / วัน-เวลา:
                                </th>
                                <td className="px-2 py-1 text-slate-800">
                                  {photo.inspectorName} · {new Date(photo.capturedAt).toLocaleString("th-TH")}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Section 6: Official Certification & Signatures */}
                <section className="mt-6 break-inside-avoid pt-2">
                  <h3 className="mb-2 border-l-4 border-slate-900 pl-2 text-xs font-bold uppercase tracking-wide text-slate-900">
                    ส่วนที่ 6: การลงนามรับรองผลการตรวจสอบคุณภาพ (Official Certification & Electronic Approvals)
                  </h3>
                  <div className="grid grid-cols-3 gap-4">
                    {approvals.map((appr, idx) => (
                      <div key={idx} className="border border-slate-500 bg-white p-3 text-center">
                        <p className="border-b border-slate-300 pb-1.5 text-[11px] font-bold text-slate-900">
                          {appr.title}
                        </p>
                        <div className="my-4 flex min-h-[44px] flex-col items-center justify-center">
                          {appr.status === "APPROVED" ? (
                            <>
                              <span className="inline-block border border-emerald-700 bg-emerald-50 px-2 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-900">
                                ELECTRONICALLY SIGNED
                              </span>
                              <p className="mt-1 text-xs font-bold text-slate-950">({appr.name})</p>
                            </>
                          ) : (
                            <div className="w-4/5 border-b border-dashed border-slate-400 pt-5 text-[10px] text-slate-500">
                              (รอการตรวจสอบและลงนาม)
                            </div>
                          )}
                        </div>
                        <div className="border-t border-slate-300 pt-1.5 text-[10px] text-slate-700">
                          <p>รหัสพนักงาน: {appr.employeeCode}</p>
                          <p>วันที่: {appr.signedAt ? new Date(appr.signedAt).toLocaleString("th-TH") : "......../......../........"}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {corrections && <QcCorrectionHistory entries={corrections} />}

                {/* Official Document Footer */}
                <footer className="mt-6 flex items-center justify-between border-t-2 border-slate-900 pt-2 text-[9.5px] text-slate-600">
                  <span>
                    บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED) · ระบบบริหารและควบคุมคุณภาพ QA & QC System (FM-QA-S15)
                  </span>
                  <span className="font-mono">
                    พิมพ์เมื่อ: {new Date().toLocaleString("th-TH")}
                  </span>
                </footer>
              </div>
            </div>
          );
        })()}

        {/* Interactive Multi-Media Evidence Popup Card (Lightbox & Inspection Context) */}
        {typeof document !== "undefined" &&
          evidenceModal &&
          evidenceModal.items.length > 0 &&
          (() => {
            const activeItem = evidenceModal.items[evidenceModal.index] ?? evidenceModal.items[0];
            const totalItems = evidenceModal.items.length;
            return createPortal(
              <div
                role="dialog"
                aria-modal="true"
                aria-label={evidenceModal.title}
                className="report-official-document app-theme-sand font-sarabun fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-sm print:hidden"
                onClick={() => setEvidenceModal(null)}
              >
                <div
                  className="relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-carbon-700 bg-carbon-900 text-ti-50 shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Modal Top Header */}
                  <div className="flex items-center justify-between gap-4 border-b border-carbon-700/80 bg-carbon-950/60 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-ember-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-ember-400">
                          รายการที่ {evidenceModal.index + 1} / {totalItems}
                        </span>
                        <h3 className="truncate text-sm sm:text-base font-bold text-ti-50">{evidenceModal.title}</h3>
                      </div>
                      {evidenceModal.subtitle && (
                        <p className="mt-0.5 truncate text-xs text-ti-400">{evidenceModal.subtitle}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEvidenceModal(null)}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-carbon-700 bg-carbon-800 text-ti-300 transition-colors hover:bg-carbon-700 hover:text-ti-50"
                      aria-label="ปิดหน้าต่างหลักฐาน"
                    >
                      ✕
                    </button>
                  </div>

                  {/* Modal Body: Left Media Viewer + Right Context Details Card */}
                  <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
                    {/* Left: Photo / Video Stage + Navigation & Filmstrip */}
                    <div className="flex flex-col justify-between bg-carbon-950 p-4 lg:col-span-7">
                      <div className="relative flex min-h-[260px] sm:min-h-[340px] flex-1 items-center justify-center overflow-hidden rounded-xl border border-carbon-800 bg-black">
                        {activeItem.kind === "VIDEO" ? (
                          <video
                            key={activeItem.uri}
                            src={activeItem.uri}
                            controls
                            autoPlay
                            className="max-h-[48vh] w-full object-contain"
                          />
                        ) : (
                          <Image unoptimized fill
                            src={activeItem.uri}
                            alt={activeItem.defectName}
                            className="object-contain"
                          />
                        )}
                      </div>

                      {/* Dedicated Navigation Bar & Thumbnail Filmstrip */}
                      {totalItems > 1 && (
                        <div className="mt-3 space-y-2 border-t border-carbon-800 pt-3">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEvidenceModal((prev) =>
                                  prev
                                    ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length }
                                    : null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-carbon-700 bg-carbon-800 px-3 py-1.5 text-xs font-semibold text-ti-100 transition-colors hover:border-ember-500 hover:bg-ember-500 hover:text-black"
                            >
                              ← รายการก่อนหน้า
                            </button>
                            <span className="font-mono text-xs text-ti-400">
                              ไฟล์ที่ {evidenceModal.index + 1} จาก {totalItems} ({activeItem.kind === "VIDEO" ? "วิดีโอ" : "รูปภาพ"})
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEvidenceModal((prev) =>
                                  prev
                                    ? { ...prev, index: (prev.index + 1) % prev.items.length }
                                    : null
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-carbon-700 bg-carbon-800 px-3 py-1.5 text-xs font-semibold text-ti-100 transition-colors hover:border-ember-500 hover:bg-ember-500 hover:text-black"
                            >
                              รายการถัดไป →
                            </button>
                          </div>

                          <div className="flex items-center gap-2 overflow-x-auto pb-1">
                            {evidenceModal.items.map((thumb, idx) => (
                              <button
                                key={thumb.id}
                                type="button"
                                onClick={() => setEvidenceModal((prev) => (prev ? { ...prev, index: idx } : null))}
                                className={`group relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-all ${
                                  idx === evidenceModal.index
                                    ? "border-ember-500 ring-2 ring-ember-500/40"
                                    : "border-carbon-700 opacity-60 hover:opacity-100"
                                }`}
                              >
                                {thumb.kind === "VIDEO" ? (
                                  <div className="flex h-full w-full items-center justify-center bg-carbon-900 font-mono text-[10px] font-bold text-ember-400">
                                    ▶ VIDEO
                                  </div>
                                ) : (
                                  <Image unoptimized fill src={thumb.uri} alt={thumb.defectName} className="h-full w-full object-cover" />
                                )}
                                <span className="absolute bottom-0.5 right-0.5 rounded bg-black/80 px-1 font-mono text-[9px] text-ti-200">
                                  #{idx + 1}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right: Complete Inspection Context Card */}
                    <div className="flex flex-col justify-between space-y-4 border-t border-carbon-800 bg-carbon-900 p-5 text-xs lg:col-span-5 lg:border-l lg:border-t-0">
                      <div className="space-y-3.5">
                        {/* 1. Inspection Stage */}
                        <div className="rounded-xl border border-carbon-700 bg-carbon-800/60 p-3">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-ti-400">
                            1. ขั้นตอนการตรวจสอบ (Inspection Stage)
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-bold ${
                                activeItem.role === "QA"
                                  ? "bg-cyan-500/20 text-cyan-300"
                                  : (activeItem.roundNo ?? 1) > 1
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-ember-500/20 text-ember-400"
                              }`}
                            >
                              {formatStageLabel(activeItem.role, activeItem.roundNo)}
                            </span>
                            <span className="font-mono text-[11px] text-ti-300">
                              เครื่องลำดับที่ #{activeItem.cycleNo ?? 1}
                            </span>
                          </div>
                        </div>

                        {/* 2. Model & Serial Info */}
                        <div className="rounded-xl border border-carbon-700 bg-carbon-800/60 p-3 space-y-1.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-ti-400">
                            2. โมเดลและหมายเลขเครื่อง (Model & Serial)
                          </p>
                          <div className="grid grid-cols-2 gap-2 pt-0.5">
                            <div>
                              <span className="text-[11px] text-ti-400">รุ่นสินค้า (Model):</span>
                              <p className="font-mono text-sm font-bold text-ti-50">
                                {activeItem.modelCode ?? plan.modelCode}
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-ti-400">แบรนด์:</span>
                              <p className="font-medium text-ti-100">
                                {plan.brandName} ({plan.pumpType ?? "ทั่วไป"})
                              </p>
                            </div>
                            <div>
                              <span className="text-[11px] text-ti-400">Serial ปั๊ม:</span>
                              <p className="font-mono font-semibold text-ember-400">{activeItem.serialPump}</p>
                            </div>
                            <div>
                              <span className="text-[11px] text-ti-400">Serial มอเตอร์:</span>
                              <p className="font-mono text-ti-200">{activeItem.serialMotor ?? "-"}</p>
                            </div>
                          </div>
                        </div>

                        {/* 3 & 4: Checklist Topic + Defect OR Walkaround Angle Details */}
                        {activeItem.isUnitPhoto ? (
                          <div className="rounded-xl border border-pass/30 bg-pass/10 p-3 space-y-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-pass">
                              3. ประเภทหลักฐานและมุมกล้อง (Unit Delivery Photo)
                            </p>
                            <div>
                              <span className="text-[11px] text-ti-300">มุมกล้อง / คำอธิบายภาพ:</span>
                              <p className="text-sm font-bold text-ti-50">{activeItem.defectName}</p>
                            </div>
                            {activeItem.photoSlot && (
                              <div>
                                <span className="text-[11px] text-ti-300">ตำแหน่งภาพ (Slot):</span>
                                <p className="font-mono text-xs font-semibold text-pass">
                                  {activeItem.photoSlot}
                                </p>
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            {/* 3. Checklist Topic & Item */}
                            <div className="rounded-xl border border-carbon-700 bg-carbon-800/60 p-3 space-y-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-ti-400">
                                3. หัวข้อและรายการที่ตรวจ (Checklist Topic & Item)
                              </p>
                              <p className="text-sm font-semibold text-ti-50">
                                {formatTopicHeader(activeItem.itemSeq, activeItem.topicCode, activeItem.itemTitle)}
                              </p>
                              {activeItem.topicCode && (
                                <p className="font-mono text-[11px] text-ti-400">
                                  รหัสหัวข้ออ้างอิง: {activeItem.topicCode}
                                </p>
                              )}
                            </div>

                            {/* 4. Defect & Part Details */}
                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5">
                              <div className="flex items-center justify-between">
                                <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                                  4. อาการและจุดบกพร่องที่พบ (Defect & Part)
                                </p>
                                {activeItem.severity && (
                                  <span
                                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                                      activeItem.severity === "CRITICAL"
                                        ? "bg-red-500/30 text-red-200"
                                        : activeItem.severity === "MAJOR"
                                        ? "bg-amber-500/30 text-amber-200"
                                        : "bg-blue-500/30 text-blue-200"
                                    }`}
                                  >
                                    {activeItem.severity}
                                  </span>
                                )}
                              </div>
                              <div>
                                <span className="text-[11px] text-ti-300">อาการที่ตรวจพบ:</span>
                                <p className="text-sm font-bold text-amber-300">
                                  {activeItem.defectCode ? `${activeItem.defectCode} · ` : ""}
                                  {activeItem.defectName}
                                </p>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <span className="text-[11px] text-ti-300">จุด / รายการย่อย (Part):</span>
                                  <p className="font-semibold text-ti-50">{activeItem.part ?? "ไม่ระบุชิ้นส่วนย่อย"}</p>
                                </div>
                                <div>
                                  <span className="text-[11px] text-ti-300">การจัดการ (Disposition):</span>
                                  <p className="font-mono font-semibold text-ti-100">
                                    {activeItem.dispositionApplied ?? "REWORK"}
                                  </p>
                                </div>
                              </div>
                              {activeItem.itemRemark && (
                                <div className="border-t border-amber-500/20 pt-1.5">
                                  <span className="text-[11px] text-ti-300">หมายเหตุผู้ตรวจ:</span>
                                  <p className="italic text-ti-100">“{activeItem.itemRemark}”</p>
                                </div>
                              )}
                            </div>
                          </>
                        )}
                      </div>

                      {/* 5. Inspector & Timestamp Footer */}
                      <div className="flex items-center justify-between rounded-xl border border-carbon-700 bg-carbon-950/60 px-3.5 py-2.5 text-[11px] text-ti-300">
                        <div>
                          <span className="text-ti-400">5. ผู้บันทึกหลักฐาน: </span>
                          <span className="font-semibold text-ti-100">{activeItem.inspectorName}</span>
                        </div>
                        <div className="font-mono text-ti-400">
                          {new Date(activeItem.capturedAt).toLocaleString("th-TH")}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>,
              document.body
            );
          })()}

      {/* Defect Drill-down Modal (FR-RPT-04: Click count -> Serials + Photos across all rounds) */}
      {drilldownDefect && (() => {
        const needle = drilldownDefect.defectName.toLowerCase();
        const affectedSerials = new Set(
          inspectedUnits
            .filter((u) => u.defectsList?.toLowerCase().includes(needle))
            .map((u) => u.serialPump),
        );
        const drillUnits = inspectedUnits.filter(
          (u) => affectedSerials.has(u.serialPump) || u.defectsList?.toLowerCase().includes(needle),
        );
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="defect-drilldown-title"
            className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs print:hidden"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrilldownDefect(null);
            }}
          >
            <div className="app-panel w-full max-w-3xl max-h-[88dvh] overflow-y-auto rounded-panel border border-carbon-600 bg-carbon-900 p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3 border-b border-carbon-700 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-ember-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-ember-300">
                      {drilldownDefect.defectCode}
                    </span>
                    <span className="text-xs text-ti-400">
                      พบ {drilldownDefect.affectedUnitsCount} เครื่อง ({drilldownDefect.occurrenceRatePercent}%)
                    </span>
                  </div>
                  <h2 id="defect-drilldown-title" className="mt-1 text-base font-bold text-ti-50">
                    Drill-down รายเครื่อง: {drilldownDefect.defectName}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setDrilldownDefect(null)}
                  aria-label="ปิดหน้าต่าง Drill-down"
                  className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ti-400 hover:bg-carbon-800 hover:text-ti-50"
                >
                  ✕
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {details.loading && inspectedUnits.length === 0 ? (
                  <p className="py-8 text-center text-xs text-ti-400">กำลังโหลดข้อมูลรายเครื่องและรูปหลักฐาน…</p>
                ) : drillUnits.length === 0 ? (
                  <p className="py-8 text-center text-xs text-ti-400">
                    ไม่พบรายการ Serial ที่ผูกกับอาการนี้โดยตรง
                  </p>
                ) : (
                  drillUnits.map((unit) => {
                    const media = getMediaForUnit(unit);
                    return (
                      <div
                        key={unit.id}
                        className="space-y-2 rounded-control border border-carbon-700 bg-carbon-800/70 p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-ti-50">{unit.serialPump}</span>
                            <span className="rounded bg-carbon-900 px-1.5 py-0.5 font-mono text-[10px] text-ti-300">
                              {unit.role} · รอบ {unit.roundNo}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                unit.result === "PASS" ? "bg-pass/20 text-pass" : "bg-fail/20 text-fail"
                              }`}
                            >
                              {unit.result === "PASS" ? "PASS" : unit.failureDecision ?? "FAIL"}
                            </span>
                          </div>
                          <span className="text-[11px] text-ti-400">
                            ผู้ตรวจ: {unit.inspectorName}
                          </span>
                        </div>
                        {unit.defectsList && (
                          <p className="text-ti-300">
                            <span className="text-ti-500">อาการที่พบ: </span>
                            {unit.defectsList}
                          </p>
                        )}
                        {unit.fixNotes && (
                          <p className="text-pass">
                            <span className="text-ti-500">วิธีแก้ไข (Rework): </span>
                            {unit.fixNotes}
                          </p>
                        )}
                        {media.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {media.map((m, mIdx) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() =>
                                  setEvidenceModal({
                                    title: `หลักฐาน ${unit.serialPump} (${drilldownDefect.defectName})`,
                                    subtitle: `${formatStageLabel(unit.role, unit.roundNo)} · ผู้ตรวจ ${unit.inspectorName}`,
                                    items: media,
                                    index: mIdx,
                                  })
                                }
                                className="relative h-14 w-20 cursor-pointer overflow-hidden rounded-lg border border-carbon-600 bg-carbon-950 transition hover:border-ember-500"
                              >
                                {m.kind === "VIDEO" ? (
                                  <span className="flex h-full w-full items-center justify-center font-mono text-[10px] font-bold text-ember-400">
                                    ▶ VIDEO
                                  </span>
                                ) : (
                                  <Image unoptimized fill src={m.uri} alt={m.defectName} className="object-cover" />
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Send Single Report by Email Modal */}
      {emailModalOpen && (
        <SendReportEmailModal
          initialShowCorrections={showCorrections}
          targets={[
            {
              id: plan.id,
              planNo: plan.planNo,
              modelCode: plan.modelCode,
              docLabel: `${plan.docType} ${plan.docNo}`,
            },
          ]}
          onClose={() => setEmailModalOpen(false)}
        />
      )}
    </div>
  );
}

const correctionDate = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short",
});

function QcCorrectionHistory({ entries }: { entries: readonly ReportQcCorrection[] }) {
  return <section className="mt-6 space-y-2 text-xs">
    <h2 className="font-bold">เหตุผลการแก้ไขผลตรวจและคำสั่ง Admin</h2>
    {entries.length ? <ul className="divide-y divide-current/20">
      {entries.map((row) => <li key={row.id} className="break-inside-avoid py-2">
        <p className="font-semibold">
          {row.serialPump} · รอบ {row.roundNo} · {row.itemTitle}
          {row.decisionLabel ? ` · [${row.decisionLabel}]` : ""}
        </p>
        <p>
          {row.actor} · {correctionDate.format(new Date(row.at))}
          {row.assignedInspectorName ? ` · มอบหมาย QC: ${row.assignedInspectorName}` : ""}
        </p>
        <p className="whitespace-pre-wrap break-words">{row.reason}</p>
      </li>)}
    </ul> : <p>ไม่มีประวัติการแก้ไขผลตรวจ</p>}
  </section>;
}
