"use client";

import Form from "next/form";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { AppBack } from "@/components/ui/AppBack";
import { useApiRead } from "@/lib/api/client";
import type { ChecklistList } from "@/lib/master/checklists";
import { TemplateInspectOverviewModal } from "./TemplateDefectModals";

function query(q: string, page: number) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return params.size ? "?" + params.toString() : "";
}

export function ChecklistsView({ q, page, canEdit }: { q: string; page: number; canEdit: boolean }) {
  const [selected, select] = useState<number | null>(null);
  const router = useRouter();
  const { data, loading, error, reload } = useApiRead<ChecklistList>("/api/checklists" + query(q, page));
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
      <AppBack href="/home">หน้าหลัก</AppBack>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ti-50">เช็กลิสต์</h1>
        {canEdit && <Link className="text-sm text-ember-400" href="/master/checklist-templates">จัดการเทมเพลต →</Link>}
      </div>
      <Form action="/checklists" className="flex gap-2">
        <input key={q} type="search" name="q" defaultValue={q} maxLength={100}
          aria-label="ค้นหาเช็กลิสต์" placeholder="ค้นหารหัส ชื่อ หรือประเภทปั๊ม"
          className="min-w-0 flex-1 rounded-control border border-carbon-600 bg-carbon-900 px-3 text-ti-50" />
        <button className="min-h-11 rounded-control bg-ember-500 px-4 font-semibold text-carbon-950">ค้นหา</button>
      </Form>
      {error ? <LoadError message={error} onRetry={reload} /> : loading ? <CardsSkeleton label="กำลังโหลดเช็กลิสต์…" /> : data && <>
        <div className="flex justify-between gap-2 text-sm text-ti-300" aria-live="polite">
          <span>{data.total ? `เช็กลิสต์ที่ใช้งานอยู่ · ${data.total} รายการ` : "ไม่พบเช็กลิสต์"}</span>
          {(q || page > 1) && <Link href="/checklists" className="text-ember-400">แสดงทั้งหมด</Link>}
        </div>
        <ul className="grid gap-3 sm:grid-cols-2">
          {data.rows.map(row => (
            <li key={row.id}>
              <button onClick={() => select(row.id)} aria-haspopup="dialog"
                className="flex h-full w-full items-center justify-between gap-3 rounded-panel border border-carbon-700 bg-carbon-850 p-4 text-left hover:border-ember-500">
                <span className="min-w-0 space-y-1 wrap-anywhere">
                  <span className="block font-mono text-xs text-ember-300">{row.role === "BOTH" ? "QC + QA" : row.role} · {row.code}</span>
                  <span className="block font-semibold text-ti-50">{row.name}</span>
                  {row.scope && <span className="block text-xs text-ti-400">{row.scope}</span>}
                </span>
                <span aria-hidden className="text-xl text-ti-400">›</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex justify-between text-sm text-ember-400">
          {page > 1 && <Link href={"/checklists" + query(q, page - 1)}>← ก่อนหน้า</Link>}
          {page * data.pageSize < data.total && <Link className="ml-auto" href={"/checklists" + query(q, page + 1)}>ถัดไป →</Link>}
        </div>
      </>}
      {selected !== null && <TemplateInspectOverviewModal key={selected} templateId={selected} source="checklists"
        onClose={() => select(null)}
        onOpenEditor={canEdit ? id => router.push("/master/checklist-templates/" + id) : undefined} />}
    </div>
  );
}
