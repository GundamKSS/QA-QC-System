"use client";

import { AppBack } from "@/components/ui/AppBack";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import type { OpenPlanPrefill } from "@/lib/plans/open-query";
import { OpenPlanForm } from "./OpenPlanForm";
import { useOpenPlanData } from "./useOpenPlanData";

type Props = {
  /** `?opened=<id>`: the plan that was just saved, already parsed by the page. */
  openedId: number | null;
  /** The document to start from (`?docType=&vendorId=&docNo=`, "open the next model in this Invoice"). */
  prefill: OpenPlanPrefill;
  /** Whether the address named the document type; when it didn't, the form starts from the type of the plan just opened. */
  hasDocType: boolean;
  /** Optional raw sticker QR forwarded from `/scan` to prefill the PO form without re-scanning. */
  initialQr?: string | null;
};

/**
 * เปิดแผนตรวจ (docs/14): the header, the "opened" banner and the form. The page checks the role and parses the
 * address; the vendors, models and QC settings come from `GET /api/plans/options`. The form is drawn from the data on
 * screen and keyed by what it was drawn for, so after a save it starts clean once the new data is in (the old
 * form stays, dimmed, until then) and a reload of the same data doesn't wipe what is being typed.
 */
export function OpenPlanView({ openedId, prefill, hasDocType, initialQr }: Props) {
  const { data, loading, error, reload } = useOpenPlanData(openedId);
  const { notify, dismissNotice } = useDynamicIslandActions();
  const notifiedOpenedIdRef = useRef<number | null>(null);
  const openedPlan = data?.opened ?? null;

  useEffect(() => {
    if (!openedPlan || notifiedOpenedIdRef.current === openedPlan.id) return;
    notifiedOpenedIdRef.current = openedPlan.id;
    notify({
      id: `plan-opened-${openedPlan.id}`,
      tone: "success",
      durationMs: 5000,
      message: `เปิดแผน ${openedPlan.planNo} เรียบร้อยแล้ว`,
      detail: `${openedPlan.modelCode} · QC ต้องตรวจ ${openedPlan.qcRequired} เครื่อง`,
    });
  }, [openedPlan, notify]);

  const unavailable = [
    data?.options.vendors.length === 0 && "ยังไม่มี Vendor จาก Demand Planning",
    data?.options.models.length === 0 && "ยังไม่มีรุ่นสินค้าที่ใช้งานอยู่",
  ].filter(Boolean).join(" · ");
  const loadNotice = error || unavailable;
  useEffect(() => {
    if (!loadNotice) return;
    const id = notify({ id: "open-plan-options", tone: "error", message: loadNotice, durationMs: 0 });
    return () => dismissNotice(id);
  }, [loadNotice, notify, dismissNotice]);

  const retry = <button type="button" onClick={reload} className="min-h-11 rounded-control border border-carbon-600 px-3 text-sm">โหลดข้อมูลอีกครั้ง</button>;
  if (!data) {
    return <Shell>{error ? retry : <div role="status" aria-label="กำลังโหลดฟอร์ม" className="app-panel h-72 animate-pulse rounded-panel border border-carbon-700 bg-carbon-800" />}</Shell>;
  }

  const { opened, options } = data;
  // After a save, start the next plan from the same source (Invoice / PO) the user just used.
  const start = opened && !hasDocType ? { ...prefill, docType: opened.docType } : prefill;
  const next = opened ? new URLSearchParams({ docType: opened.docType, ...(opened.vendorId !== null ? { vendorId: String(opened.vendorId) } : {}), docNo: opened.docNo }) : null;

  return (
    <Shell>
      {error && retry}
      {opened && next && (
        <div className="flex flex-wrap gap-2">
            <Link href={`/plans/${opened.id}`} className="inline-flex h-10 items-center rounded-control border border-ti-600 px-3 text-sm text-ti-200 hover:border-ti-400">
              ดูแผน {opened.planNo}
            </Link>
            <Link href={`/plans/new?${next}`} className="inline-flex h-10 items-center rounded-control border border-ember-500/70 px-3 text-sm text-ember-400 hover:bg-ember-500/10">
              เปิด Model ถัดไปใน{opened.docType === "INVOICE" ? " Invoice" : " PO"} นี้
            </Link>
        </div>
      )}
      {unavailable ? (!error && retry) : (
        <div aria-busy={loading} className={`transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Re-keyed after a save so "เปิด Model ถัดไป" starts from a clean form; keyed by the data, not the address, so it flips once, when the new data is here. */}
          <OpenPlanForm
            key={`${opened?.id ?? "new"}-${start.docType}-${start.vendorId}-${start.docNo}-${opened ? "" : (initialQr ?? "")}`}
            options={options}
            settings={data.settings}
            today={data.today}
            prefill={start}
            initialQr={opened ? null : initialQr}
          />
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 w-full space-y-5 p-4 sm:p-6">
      <PageIsland
        back={{ href: "/plans", label: "รายการแผน" }}
        title="เปิดแผนตรวจ"
        statusBadge={{ label: "1 เอกสาร × 1 รุ่น", tone: "neutral" }}
      />
      <AppBack href="/plans">กลับไปรายการแผน</AppBack>
      <header className="space-y-1">
        <h1 className="text-2xl text-ti-50">เปิดแผนตรวจ</h1>
        <p className="text-sm text-ti-400">1 แผน = 1 Invoice/PO × 1 Model — เลขที่แผนออกอัตโนมัติเมื่อบันทึก</p>
      </header>
      {children}
    </div>
  );
}
