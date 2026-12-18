"use client";

import { SearchSelect } from "@/components/ui/SearchSelect";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useApiAction, useApiCall } from "@/lib/api/client";
import type { PlanWorkOrderSummary } from "@/lib/plans/detail";
import { DEFAULT_QC_DEADLINE_DAYS, MAX_CANCEL_REASON, qcDeadline, qcRequired } from "@/lib/plans/rules";
import type { PlanActionState } from "@/lib/plans/state";

const idle: PlanActionState = { status: "idle" };
const failed = (message: string): PlanActionState => ({ status: "error", message, at: Date.now() });

export function PlanReasonButton({ planId, planNo, actionType }: {
  planId: number;
  planNo: string;
  actionType: "cancel" | "recall-from-qa";
}) {
  const recall = actionType === "recall-from-qa";
  const label = recall ? "ดึงงานกลับ QC" : "ยกเลิกแผน";
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useApiAction(`/api/plans/${planId}/${actionType}`, idle, failed);
  // Controlled, so React's form reset after the action doesn't wipe the reason when the server refuses.
  const [reason, setReason] = useState("");
  const base = useId();

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className={`inline-flex h-9 items-center justify-center whitespace-nowrap rounded-control border bg-carbon-800 px-3 text-xs font-medium transition-colors cursor-pointer ${
          recall ? "border-amber-600 text-amber-800 hover:bg-amber-500/10 dark:text-amber-300" : "border-fail/55 text-fail hover:bg-fail/10"
        }`}
      >
        {label}
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={`${base}-title`}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] app-panel rounded-panel border border-carbon-600 bg-carbon-800 p-0 text-ti-50 backdrop:bg-black/70"
      >
        <form action={action} className="space-y-4 p-5">
          <h2 id={`${base}-title`} className="text-lg text-ti-50">{label} <span className="font-mono">{planNo}</span>?</h2>
          <p className="text-sm text-ti-400">
            {recall
              ? "ระบบจะนำแผนออกจากคิว QA และเปิดใบงานเดิมให้ QC ตรวจเพิ่ม ผลตรวจและประวัติ Rework จะยังอยู่ครบ เมื่อตรวจเสร็จให้ส่ง QA อีกครั้ง"
              : "แผนที่ยกเลิกจะไม่แสดงในรายการตั้งต้น และกู้คืนไม่ได้ — ถ้ากรอกผิด เปิดแผนใหม่ด้วย Invoice/PO + Model เดิมได้"}
          </p>
          <label className="block space-y-1 text-sm text-ti-400">
            <span>{recall ? "เหตุผลที่ดึงงานกลับ" : "เหตุผลที่ยกเลิก"} <span className="text-ember-400">*</span></span>
            <textarea
              name="reason"
              required
              rows={3}
              maxLength={MAX_CANCEL_REASON}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-sm text-ti-50 focus:border-ember-500"
            />
          </label>
          {state.status === "error" && <p role="alert" className="text-sm text-red-300">{state.message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => dialogRef.current?.close()} className="h-11 rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400">
              {recall ? "กลับ" : "ไม่ยกเลิก"}
            </button>
            <button
              type="submit"
              disabled={pending || !reason.trim()}
              className={`h-11 rounded-control px-4 text-sm font-semibold text-carbon-900 hover:opacity-90 disabled:opacity-50 ${recall ? "bg-amber-500" : "bg-fail"}`}
            >
              {pending ? "กำลังบันทึก…" : `ยืนยัน${label}`}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * FR-PLAN-17: ticking saves at once; the box shows the new value straight away and keeps it until the
 * refreshed page confirms it — or goes back to the old value if the server refuses.
 */
export function WaitingGoodsToggle({ planId, value }: { planId: number; value: boolean }) {
  const [call, settling] = useApiCall(`/api/plans/${planId}/waiting-goods`, failed);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const pending = saving || settling;
  const checked = pending && chosen !== null ? chosen : value;

  const toggle = () => {
    const next = !value;
    setChosen(next);
    startSaving(async () => {
      const formData = new FormData();
      formData.set("value", next ? "1" : "0");
      const result = await call(formData);
      setError(result.status === "error" ? result.message : null);
    });
  };

  return (
    <div className="space-y-1">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ti-200">
        <input type="checkbox" checked={checked} disabled={pending} onChange={toggle} className="size-5 accent-ember-500" />
        <span>
          รอของ <span className="text-ti-400">(ของยังมาไม่ครบ)</span>
          {pending && <span className="ml-2 text-xs text-ti-500">กำลังบันทึก…</span>}
        </span>
      </label>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
    </div>
  );
}

/**
 * Vendor of the Invoice/PO (user 23 Oct 2026): optional when the plan is opened; the QC Head fills it in or
 * changes it here once the warehouse says, any time. All plans and work orders of the document follow.
 */
export function PlanVendorEditor({
  planId, vendorId, vendorName, vendors, planCount,
}: { planId: number; vendorId: number | null; vendorName: string | null; vendors: { id: number; name: string }[]; planCount: number }) {
  const [state, action, pending] = useApiAction(`/api/plans/${planId}/vendor`, idle, failed, "PATCH");
  const [editing, setEditing] = useState(false);
  const [doneAt, setDoneAt] = useState(0);
  const base = useId();
  // Close after a successful save (each answer has its own `at`).
  if (state.status === "done" && state.at !== doneAt) {
    setDoneAt(state.at);
    setEditing(false);
  }
  // A vendor disabled since stays selectable as the current value.
  const choices = vendorId !== null && !vendors.some((vendor) => vendor.id === vendorId) ? [{ id: vendorId, name: vendorName ?? String(vendorId) }, ...vendors] : vendors;

  return (
    <div className="min-w-0 sm:col-span-2">
      <dt id={`${base}-term`} className="text-xs text-ti-500">Vendor</dt>
      {!editing ? (
        <dd className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={vendorName ? "break-words text-ti-200" : "text-ember-400"}>{vendorName ?? "ยังไม่ระบุ — รอคลังแจ้ง"}</span>
          <button type="button" onClick={() => setEditing(true)} className="min-h-11 text-sm text-ember-400 underline-offset-4 hover:underline">
            {vendorName ? "แก้ Vendor" : "กรอก Vendor"}
          </button>
        </dd>
      ) : (
        <dd>
          <form action={action} className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <SearchSelect
                name="vendorId"
                defaultValue={vendorId === null ? "" : String(vendorId)}
                aria-labelledby={`${base}-term`}
                className="h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500"
                options={[{ value: "", label: "— ยังไม่ระบุ —" }, ...choices.map((vendor) => ({ value: String(vendor.id), label: vendor.name }))]}
              />
            </div>
            <button type="submit" disabled={pending} className="h-11 rounded-control bg-ember-500 px-4 text-sm font-semibold text-carbon-900 hover:bg-ember-400 disabled:opacity-50">
              {pending ? "กำลังบันทึก…" : "บันทึก"}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="h-11 rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400">
              ยกเลิก
            </button>
          </form>
          {planCount > 1 && <p className="mt-1 text-xs text-ti-500">ใช้กับทุกแผนในเอกสารนี้ ({planCount} แผน) และใบงานทั้งหมด</p>}
        </dd>
      )}
      {state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-300">{state.message}</p>}
    </div>
  );
}

/**
 * Edit live plan header & lot details (UAT Slide 2):
 * lotQty, invoiceDate (or docDate for PO), receiptDate ("วันที่สินค้าเข้าโรงงาน"), and remarks.
 */
export function EditPlanButton({
  planId,
  planNo,
  docType,
  docNo,
  lotQty: initialLotQty,
  minLotQty,
  qcPercent,
  invoiceDate: initialInvoiceDate,
  docDate: initialDocDate,
  receiptDate: initialReceiptDate,
  remarks: initialRemarks,
  siblingCount,
}: {
  planId: number;
  planNo: string;
  docType: "INVOICE" | "PO";
  docNo: string;
  lotQty: number;
  minLotQty: number;
  qcPercent: number;
  invoiceDate: string | null;
  docDate: string | null;
  receiptDate: string | null;
  remarks: string | null;
  siblingCount: number;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useApiAction(`/api/plans/${planId}/edit`, idle, failed, "PATCH");
  const [lotQty, setLotQty] = useState(String(initialLotQty));
  const [invoiceDate, setInvoiceDate] = useState(initialInvoiceDate ?? "");
  const [docDate, setDocDate] = useState(initialDocDate ?? "");
  const [receiptDate, setReceiptDate] = useState(initialReceiptDate ?? "");
  const [remarks, setRemarks] = useState(initialRemarks ?? "");
  const lastClosedAt = useRef(0);
  const base = useId();

  useEffect(() => {
    if (state.status === "done" && state.at !== lastClosedAt.current) {
      lastClosedAt.current = state.at;
      dialogRef.current?.close();
    }
  }, [state]);

  const openModal = () => {
    setLotQty(String(initialLotQty));
    setInvoiceDate(initialInvoiceDate ?? "");
    setDocDate(initialDocDate ?? "");
    setReceiptDate(initialReceiptDate ?? "");
    setRemarks(initialRemarks ?? "");
    dialogRef.current?.showModal();
  };

  const parsedLot = (() => {
    const clean = lotQty.replace(/,/g, "").trim();
    return /^\d{1,7}$/.test(clean) && Number(clean) > 0 ? Number(clean) : null;
  })();
  const previewQc = parsedLot ? qcRequired(parsedLot, qcPercent) : null;
  const lotBelowMin = parsedLot !== null && parsedLot < minLotQty;
  const isInvoice = docType === "INVOICE";
  let previewDeadline: string | null = null;
  if (isInvoice && receiptDate) {
    try {
      const iso = qcDeadline(receiptDate, DEFAULT_QC_DEADLINE_DAYS);
      previewDeadline = `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    } catch {
      previewDeadline = null;
    }
  }
  const canSubmit = !pending && parsedLot !== null && !lotBelowMin && (!isInvoice || Boolean(invoiceDate));

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-carbon-700 bg-carbon-800 px-3 text-xs font-medium text-ti-200 hover:border-ember-500/50 hover:bg-carbon-700 hover:text-ti-50 transition-colors cursor-pointer"
      >
        <svg className="h-3.5 w-3.5 shrink-0 text-ember-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
        </svg>
        <span className="sm:hidden">แก้ไขแผน</span>
        <span className="hidden sm:inline">แก้ไขข้อมูลแผน</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={`${base}-title`}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] app-panel rounded-panel border border-carbon-600 bg-carbon-800 p-0 text-ti-50 backdrop:bg-black/70 shadow-2xl"
      >
        <form action={action} className="space-y-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-carbon-700/80 pb-3">
            <div>
              <h2 id={`${base}-title`} className="text-lg font-semibold text-ti-50">
                แก้ไขข้อมูลแผน <span className="font-mono text-ember-400">{planNo}</span>
              </h2>
              <p className="text-xs text-ti-400 mt-0.5">
                {isInvoice ? "Invoice" : "PO"}: <span className="font-mono text-ti-200">{docNo}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="text-ti-400 hover:text-ti-100 p-1 text-lg leading-none cursor-pointer"
              aria-label="ปิด"
            >
              ✕
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1 text-sm text-ti-300">
              <span>จำนวนล็อตตาม {isInvoice ? "Invoice" : "PO"} <span className="text-ember-400">*</span></span>
              <input
                name="lotQty"
                inputMode="numeric"
                required
                value={lotQty}
                onChange={(event) => setLotQty(event.target.value)}
                className="h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 font-mono text-sm text-ti-50 focus:border-ember-500"
              />
              {lotBelowMin ? (
                <span className="block text-xs text-red-300">
                  ต้องไม่น้อยกว่ายอดเรียกเข้า/ตรวจแล้ว ({minLotQty.toLocaleString("th-TH")} เครื่อง)
                </span>
              ) : previewQc !== null ? (
                <span className="block text-xs text-ti-400">
                  QC ต้องตรวจ ({qcPercent}%): <b className="font-mono text-ti-100">{previewQc}</b> เครื่อง
                </span>
              ) : null}
            </label>

            {isInvoice ? (
              <label className="block space-y-1 text-sm text-ti-300">
                <span>วันที่ Invoice <span className="text-ember-400">*</span></span>
                <input
                  name="invoiceDate"
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(event) => setInvoiceDate(event.target.value)}
                  className="h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500"
                />
                {siblingCount > 1 && (
                  <span className="block text-[11px] text-ti-500">
                    อัปเดตหัวเอกสารร่วมกันทั้ง {siblingCount} แผนใน Invoice นี้
                  </span>
                )}
              </label>
            ) : (
              <label className="block space-y-1 text-sm text-ti-300">
                <span>วันที่ PO</span>
                <input
                  name="docDate"
                  type="date"
                  value={docDate}
                  onChange={(event) => setDocDate(event.target.value)}
                  className="h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500"
                />
              </label>
            )}
          </div>

          <label className="block space-y-1 text-sm text-ti-300">
            <span>วันที่สินค้าเข้าโรงงาน</span>
            <input
              name="receiptDate"
              type="date"
              value={receiptDate}
              onChange={(event) => setReceiptDate(event.target.value)}
              className="h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500"
            />
            {isInvoice && (
              <span className="block text-xs text-ti-400">
                {previewDeadline
                  ? `กำหนดตรวจ 90 วัน: ${previewDeadline}`
                  : "เมื่อระบุวันที่สินค้าเข้าโรงงาน ระบบจะคำนวณกำหนดตรวจ 90 วันให้อัตโนมัติ"}
              </span>
            )}
          </label>

          <label className="block space-y-1 text-sm text-ti-300">
            <span>หมายเหตุ</span>
            <textarea
              name="remarks"
              rows={2}
              maxLength={1000}
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              placeholder="ไม่บังคับ"
              className="w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-sm text-ti-50 focus:border-ember-500 placeholder:text-ti-600"
            />
          </label>

          {state.status === "error" && (
            <p role="alert" className="rounded-control border-2 border-[#dc2626] bg-[#fef2f2] p-2.5 text-sm font-semibold text-[#991b1b]">
              ✕ {state.message}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 border-t border-carbon-700/80 pt-3">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="h-11 rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="h-11 rounded-control bg-ember-500 px-5 text-sm font-semibold text-carbon-900 hover:bg-ember-400 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              {pending ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * BR-07 / FR-RPT-06: QC Head approves completed inspection results and forwards the plan to QA.
 * Opens a modal dialog with a full summary of passed/rework/reject units and an optional note.
 */
export function SubmitToQaButton({
  planId,
  planNo,
  modelCode,
  lotQty,
  qcDoneTotal,
  qcRequired,
  passCount,
  reworkCount,
  rejectCount,
  workOrderSummary,
}: {
  planId: number;
  planNo: string;
  modelCode: string;
  lotQty: number;
  qcDoneTotal: number;
  qcRequired: number;
  passCount: number;
  reworkCount: number;
  rejectCount: number;
  workOrderSummary?: PlanWorkOrderSummary;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useApiAction(`/api/plans/${planId}/submit-to-qa`, idle, failed);
  const [remarks, setRemarks] = useState("");
  const lastClosedAt = useRef(0);
  const base = useId();

  useEffect(() => {
    if (state.status === "done" && state.at !== lastClosedAt.current) {
      lastClosedAt.current = state.at;
      dialogRef.current?.close();
    }
  }, [state]);

  const hasRework = reworkCount > 0;
  const quotaShort = qcDoneTotal < qcRequired;
  const workOrdersIncomplete = workOrderSummary ? !workOrderSummary.allCompleted : false;
  const disabled = pending || hasRework || quotaShort || workOrdersIncomplete;

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className="h-11 rounded-control bg-ember-500 hover:bg-ember-400 px-5 text-sm font-semibold text-carbon-900 shadow-sm transition-colors flex items-center gap-2 shrink-0 cursor-pointer"
      >
        <svg className="w-4 h-4 text-carbon-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
        </svg>
        <span>ตรวจทานเรียบร้อย — ส่งต่อ QA</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={`${base}-title`}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] app-panel rounded-panel border border-carbon-600 bg-carbon-800 p-0 text-ti-50 backdrop:bg-black/70 shadow-2xl"
      >
        <form action={action} className="space-y-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-carbon-700/80 pb-3">
            <div>
              <h2 id={`${base}-title`} className="text-lg font-semibold text-ti-50 flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-ember-500" />
                ตรวจทานและส่งต่อ QA
              </h2>
              <p className="text-xs text-ti-400 mt-0.5">
                แผนตรวจ <span className="font-mono text-ti-200">{planNo}</span> · รุ่น <span className="font-mono text-ti-200">{modelCode}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="text-ti-400 hover:text-ti-100 p-1 text-lg leading-none"
              aria-label="ปิด"
            >
              ✕
            </button>
          </div>

          <div className="rounded-control border border-carbon-700 bg-carbon-900/80 p-3.5 space-y-2.5 text-xs sm:text-sm">
            <div className="flex items-center justify-between text-ti-300">
              <span>ยอดล็อตทั้งหมด</span>
              <span className="font-mono text-ti-100 font-medium">{lotQty.toLocaleString("th-TH")} เครื่อง</span>
            </div>
            <div className="flex items-center justify-between text-ti-300">
              <span>QC ตรวจแล้ว / เป้าหมาย (10%)</span>
              <span className="font-mono text-ti-100 font-medium">
                {qcDoneTotal} / {qcRequired} เครื่อง
              </span>
            </div>
            {workOrderSummary && (
              <div className="flex items-center justify-between text-ti-300">
                <span>ใบงานทั้งหมด (รวมที่เปิดเพิ่ม)</span>
                <span className="font-mono text-ti-100 font-medium">
                  {workOrderSummary.activeCount} ใบ {workOrderSummary.allCompleted ? "(เสร็จครบทุกใบ)" : `(ยังไม่ครบ ${workOrderSummary.incompleteWorkOrders.length} ใบ)`}
                </span>
              </div>
            )}
            <div className="border-t border-carbon-800 pt-2 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-pass">
                <span>✓ ผ่านเกณฑ์ (PASS)</span>
                <span className="font-mono font-medium">{passCount} เครื่อง</span>
              </div>
              {hasRework ? (
                <div className="flex items-center justify-between text-fail font-semibold">
                  <span>รอ Rework</span>
                  <span className="font-mono bg-fail/20 px-1.5 py-0.5 rounded border border-fail/40">
                    {reworkCount} เครื่อง
                  </span>
                </div>
              ) : null}
              {rejectCount > 0 && (
                <div className="flex items-center justify-between text-ti-400">
                  <span>✕ คัดออก (Reject)</span>
                  <span className="font-mono font-medium">{rejectCount} เครื่อง</span>
                </div>
              )}
            </div>
          </div>

          {workOrdersIncomplete && (
            <div role="alert" className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-control p-2.5 space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5 text-amber-200">
                <svg className="w-4 h-4 shrink-0 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>ยังมีใบงาน (รวมใบงานที่เปิดเพิ่ม) ที่ตรวจยังไม่ครบตาม Need:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-ti-200 pl-1">
                {workOrderSummary?.incompleteWorkOrders.map((w) => (
                  <li key={w.woNo}>
                    <span className="font-mono font-medium text-ti-100">{w.woNo}</span>: ตรวจแล้ว{" "}
                    <span className="font-mono">{w.qtyDone}/{w.qtyNeed} เครื่อง</span>
                    {w.reworkCount > 0 && <span className="text-fail font-medium"> (ค้างซ่อม {w.reworkCount})</span>}
                    {w.status === "RETURNED" && <span className="text-fail font-medium"> (ถูกตีกลับ)</span>}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-ti-400 pt-0.5">
                ต้องตรวจครบทุกใบงานและไม่มีงานค้างซ่อมก่อนส่ง QA
              </p>
            </div>
          )}

          {hasRework && (
            <p role="alert" className="text-xs text-fail bg-fail/10 border border-fail/30 rounded-control p-2.5">
              รอ Rework {reworkCount} เครื่อง — ต้องแก้ไขและตรวจผ่านก่อนส่ง QA
            </p>
          )}

          {quotaShort && (
            <p role="alert" className="text-xs text-ember-400 bg-ember-500/10 border border-ember-500/30 rounded-control p-2.5">
              ตรวจยังไม่ครบเป้าหมาย ({qcDoneTotal}/{qcRequired} เครื่อง)
            </p>
          )}

          {!hasRework && !quotaShort && !workOrdersIncomplete && (
            <p className="text-xs text-ti-300 leading-relaxed">
              กด <b>ยืนยัน</b> เพื่อส่งแผนนี้เข้าคิวสุ่มตรวจ QA
            </p>
          )}

          <label className="block space-y-1 text-sm text-ti-400">
            <span>หมายเหตุถึงทีม QA <span className="text-xs text-ti-500">(ไม่บังคับ)</span></span>
            <textarea
              name="remarks"
              rows={2}
              maxLength={200}
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              placeholder="ข้อสังเกตเพิ่มเติม หรือจุดที่ต้องการให้ QA สุ่มดูเป็นพิเศษ…"
              className="w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-sm text-ti-50 focus:border-ember-500 placeholder:text-ti-600"
            />
          </label>

          {state.status === "error" && (
            <p role="alert" className="rounded-control border-2 border-[#dc2626] bg-[#fef2f2] p-2.5 text-sm font-semibold text-[#991b1b]">
              ✕ {state.message}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-carbon-700/80">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="h-11 rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={disabled}
              className="h-11 rounded-control bg-ember-500 px-5 text-sm font-semibold text-carbon-900 hover:bg-ember-400 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-sm"
            >
              {pending ? "กำลังส่งต่อ QA…" : "ยืนยันส่งต่อ QA"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
