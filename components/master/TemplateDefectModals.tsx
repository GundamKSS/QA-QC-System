"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LoadError } from "@/components/feedback/LoadError";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { invalidateApiReads } from "@/lib/api/invalidate";
import type { ChecklistPreview } from "@/lib/master/checklists";
import { useApiRead } from "@/lib/api/client";
import { BRAND_SEVERITIES, type BrandSeverity } from "@/lib/inspections/types";
import {
  BRAND_SEVERITY_LABELS,
  TEMPLATE_ROLE_LABELS,
  type ChecklistItemDefectDetail,
  type ChecklistItemDefectInput,
  type MasterDefectCatalogItem,
} from "@/lib/master/model-checklist-types";

/**
 * Renders a modal dialog directly under `document.body` so `.app-page-area` entrance animations
 * and `.master-page` container containment never trap `position: fixed` off-screen.
 */
export function ModalPortal({
  ariaLabelledBy,
  onBackdropClick,
  softBackdrop,
  children,
}: {
  ariaLabelledBy?: string;
  onBackdropClick?: () => void;
  softBackdrop?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const content = (
    <dialog
      ref={dialog}
      className={`app-theme-sand !bg-none fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none items-center justify-center overflow-y-auto p-4 sm:p-6 open:flex backdrop-blur-xs ${softBackdrop ? "bg-[#15271f]/20 backdrop:bg-transparent" : "bg-[#15271f]/55"}`}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onBackdropClick?.(); }}
      aria-labelledby={ariaLabelledBy}
      onClick={onBackdropClick}
    >
      <div
        className="flex w-full items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </dialog>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}

export function severityBadgeClass(sev: BrandSeverity): string {
  switch (sev) {
    case "CRITICAL":
      return "border-fail/50 bg-fail/15 text-fail";
    case "MAJOR":
      return "border-amber-500/50 bg-amber-500/15 text-amber-300";
    case "MINOR":
      return "border-carbon-600 bg-carbon-800 text-ti-200";
    case "NA":
      return "border-carbon-700 bg-carbon-900/70 text-ti-500 line-through";
  }
}

/** Compact badges summarizing PUMA/Other severity, concession, and required measured value. */
export function DefectMetaBadges({ defect }: { defect: MasterDefectCatalogItem }) {
  const sameSev = defect.severityPuma === defect.severityOther;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
      {sameSev ? (
        <span className={`rounded border px-1.5 py-0.5 font-semibold ${severityBadgeClass(defect.severityPuma)}`}>
          {BRAND_SEVERITY_LABELS[defect.severityPuma]}
        </span>
      ) : (
        <>
          <span className={`rounded border px-1.5 py-0.5 font-semibold ${severityBadgeClass(defect.severityPuma)}`}>
            PUMA: {BRAND_SEVERITY_LABELS[defect.severityPuma]}
          </span>
          <span className={`rounded border px-1.5 py-0.5 font-semibold ${severityBadgeClass(defect.severityOther)}`}>
            Other: {BRAND_SEVERITY_LABELS[defect.severityOther]}
          </span>
        </>
      )}
      {defect.isConcession && (
        <span className="rounded border border-pass/40 bg-pass/15 px-1.5 py-0.5 font-semibold text-pass">
          เคสอนุโลม
        </span>
      )}
      {defect.requiresValue && (
        <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-cyan-300">
          ใส่ค่า{defect.valueHint ? `: ${defect.valueHint}` : ""}
        </span>
      )}
    </div>
  );
}

/**
 * Modal for "+ Defect" button inside each Template Builder step card.
 * Lets admin search & multi-select Master Defects to bind to a specific checklist topic.
 */
