"use client";

import { MailIcon } from "@/components/ui/MailIcon";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppBack } from "@/components/ui/AppBack";
import { LoadError } from "@/components/feedback/LoadError";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { SendReportEmailModal, type EmailReportTarget } from "@/components/reports/SendReportEmailModal";
import { useApiRead } from "@/lib/api/client";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import { MAX_EMAIL_PLANS } from "@/lib/reports/email";
import { getReportSlaState, REPORT_SLA_DAYS } from "@/lib/reports/metrics";
import type { ReportsFilterOptions, ReportsListItem, ReportsListResponse } from "@/lib/reports/types";

type TabFilter = "ALL" | "COMPLETED" | "QA" | "QC";

function statusBadgeClass(status: string): string {
  switch (status) {
    case "COMPLETED":
      return "bg-pass/20 text-pass border border-pass/30";
    case "QA_PENDING":
    case "QA_IN_PROGRESS":
    case "REPORT_REVIEW":
      return "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30";
    case "ASSIGNED":
    case "QC_IN_PROGRESS":
    case "QC_REVIEW":
      return "bg-amber-500/20 text-amber-300 border border-amber-500/30";
    case "ON_HOLD":
    case "QA_LOT_REJECTED":
      return "bg-fail/20 text-fail border border-fail/30";
    case "CANCELLED":
      return "bg-carbon-800 text-ti-500 border border-carbon-700 line-through";
    default:
      return "bg-carbon-700/80 text-ti-300 border border-carbon-600";
  }
}

function SlaAgeBadge({ status, ageDays }: { status: string; ageDays: number }) {
  const days = Math.max(0, Math.trunc(ageDays));
  const sla = getReportSlaState(status, days);

  if (sla === "done") {
    return status === "CANCELLED" ? (
      <span className="whitespace-nowrap text-[11px] text-ti-500">—</span>
    ) : (
      <span className="inline-flex items-center whitespace-nowrap rounded-full border border-pass/30 bg-pass/10 px-2 py-0.5 text-[11px] font-medium text-pass">
        ปิดงานแล้ว
      </span>
    );
  }

  if (sla === "overdue") {
    return (
      <span
        title={`เกิน SLA อนุมัติรายงาน ${REPORT_SLA_DAYS} วัน (ค้างแล้ว ${days} วัน)`}
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-fail/50 bg-fail/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fail"
      >
        <span aria-hidden="true">!</span>
        <span>เกิน SLA · {days} วัน</span>
      </span>
    );
  }

  if (sla === "warning") {
    return (
      <span
        title={`ใกล้ครบ SLA อนุมัติรายงาน ${REPORT_SLA_DAYS} วัน`}
        className="inline-flex items-center whitespace-nowrap rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-400"
      >
        ค้าง {days}/{REPORT_SLA_DAYS} วัน
      </span>
    );
  }

  return (
    <span className="whitespace-nowrap font-mono text-[11px] text-ti-400">
      {days === 0 ? "วันนี้" : `ค้าง ${days} วัน`}
    </span>
  );
}

function MatchedSerialBadges({ serials }: { serials?: string[] }) {
  if (!serials || serials.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {serials.map((serial) => (
        <span
          key={serial}
          className="inline-flex items-center rounded border border-ember-500/35 bg-ember-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-ember-400"
        >
          SN: {serial}
        </span>
      ))}
    </div>
  );
}

function planReportHref(planId: number, showCorrections: boolean) {
  return `/plans/${planId}/report${showCorrections ? "?showCorrections=1" : ""}`;
}

function ReportMobileCard({
  rep,
  href,
  selected,
  onToggleSelect,
}: {
  rep: ReportsListItem;
  href: string;
  selected: boolean;
  onToggleSelect: (rep: ReportsListItem) => void;
}) {
  return (
    <div
      className={`app-panel space-y-3 rounded-panel border p-4 transition ${
        selected ? "border-ember-500/70 bg-ember-500/10" : "border-carbon-700 bg-carbon-800/90"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(rep)}
            aria-label={`เลือกรายงาน ${rep.planNo}`}
            className="mt-1 size-4 shrink-0 cursor-pointer accent-ember-500"
          />
          <div className="min-w-0">
            <Link href={href} className="font-mono text-sm font-bold text-ember-400 hover:underline">
              {rep.planNo}
            </Link>
            <p className="text-[11px] text-ti-400">
              {new Date(rep.createdAt).toLocaleDateString("th-TH", {
                day: "numeric",
                month: "short",
                year: "2-digit",
              })}
              {" · "}
              {rep.docType} {rep.docNo}
            </p>
            <MatchedSerialBadges serials={rep.matchedSerials} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(rep.status)}`}
          >
            {planStatusLabel(rep.status as PlanStatus)}
          </span>
          {(rep.adminEditingCount ?? 0) > 0 && (
            <span className="inline-block whitespace-nowrap rounded-full border border-ember-500/60 bg-ember-500/20 px-2 py-0.5 text-[10px] font-semibold text-ember-300 animate-pulse">
              กำลังแก้ไขโดย Admin ({rep.adminEditingCount})
            </span>
          )}
          {(rep.adminReworkCount ?? 0) > 0 && (
            <span className="inline-block whitespace-nowrap rounded-full border border-fail/60 bg-fail/20 px-2 py-0.5 text-[10px] font-semibold text-fail">
              รอตรวจซ้ำ Rework (คำสั่ง Admin)
            </span>
          )}
          <SlaAgeBadge status={rep.status} ageDays={rep.ageDays} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-control bg-carbon-900/50 p-2.5 text-xs">
        <div className="min-w-0">
          <span className="block text-[10px] text-ti-500">รุ่นสินค้า</span>
          <span className="font-mono font-semibold text-ti-100">{rep.modelCode}</span>
          <span className="block truncate text-[11px] text-ti-400">
            {rep.brandName} · {rep.pumpType ?? "ทั่วไป"}
          </span>
        </div>
        <div className="min-w-0">
          <span className="block text-[10px] text-ti-500">ผู้จำหน่าย</span>
          <span className="block truncate text-ti-200">{rep.vendorName ?? "ในประเทศ"}</span>
          <span className="block font-mono text-[11px] text-ti-400">ล็อต {rep.lotQty} เครื่อง</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-700/60 pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
          <span className="text-ti-200">
            QC <strong className="text-ti-50">{rep.qcDoneTotal}/{rep.qcRequired}</strong>
          </span>
          <span className="text-cyan-300">
            QA <strong>{rep.qaDoneTotal}/{rep.qaRequired}</strong>
          </span>
          {rep.defectsCount > 0 ? (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-300">
              {rep.defectsCount} อาการ
            </span>
          ) : (
            <span className="text-pass">0 อาการ</span>
          )}
        </div>
        <Link
          href={href}
          className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-ember-500/35 bg-ember-500/10 px-3 text-xs font-medium text-ember-400 transition-colors hover:bg-ember-500 hover:text-black"
        >
          <span>เปิดดูรายงาน</span>
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}

const controlClass =
  "h-10 w-full rounded-control border border-carbon-700 bg-carbon-900 px-3 text-xs text-ti-100 placeholder-ti-500 focus:border-ember-500 focus:outline-none";

export function ReportsListView() {
  const [activeTab, setActiveTab] = useState<TabFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [modelId, setModelId] = useState("");
  const [pumpTypeId, setPumpTypeId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<number, EmailReportTarget>>({});
  const [showCorrections, setShowCorrections] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [cachedOptions, setCachedOptions] = useState<ReportsFilterOptions>({
    vendors: [],
    models: [],
    pumpTypes: [],
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQ(searchQuery.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const queryString = useMemo(() => {
    const queryParams = new URLSearchParams();
    if (activeTab !== "ALL") queryParams.set("status", activeTab);
    if (debouncedQ) queryParams.set("q", debouncedQ);
    if (vendorId) queryParams.set("vendorId", vendorId);
    if (modelId) queryParams.set("modelId", modelId);
    if (pumpTypeId) queryParams.set("pumpTypeId", pumpTypeId);
    if (dateFrom) queryParams.set("dateFrom", dateFrom);
    if (dateTo) queryParams.set("dateTo", dateTo);
    if (overdueOnly) queryParams.set("overdue", "1");
    return queryParams.toString();
  }, [activeTab, debouncedQ, vendorId, modelId, pumpTypeId, dateFrom, dateTo, overdueOnly]);

  const url = `/api/reports${queryString ? `?${queryString}` : ""}`;
  const exportParams = new URLSearchParams(queryString);
  if (showCorrections) exportParams.set("showCorrections", "1");
  const exportUrl = `/api/reports/export?${exportParams}`;

  const { data, loading, error, reload } = useApiRead<ReportsListResponse>(url);

  const selectedTargets = Object.values(selectedMap);
  const visibleReports = data?.reports ?? [];
  const allVisibleSelected =
    visibleReports.length > 0 && visibleReports.every((r) => Boolean(selectedMap[r.id]));

  function toggleSelect(rep: ReportsListItem) {
    setSelectedMap((prev) => {
      if (prev[rep.id]) {
        const next = { ...prev };
        delete next[rep.id];
        return next;
      }
      if (Object.keys(prev).length >= MAX_EMAIL_PLANS) return prev;
      return {
        ...prev,
        [rep.id]: {
          id: rep.id,
          planNo: rep.planNo,
          modelCode: rep.modelCode,
          docLabel: `${rep.docType} ${rep.docNo}`,
        },
      };
    });
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      setSelectedMap((prev) => {
        const next = { ...prev };
        for (const r of visibleReports) delete next[r.id];
        return next;
      });
    } else {
      setSelectedMap((prev) => {
        const next = { ...prev };
        for (const r of visibleReports) {
          if (Object.keys(next).length >= MAX_EMAIL_PLANS) break;
          next[r.id] = {
            id: r.id,
            planNo: r.planNo,
            modelCode: r.modelCode,
            docLabel: `${r.docType} ${r.docNo}`,
          };
        }
        return next;
      });
    }
  }

  if (data?.options && data.options !== cachedOptions) {
    setCachedOptions(data.options);
  }
  const options = data?.options ?? cachedOptions;

  const advancedFilterCount =
    (vendorId ? 1 : 0) +
    (modelId ? 1 : 0) +
    (pumpTypeId ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0);

  const hasAnyFilter =
    activeTab !== "ALL" ||
    Boolean(searchQuery.trim()) ||
    overdueOnly ||
    advancedFilterCount > 0;

  function resetAllFilters() {
    setActiveTab("ALL");
    setSearchQuery("");
    setDebouncedQ("");
    setVendorId("");
    setModelId("");
    setPumpTypeId("");
    setDateFrom("");
    setDateTo("");
    setOverdueOnly(false);
  }

  const { collapse: collapseIsland } = useDynamicIslandActions();
  const overdueCount = data?.counts.overdue ?? 0;
  const reportIslandFilterCount =
    (activeTab !== "ALL" ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0) +
    (overdueOnly ? 1 : 0) +
    advancedFilterCount;

  return (
    <div className="report-official-document font-sarabun min-w-0 w-full space-y-5 p-4 pb-12 sm:p-6">
      <PageIsland
        back={{ href: "/home", label: "หน้าหลัก" }}
        title="รายงานผลการตรวจ"
        statusBadge={
          overdueCount > 0
            ? { label: `เกิน SLA ${overdueCount}`, tone: "danger", pulse: true }
            : data
              ? { label: `${data.total.toLocaleString("th-TH")} รายการ`, tone: "info" }
              : undefined
        }
        hideExpandButton
        activeFilterCount={reportIslandFilterCount}
        secondaryAction={
          visibleReports.length > 0
            ? {
                label: selectedTargets.length > 0 ? `ส่งเมล (${selectedTargets.length})` : "ส่งเมล",
                shortLabel: selectedTargets.length > 0 ? `เมล (${selectedTargets.length})` : "เมล",
                icon: "mail",
                onClick: () => {
                  collapseIsland();
                  if (selectedTargets.length === 0) {
                    toggleSelectAllVisible();
                  } else {
                    setEmailModalOpen(true);
                  }
                },
              }
            : undefined
        }
        primaryAction={{
          label: "Export Excel",
          shortLabel: "Excel",
          href: exportUrl,
          download: true,
          icon: "none",
        }}
        expandedContent={
          <div className="space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: `ทั้งหมด (${data?.counts.all ?? 0})` },
                  { id: "COMPLETED", label: `✓ เสร็จสิ้น (${data?.counts.completed ?? 0})` },
                  { id: "QA", label: `คิว QA (${data?.counts.qaPending ?? 0})` },
                  { id: "QC", label: `กำลังตรวจ QC (${data?.counts.qcInProgress ?? 0})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    setOverdueOnly(false);
                  }}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    activeTab === tab.id && !overdueOnly
                      ? "bg-ember-500 font-semibold text-white"
                      : "border border-carbon-700/60 bg-carbon-900/45 text-ti-200 hover:bg-carbon-700/40"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setOverdueOnly((prev) => !prev)}
                className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  overdueOnly
                    ? "bg-fail text-white"
                    : "border border-fail/40 bg-fail/10 text-fail hover:bg-fail/20"
                }`}
              >
                ! เกิน SLA ({overdueCount})
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาเลขแผน, Serial ปั๊ม, รุ่น, Invoice/PO…"
                className="h-9 min-w-0 flex-1 rounded-full border border-carbon-700 bg-carbon-900/70 px-3 text-xs text-ti-100 placeholder:text-ti-500"
              />
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={() => {
                    resetAllFilters();
                    collapseIsland();
                  }}
                  className="h-9 shrink-0 cursor-pointer rounded-full border border-carbon-700 px-3 text-[11px] font-medium text-ti-300 hover:border-ember-500/50 hover:text-ember-500"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>
        }
      />

      <AppBack href="/home">กลับหน้าหลัก</AppBack>

      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ember-400">
              Quality Assurance Reports
            </span>
            <span className="rounded bg-carbon-800 px-1.5 py-0.5 text-[10px] font-semibold text-ti-300">
              SLA อนุมัติ {REPORT_SLA_DAYS} วัน
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-ti-50">
            รายงานผลการตรวจสอบคุณภาพ (Quality Inspection Reports)
          </h1>
          <p className="text-sm text-ti-400">
            ศูนย์รวมรายงานผลการตรวจรับรองคุณภาพระดับล็อต ค้นหาด้วย Serial ปั๊ม กรองตามผู้จำหน่าย/รุ่น/วันที่ และติดตามอายุค้าง SLA
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={visibleReports.length === 0}
            onClick={() => {
              if (selectedTargets.length === 0) {
                toggleSelectAllVisible();
              } else {
                setEmailModalOpen(true);
              }
            }}
            className="app-mail-action inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-control px-3.5 text-xs font-semibold shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
          >
            <MailIcon />
            <span>
              {selectedTargets.length > 0
                ? `ส่งอีเมล (${selectedTargets.length} รายการ)`
                : "เลือกส่งอีเมลหลายรายการ"}
            </span>
          </button>
          <a
            href={exportUrl}
            download
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-control border border-pass/50 bg-pass/15 px-3.5 text-xs font-semibold text-pass transition-colors hover:bg-pass hover:text-black sm:text-sm"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V4" />
            </svg>
            <span>Export Excel (.xlsx)</span>
          </a>
        </div>
      </header>

      {/* KPI Summary Cards */}
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => {
              setActiveTab("ALL");
              setOverdueOnly(false);
            }}
            className={`app-panel cursor-pointer rounded-panel border p-4 text-left transition ${
              activeTab === "ALL" && !overdueOnly
                ? "border-ember-500/60 bg-carbon-800 ring-1 ring-ember-500/30"
                : "border-carbon-700 bg-carbon-800 hover:border-carbon-600"
            }`}
          >
            <p className="text-xs text-ti-400">รายงานทั้งหมด</p>
            <p className="font-mono text-2xl font-bold text-ti-50">{data.counts.all}</p>
            <p className="text-[11px] text-ti-500">ทุกล็อตที่เปิดตรวจ</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("COMPLETED");
              setOverdueOnly(false);
            }}
            className={`app-panel cursor-pointer rounded-panel border p-4 text-left transition ${
              activeTab === "COMPLETED" && !overdueOnly
                ? "border-pass/60 bg-pass/15 ring-1 ring-pass/30"
                : "border-pass/30 bg-pass/10 hover:border-pass/50"
            }`}
          >
            <p className="text-xs text-pass">อนุมัติเสร็จสิ้น</p>
            <p className="font-mono text-2xl font-bold text-pass">{data.counts.completed}</p>
            <p className="text-[11px] text-pass/75">ผ่านเกณฑ์ QC &amp; QA</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("QA");
              setOverdueOnly(false);
            }}
            className={`app-panel cursor-pointer rounded-panel border p-4 text-left transition ${
              activeTab === "QA" && !overdueOnly
                ? "border-cyan-500/60 bg-cyan-500/15 ring-1 ring-cyan-500/30"
                : "border-cyan-500/30 bg-cyan-500/10 hover:border-cyan-500/50"
            }`}
          >
            <p className="text-xs text-cyan-300">รอคิว QA / อนุมัติ</p>
            <p className="font-mono text-2xl font-bold text-cyan-300">{data.counts.qaPending}</p>
            <p className="text-[11px] text-cyan-400/75">ผ่าน QC แล้ว รอ AQL</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("QC");
              setOverdueOnly(false);
            }}
            className={`app-panel cursor-pointer rounded-panel border p-4 text-left transition ${
              activeTab === "QC" && !overdueOnly
                ? "border-amber-500/60 bg-amber-500/15 ring-1 ring-amber-500/30"
                : "border-amber-500/30 bg-amber-500/10 hover:border-amber-500/50"
            }`}
          >
            <p className="text-xs text-amber-400">กำลังตรวจ QC</p>
            <p className="font-mono text-2xl font-bold text-amber-400">{data.counts.qcInProgress}</p>
            <p className="text-[11px] text-amber-400/75">อยู่ระหว่างการตรวจสอบ</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setOverdueOnly((prev) => !prev);
              if (activeTab === "COMPLETED") setActiveTab("ALL");
            }}
            className={`app-panel col-span-2 cursor-pointer rounded-panel border p-4 text-left transition sm:col-span-1 ${
              overdueOnly
                ? "border-fail/70 bg-fail/15 ring-1 ring-fail/40"
                : data.counts.overdue > 0
                  ? "border-fail/40 bg-fail/10 hover:border-fail/60"
                  : "border-carbon-700 bg-carbon-800 hover:border-carbon-600"
            }`}
          >
            <p className={`text-xs ${data.counts.overdue > 0 ? "text-fail" : "text-ti-400"}`}>
              ค้างเกิน SLA (&gt;{REPORT_SLA_DAYS} วัน)
            </p>
            <p className={`font-mono text-2xl font-bold ${data.counts.overdue > 0 ? "text-fail" : "text-ti-200"}`}>
              {data.counts.overdue}
            </p>
            <p className={`text-[11px] ${data.counts.overdue > 0 ? "text-fail/80" : "text-ti-500"}`}>
              {data.counts.overdue > 0 ? "กดเพื่อดูรายการค้าง" : "ไม่มีรายงานค้างเกินกำหนด"}
            </p>
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <section aria-label="ค้นหาและกรองรายงาน" className="app-panel space-y-3 rounded-panel border border-carbon-700 bg-carbon-800/80 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <nav aria-label="กรองตามสถานะ" className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("ALL")}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "ALL"
                  ? "bg-ember-500 font-semibold text-black"
                  : "bg-carbon-900/70 text-ti-300 hover:bg-carbon-700 hover:text-ti-100"
              }`}
            >
              ทั้งหมด ({data?.counts.all ?? 0})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("COMPLETED");
                setOverdueOnly(false);
              }}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "COMPLETED"
                  ? "bg-pass font-semibold text-black"
                  : "bg-carbon-900/70 text-ti-300 hover:bg-carbon-700 hover:text-ti-100"
              }`}
            >
              ✓ เสร็จสิ้น ({data?.counts.completed ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("QA")}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "QA"
                  ? "bg-cyan-500 font-semibold text-black"
                  : "bg-carbon-900/70 text-ti-300 hover:bg-carbon-700 hover:text-ti-100"
              }`}
            >
              คิว QA ({data?.counts.qaPending ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("QC")}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "QC"
                  ? "bg-amber-500 font-semibold text-black"
                  : "bg-carbon-900/70 text-ti-300 hover:bg-carbon-700 hover:text-ti-100"
              }`}
            >
              กำลังตรวจ QC ({data?.counts.qcInProgress ?? 0})
            </button>
            <button
              type="button"
              onClick={() => {
                setOverdueOnly((prev) => !prev);
                if (activeTab === "COMPLETED") setActiveTab("ALL");
              }}
              aria-pressed={overdueOnly}
              className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                overdueOnly
                  ? "border-fail bg-fail text-white font-semibold"
                  : "border-fail/40 bg-fail/10 text-fail hover:bg-fail/20"
              }`}
            >
              ! เกิน SLA ({data?.counts.overdue ?? 0})
            </button>
          </nav>

          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            <div className="relative min-w-[220px] flex-1 lg:w-72">
              <input
                type="search"
                aria-label="ค้นหารายงานและ Serial ปั๊ม"
                placeholder="ค้นหาเลขแผน, Invoice/PO, รุ่น, Serial ปั๊ม..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={controlClass}
              />
            </div>

            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-control border px-3 text-xs font-medium transition-colors ${
                filtersOpen || advancedFilterCount > 0
                  ? "border-ember-500/60 bg-ember-500/15 text-ember-400"
                  : "border-carbon-700 bg-carbon-900 text-ti-200 hover:border-carbon-600"
              }`}
            >
              <span>ตัวกรอง</span>
              {advancedFilterCount > 0 && (
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-ember-500 font-mono text-[10px] font-bold text-black">
                  {advancedFilterCount}
                </span>
              )}
              <span aria-hidden="true">{filtersOpen ? "▲" : "▼"}</span>
            </button>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="h-10 shrink-0 rounded-control border border-carbon-700 px-3 text-xs text-ti-400 transition-colors hover:border-carbon-600 hover:text-ti-100"
              >
                ล้างทั้งหมด
              </button>
            )}
          </div>
        </div>

        {/* Advanced Filter Grid (Vendor, Model, Pump Type, Date Range) */}
        {(filtersOpen || advancedFilterCount > 0) && (
          <div className="grid grid-cols-1 gap-3 border-t border-carbon-700/70 pt-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ti-400">ผู้จำหน่าย (Vendor)</span>
              <select
                aria-label="กรองตามผู้จำหน่าย"
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className={controlClass}
              >
                <option value="">ทั้งหมด ({options.vendors.length})</option>
                {options.vendors.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ti-400">รุ่นสินค้า (Model)</span>
              <select
                aria-label="กรองตามรุ่นสินค้า"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className={controlClass}
              >
                <option value="">ทั้งหมด ({options.models.length})</option>
                {options.models.map((m) => (
                  <option key={m.id} value={String(m.id)}>
                    {m.code} · {m.brandName}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ti-400">ประเภทปั๊ม</span>
              <select
                aria-label="กรองตามประเภทปั๊ม"
                value={pumpTypeId}
                onChange={(e) => setPumpTypeId(e.target.value)}
                className={controlClass}
              >
                <option value="">ทั้งหมด ({options.pumpTypes.length})</option>
                {options.pumpTypes.map((pt) => (
                  <option key={pt.id} value={String(pt.id)}>
                    {pt.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ti-400">ตั้งแต่วันที่เปิดแผน</span>
              <input
                type="date"
                aria-label="ตั้งแต่วันที่เปิดแผน"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => setDateFrom(e.target.value)}
                className={controlClass}
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-ti-400">ถึงวันที่เปิดแผน</span>
              <input
                type="date"
                aria-label="ถึงวันที่เปิดแผน"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => setDateTo(e.target.value)}
                className={controlClass}
              />
            </label>
          </div>
        )}
      </section>

      {/* Active Result Summary */}
      {data && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ti-400">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              แสดง <strong className="font-mono text-ti-100">{data.reports.length}</strong> รายการ
              {debouncedQ ? (
                <>
                  {" "}
                  สำหรับคำค้น <span className="wrap-anywhere font-mono text-ember-400">&quot;{debouncedQ}&quot;</span>
                </>
              ) : null}
            </span>
            {overdueOnly && (
              <span className="text-fail">กำลังแสดงเฉพาะรายงานที่ยังไม่อนุมัติเกิน {REPORT_SLA_DAYS} วัน</span>
            )}
          </div>
          <label className="ml-auto inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-control border border-carbon-700 bg-carbon-800/80 px-3 py-1.5 font-medium text-ti-200 hover:border-ember-500/50">
            <input
              type="checkbox"
              checked={showCorrections}
              onChange={(event) => setShowCorrections(event.target.checked)}
              className="size-4 shrink-0 cursor-pointer accent-ember-500"
            />
            รวมเหตุผลการแก้ไขในรายงาน ไฟล์ และอีเมล
          </label>
        </div>
      )}

      {/* Content Table / Mobile Cards */}
      {error ? (
        <LoadError message={error} onRetry={reload} />
      ) : !data || loading ? (
        <div role="status" aria-label="กำลังโหลดรายการรายงาน" className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-panel border border-carbon-700 bg-carbon-800" />
          ))}
        </div>
      ) : data.reports.length === 0 ? (
        <div className="space-y-3 rounded-panel border border-carbon-700 bg-carbon-800/40 p-12 text-center text-sm text-ti-400">
          <p>ไม่พบรายงานที่ตรงกับเงื่อนไขการค้นหา</p>
          {hasAnyFilter && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex h-9 items-center rounded-control border border-carbon-600 px-3.5 text-xs font-medium text-ti-200 hover:border-ember-500 hover:text-ember-400"
            >
              ล้างตัวกรองทั้งหมด
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {data.reports.map((rep) => (
              <ReportMobileCard
                key={rep.id}
                rep={rep}
                href={planReportHref(rep.id, showCorrections)}
                selected={Boolean(selectedMap[rep.id])}
                onToggleSelect={toggleSelect}
              />
            ))}
          </div>

          {/* Desktop Table */}
          <div className="app-panel hidden overflow-x-auto rounded-panel border border-carbon-700 bg-carbon-800/90 shadow md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-carbon-700 bg-carbon-900/60 text-ti-300">
                <tr>
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="เลือกรายงานทั้งหมดในหน้านี้"
                      className="size-4 cursor-pointer accent-ember-500"
                    />
                  </th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">เลขที่แผน / วันที่</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">เอกสาร / ผู้จำหน่าย</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">รุ่นสินค้า (Model)</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-center font-medium">ล็อต</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-center font-medium">ตรวจ QC</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-center font-medium">สุ่ม QA</th>
                  <th className="whitespace-nowrap px-2.5 py-3 text-center font-medium">Defect</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">อายุ / SLA</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">สถานะ</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right font-medium">รายงาน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-carbon-700/60">
                {data.reports.map((rep) => (
                  <tr
                    key={rep.id}
                    className={`transition-colors hover:bg-carbon-700/40 ${
                      selectedMap[rep.id] ? "bg-ember-500/10" : ""
                    }`}
                  >
                    <td className="px-3 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedMap[rep.id])}
                        onChange={() => toggleSelect(rep)}
                        aria-label={`เลือกรายงาน ${rep.planNo}`}
                        className="size-4 cursor-pointer accent-ember-500"
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <Link href={planReportHref(rep.id, showCorrections)} className="font-mono font-bold text-ember-400 hover:underline">
                        {rep.planNo}
                      </Link>
                      <p className="text-[11px] text-ti-400">
                        {new Date(rep.createdAt).toLocaleDateString("th-TH", {
                          day: "numeric",
                          month: "short",
                          year: "2-digit",
                        })}
                      </p>
                      <MatchedSerialBadges serials={rep.matchedSerials} />
                    </td>

                    <td className="px-3 py-3">
                      <p className="whitespace-nowrap font-mono text-ti-200">
                        {rep.docType} {rep.docNo}
                      </p>
                      <p className="max-w-[170px] truncate text-[11px] text-ti-400" title={rep.vendorName ?? "ในประเทศ"}>
                        {rep.vendorName ?? "ในประเทศ"}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3">
                      <p className="font-mono font-semibold text-ti-100">{rep.modelCode}</p>
                      <p className="text-[11px] text-ti-400">
                        {rep.brandName} · {rep.pumpType ?? "ทั่วไป"}
                      </p>
                    </td>

                    <td className="whitespace-nowrap px-2.5 py-3 text-center font-mono font-semibold text-ti-200">
                      {rep.lotQty}
                    </td>

                    <td className="whitespace-nowrap px-2.5 py-3 text-center">
                      <span className="font-mono text-ti-100">
                        {rep.qcDoneTotal}/{rep.qcRequired}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-2.5 py-3 text-center">
                      <span className="font-mono text-cyan-300">
                        {rep.qaDoneTotal}/{rep.qaRequired}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-2.5 py-3 text-center">
                      {rep.defectsCount > 0 ? (
                        <span className="inline-block whitespace-nowrap rounded bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                          {rep.defectsCount} อาการ
                        </span>
                      ) : (
                        <span className="whitespace-nowrap text-[11px] text-pass">0 อาการ</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-3">
                      <SlaAgeBadge status={rep.status} ageDays={rep.ageDays} />
                    </td>

                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(
                            rep.status
                          )}`}
                        >
                          {planStatusLabel(rep.status as PlanStatus)}
                        </span>
                        {(rep.adminEditingCount ?? 0) > 0 && (
                          <span className="inline-block whitespace-nowrap rounded-full border border-ember-500/60 bg-ember-500/20 px-2 py-0.5 text-[10px] font-semibold text-ember-300 animate-pulse">
                            กำลังแก้ไขโดย Admin ({rep.adminEditingCount})
                          </span>
                        )}
                        {(rep.adminReworkCount ?? 0) > 0 && (
                          <span className="inline-block whitespace-nowrap rounded-full border border-fail/60 bg-fail/20 px-2 py-0.5 text-[10px] font-semibold text-fail">
                            รอตรวจซ้ำ Rework (คำสั่ง Admin)
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <Link
                        href={planReportHref(rep.id, showCorrections)}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-ember-500/30 bg-ember-500/10 px-2.5 py-1.5 text-xs font-medium text-ember-400 transition-colors hover:bg-ember-500 hover:text-black"
                      >
                        <span>เปิดดูรายงาน</span>
                        <span>→</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {emailModalOpen && selectedTargets.length > 0 && (
        <SendReportEmailModal
          initialShowCorrections={showCorrections}
          targets={selectedTargets}
          onRemoveTarget={(planId) =>
            setSelectedMap((prev) => {
              const next = { ...prev };
              delete next[planId];
              return next;
            })
          }
          onClose={() => setEmailModalOpen(false)}
          onSent={() => setSelectedMap({})}
        />
      )}
    </div>
  );
}