export function TopicDefectPickerModal({
  stepNumber,
  stepTitle,
  catalog,
  selectedDefects,
  onConfirm,
  onClose,
}: {
  stepNumber: number;
  stepTitle: string;
  catalog: readonly MasterDefectCatalogItem[];
  selectedDefects: readonly ChecklistItemDefectInput[];
  onConfirm: (next: ChecklistItemDefectInput[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "selected" | "value" | "concession">("all");
  const [pickedIds, setPickedIds] = useState<number[]>(() =>
    Array.from(new Set(selectedDefects.map((d) => d.defectId))),
  );

  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((d) => {
      if (filterMode === "selected" && !pickedSet.has(d.defectId)) return false;
      if (filterMode === "value" && !d.requiresValue) return false;
      if (filterMode === "concession" && !d.isConcession) return false;
      if (!q) return true;
      return (
        d.nameTh.toLowerCase().includes(q) ||
        d.code.toLowerCase().includes(q) ||
        (d.category ?? "").toLowerCase().includes(q) ||
        (d.valueHint ?? "").toLowerCase().includes(q)
      );
    });
  }, [catalog, query, filterMode, pickedSet]);

  function toggleDefect(defectId: number) {
    setPickedIds((prev) =>
      prev.includes(defectId) ? prev.filter((id) => id !== defectId) : [...prev, defectId],
    );
  }

  function handleSave() {
    const next = pickedIds.flatMap<ChecklistItemDefectInput>((defectId) => {
      const existing = selectedDefects.filter((row) => row.defectId === defectId);
      return existing.length ? existing : [{ defectId, part: null, photoRule: "ON_FAIL" }];
    });
    onConfirm(next);
    onClose();
  }

  return (
    <ModalPortal ariaLabelledBy="topic-defect-picker-title" onBackdropClick={onClose}>
      <div className="relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-panel border border-carbon-700 bg-carbon-850 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-carbon-700 bg-carbon-800 p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-ember-500/40 bg-ember-500/20 px-2 py-0.5 font-mono text-xs font-bold text-ember-300">
                + Defect · ขั้นตอนที่ {stepNumber}
              </span>
              <span className="text-xs text-ti-400">
                เลือกแล้ว {pickedIds.length} จาก {catalog.length} รายการ
              </span>
            </div>
            <h3 id="topic-defect-picker-title" className="text-base font-bold text-ti-50">
              เลือก Defect จาก Master Defect สำหรับหัวข้อนี้
            </h3>
            <p className="truncate text-xs text-ti-300">
              หัวข้อ: <strong className="text-ti-100">{stepTitle || `ขั้นตอนที่ ${stepNumber}`}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างเลือก Defect"
            className="flex size-9 shrink-0 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-100"
          >
            ✕
          </button>
        </div>

        {/* Search & Filter */}
        <div className="space-y-2.5 border-b border-carbon-700/80 bg-carbon-900/60 p-3.5 sm:px-5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาชื่ออาการ (Defect), รหัส DEF..., หมวด หรือคำแนะนำใส่ค่า..."
            className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs sm:text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-500 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: "all", label: `ทั้งหมด (${catalog.length})` },
                { id: "selected", label: `ที่เลือกแล้ว (${pickedIds.length})` },
                { id: "value", label: "มีช่องใส่ค่า" },
                { id: "concession", label: "เคสอนุโลม" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`rounded-control border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  filterMode === tab.id
                    ? "border-ember-500 bg-ember-500/20 text-ember-300"
                    : "border-carbon-700 bg-carbon-800 text-ti-300 hover:border-carbon-500"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-ti-400">
              ไม่พบรายการ Defect ที่ตรงกับคำค้นหา
            </p>
          ) : (
            <ul className="space-y-2">
              {filtered.map((defect) => {
                const checked = pickedSet.has(defect.defectId);
                return (
                  <li key={defect.defectId}>
                    <label
                      className={`flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors ${
                        checked
                          ? "border-ember-500/70 bg-ember-500/10"
                          : "border-carbon-700 bg-carbon-900/70 hover:border-carbon-600"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDefect(defect.defectId)}
                        className="mt-0.5 size-4 shrink-0 accent-ember-500"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] text-ember-400">
                            {defect.code}
                          </span>
                          <span className="text-xs sm:text-sm font-semibold text-ti-50">
                            {defect.nameTh}
                          </span>
                          {defect.category && (
                            <span className="rounded bg-carbon-800 px-1.5 py-0.5 text-[10px] text-ti-400">
                              {defect.category}
                            </span>
                          )}
                        </div>
                        <DefectMetaBadges defect={defect} />
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-700 bg-carbon-800 p-4">
          <span className="text-xs text-ti-300">
            เลือกทั้งหมด <strong className="font-mono text-ember-300">{pickedIds.length}</strong> Defect สำหรับขั้นตอนนี้
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-control border border-carbon-600 bg-carbon-900 px-3.5 text-xs text-ti-200 hover:bg-carbon-700"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="h-9 rounded-control bg-ember-500 px-4 text-xs font-semibold text-carbon-900 shadow-sm hover:bg-ember-400"
            >
              ยืนยันรายการ Defect ({pickedIds.length})
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/**
 * Inline editor modal for a bound Defect inside Template Builder.
 * Saves directly back to Master Defect (dbo.defects) via two-way sync!
 */
export function EditMasterDefectModal({
  defect,
  onUpdated,
  onClose,
}: {
  defect: MasterDefectCatalogItem;
  onUpdated: (updated: MasterDefectCatalogItem, message: string) => void;
  onClose: () => void;
}) {
  const [nameTh, setNameTh] = useState(defect.nameTh);
  const [severityPuma, setSeverityPuma] = useState<BrandSeverity>(defect.severityPuma);
  const [severityOther, setSeverityOther] = useState<BrandSeverity>(defect.severityOther);
  const [isConcession, setIsConcession] = useState(defect.isConcession);
  const [requiresValue, setRequiresValue] = useState(defect.requiresValue);
  const [valueHint, setValueHint] = useState(defect.valueHint ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!nameTh.trim()) {
      setError("กรุณาระบุชื่ออาการ (Defect)");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/master/model-checklists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_master_defect",
          defectId: defect.defectId,
          nameTh: nameTh.trim(),
          severityPuma,
          severityOther,
          isConcession,
          requiresValue,
          valueHint: valueHint.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        defect?: MasterDefectCatalogItem;
      };
      if (res.ok && json.status === "done" && json.defect) {
        invalidateApiReads();
        onUpdated(
          json.defect,
          json.message ?? `อัปเดต ${json.defect.code} ไปที่ Master Defect เรียบร้อยแล้ว`,
        );
        onClose();
      } else {
        setError(json.message ?? "ไม่สามารถบันทึกการแก้ไข Defect ได้");
      }
    } catch {
      setError("เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal
      ariaLabelledBy="edit-master-defect-title"
      onBackdropClick={() => !saving && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-lg space-y-4 rounded-panel border border-carbon-700 bg-carbon-850 p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-carbon-700 pb-3">
          <div>
            <span className="font-mono text-xs font-bold text-ember-400">{defect.code}</span>
            <h3 id="edit-master-defect-title" className="text-base font-bold text-ti-50">
              แก้ไขข้อมูล Defect (อัปเดต Master Defect ด้วย)
            </h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="ปิดหน้าต่างแก้ไข Defect"
            className="flex size-8 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-100"
          >
            ✕
          </button>
        </div>

        <p className="rounded-control border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 leading-relaxed">
          การแก้ไขจะอัปเดต <strong>Master Defect</strong> และมีผลกับทุกเทมเพลตที่ใช้อาการนี้
        </p>

        <div className="space-y-3">
          <div className="space-y-1">
            <label className="block text-xs text-ti-300">ชื่ออาการ (Defect) *</label>
            <input
              type="text"
              maxLength={200}
              value={nameTh}
              onChange={(e) => setNameTh(e.target.value)}
              className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs text-ti-300">Severity (PUMA)</label>
              <select
                value={severityPuma}
                onChange={(e) => setSeverityPuma(e.target.value as BrandSeverity)}
                className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-sm text-ti-50 focus:border-ember-500 focus:outline-none"
              >
                {BRAND_SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {BRAND_SEVERITY_LABELS[sev]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-xs text-ti-300">Severity (Other)</label>
              <select
                value={severityOther}
                onChange={(e) => setSeverityOther(e.target.value as BrandSeverity)}
                className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2.5 text-sm text-ti-50 focus:border-ember-500 focus:outline-none"
              >
                {BRAND_SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {BRAND_SEVERITY_LABELS[sev]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex cursor-pointer items-center gap-2.5 rounded-control border border-carbon-700 bg-carbon-900/70 px-3 py-2.5 text-xs text-ti-100">
              <input
                type="checkbox"
                checked={isConcession}
                onChange={(e) => setIsConcession(e.target.checked)}
                className="size-4 accent-ember-500"
              />
              <span>เคสอนุโลม (Concession)</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-control border border-carbon-700 bg-carbon-900/70 px-3 py-2.5 text-xs text-ti-100">
              <input
                type="checkbox"
                checked={requiresValue}
                onChange={(e) => setRequiresValue(e.target.checked)}
                className="size-4 accent-ember-500"
              />
              <span>ต้องใส่ค่าที่วัดได้</span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="block text-xs text-ti-300">
              คำแนะนำค่าที่ต้องใส่ {requiresValue ? "(แสดงให้ผู้ตรวจเห็นตอนกรอกค่า)" : "(ถ้ามี)"}
            </label>
            <input
              type="text"
              maxLength={200}
              value={valueHint}
              onChange={(e) => setValueHint(e.target.value)}
              placeholder="เช่น ใส่ค่ากระแสเกินเนมเพลท 10% หรือ แรงดันตัด (Bar)"
              className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs sm:text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-500 focus:outline-none"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded border border-fail/40 bg-fail/10 p-2 text-xs text-fail">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-carbon-700 pt-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-9 rounded-control border border-carbon-600 bg-carbon-800 px-3.5 text-xs text-ti-200 hover:bg-carbon-700"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-9 rounded-control bg-ember-500 px-4 text-xs font-semibold text-carbon-900 shadow-sm hover:bg-ember-400 disabled:opacity-50"
          >
            {saving ? "กำลังอัปเดต..." : "บันทึก & อัปเดต Master Defect"}
          </button>
        </div>
      </form>
    </ModalPortal>
  );
}

/**
 * Preview modal for one topic card in Template Builder ("ตรวจอะไรบ้าง").
 */
export function TopicInspectGuideModal({
  stepNumber,
  title,
  helpText,
  defects,
  onClose,
}: {
  stepNumber: number;
  title: string;
  helpText?: string | null;
  defects: readonly MasterDefectCatalogItem[];
  onClose: () => void;
}) {
  return (
    <ModalPortal ariaLabelledBy="topic-inspect-guide-title" onBackdropClick={onClose}>
      <div className="relative flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-panel border border-carbon-700 bg-carbon-850 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-carbon-700 bg-carbon-800 p-4">
          <div className="space-y-1">
            <span className="rounded border border-ember-500/40 bg-ember-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-ember-300">
              ต้องตรวจอะไรบ้าง · ขั้นตอนที่ {stepNumber}
            </span>
            <h3 id="topic-inspect-guide-title" className="text-sm sm:text-base font-bold text-ti-50">
              {title || `ขั้นตอนที่ ${stepNumber}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างรายการที่ต้องตรวจ"
            className="flex size-8 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-100"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {helpText && (
            <div className="rounded-control border border-carbon-700 bg-carbon-900/70 p-3 text-xs text-ti-200 leading-relaxed">
              <p className="mb-1 text-[11px] font-semibold text-ti-400">คำแนะนำวิธีตรวจ</p>
              <p>{helpText}</p>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ti-200">
              รายการจุดตรวจ / Defect ในหัวข้อนี้ ({defects.length} รายการ)
            </p>
            {defects.length === 0 ? (
              <div className="rounded-control border border-dashed border-carbon-600 bg-carbon-900/40 p-5 text-center text-xs text-ti-400">
                ยังไม่ได้กำหนด Defect เจาะจงสำหรับหัวข้อนี้ — กดปุ่ม “+ Defect” เพื่อระบุรายการที่ต้องตรวจ
              </div>
            ) : (
              <ul className="space-y-2">
                {defects.map((defect, idx) => (
                  <li
                    key={`${defect.defectId}-${idx}`}
                    className="rounded-control border border-carbon-700 bg-carbon-900/80 p-3 space-y-1.5"
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-carbon-700 font-mono text-[10px] text-ti-200">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-semibold text-ti-50">
                            {defect.nameTh}
                          </span>
                          <span className="font-mono text-[10px] text-ti-400">({defect.code})</span>
                        </div>
                        <DefectMetaBadges defect={defect} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-carbon-700 bg-carbon-800 p-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-control bg-ember-500 px-4 text-xs font-semibold text-carbon-900 hover:bg-ember-400"
          >
            ปิด
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}

/**
 * Modal for "ดูรายการตรวจ" button on /master/checklist-templates cards/rows.
 * Shows every topic in the template and the exact defects to inspect under each topic.
 */
export function TemplateInspectOverviewModal({
  source = "master/model-checklists",
  templateId,
  onOpenEditor,
  onClose,
}: {
  templateId: number;
  source?: "checklists" | "master/model-checklists";
  onOpenEditor?: (id: number) => void;
  onClose: () => void;
}) {
  const { data, loading, error, reload } = useApiRead<ChecklistPreview>(
    `/api/${source}?templateId=${templateId}`,
  );
  const [expandedItemId, setExpandedItemId] = useState<number | null>(null);

  const templateSummary = data?.templates.find((t) => t.templateId === data.selectedTemplateId);

  return (
    <ModalPortal ariaLabelledBy="template-overview-title" onBackdropClick={onClose} softBackdrop>
      {loading && !data ? (
        <div className="compressor-loader-glass" id="template-overview-title">
          <CompressorLoader inline label="กำลังโหลดหัวข้อเช็คลิสต์…" />
        </div>
      ) : (
      <div className="compressor-loaded-panel relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-panel border border-carbon-700 bg-carbon-850 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-carbon-700 bg-carbon-800 p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-ember-500/40 bg-ember-500/20 px-2 py-0.5 font-mono text-xs font-bold text-ember-300">
                รายการที่ต้องตรวจในเทมเพลต
              </span>
              {templateSummary && (
                <span className="rounded bg-carbon-700 px-2 py-0.5 text-[11px] font-semibold text-ti-200">
                  {TEMPLATE_ROLE_LABELS[templateSummary.role]}
                </span>
              )}
              {data && (
                <span className="rounded bg-carbon-700 px-2 py-0.5 font-mono text-[11px] text-ti-200">
                  v{data.activeVersionNo} · {data.items.length} หัวข้อ
                </span>
              )}
            </div>
            <h3 id="template-overview-title" className="text-base font-bold text-ti-50">
              {templateSummary
                ? `${templateSummary.templateCode} — ${templateSummary.templateName}`
                : "กำลังโหลดข้อมูลเทมเพลต…"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างดูรายการตรวจ"
            className="flex size-9 shrink-0 items-center justify-center rounded-control text-ti-400 hover:bg-carbon-700 hover:text-ti-100"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
          {error && <LoadError message={error} onRetry={reload} />}

          {data?.items.length === 0 && <p className="text-sm text-ti-300">ยังไม่มีหัวข้อตรวจในเช็กลิสต์นี้</p>}
          {data &&
            data.items.map((item) => {
              const boundDefects: ChecklistItemDefectDetail[] = data.itemDefects[item.id] ?? [];
              const isOpen = expandedItemId === item.id;
              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-control border border-carbon-700 bg-carbon-900/70"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedItemId(isOpen ? null : item.id)}
                    className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-carbon-800/70 transition-colors"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-ember-500/20 border border-ember-500/40 font-mono text-xs font-bold text-ember-300">
                        {item.seq}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm font-semibold text-ti-50">
                          {item.title}
                        </p>
                        {item.helpText && (
                          <p className="text-[11px] text-ti-400 line-clamp-2">{item.helpText}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                          boundDefects.length > 0
                            ? "border-ember-500/40 bg-ember-500/15 text-ember-300"
                            : "border-carbon-600 bg-carbon-800 text-ti-400"
                        }`}
                      >
                        {boundDefects.length} จุดตรวจ
                      </span>
                      <span className={`text-xs text-ti-400 transition-transform ${isOpen ? "rotate-180" : ""}`}>
                        ⌄
                      </span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-carbon-700/80 bg-carbon-950/50 p-3.5 space-y-2">
                      {boundDefects.length === 0 ? (
                        <p className="text-xs text-ti-400">
                          ยังไม่ได้ผูก Defect เจาะจงสำหรับหัวข้อนี้ (ตอนตรวจจะใช้อาการทั่วไปเป็นค่าเริ่มต้น)
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {boundDefects.map((defect, idx) => (
                            <li
                              key={`${defect.defectId}-${idx}`}
                              className="flex flex-col gap-1 rounded border border-carbon-800 bg-carbon-900/90 p-2.5"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="font-mono text-[10px] text-ember-400">{defect.code}</span>
                                <span className="font-semibold text-ti-100">{defect.nameTh}</span>
                              </div>
                              <DefectMetaBadges defect={defect} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-700 bg-carbon-800 p-4">
          <span className="text-xs text-ti-400">
            แตะแต่ละหัวข้อเพื่อดูจุดตรวจ / Defect ที่ผูกไว้
          </span>
          <div className="flex items-center gap-2">
            {onOpenEditor && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenEditor(templateId);
                }}
                className="h-9 rounded-control border border-ember-500/60 bg-ember-500/15 px-3.5 text-xs font-semibold text-ember-300 hover:bg-ember-500 hover:text-carbon-900"
              >
                จัดลำดับ / ผูก Defect →
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-control border border-carbon-600 bg-carbon-700 px-4 text-xs font-semibold text-ti-100 hover:bg-carbon-600"
            >
              ปิด
            </button>
          </div>
        </div>
      </div>
      )}
    </ModalPortal>
  );
}
