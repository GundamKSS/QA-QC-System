"use client";

import { useState } from "react";
import { EditAssigneesButton } from "@/components/plans/WorkOrderActions";
import type { JobItem } from "@/lib/plans/jobs";
import type { Inspector } from "@/lib/plans/store";
import { teamWorkload } from "@/lib/plans/team-workload";

export function TeamWorkload({ jobs, inspectors }: { jobs: JobItem[]; inspectors: Inspector[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const rows = teamWorkload(jobs, inspectors);
  const idle = rows.filter((row) => !row.assignments.length).length;
  return (
    <details className="app-panel mb-4 rounded-panel border border-carbon-600 bg-carbon-800">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ti-50">
        ภาระงานทีม QC · {rows.length} คน
        <span className="ml-2 text-xs font-normal text-emerald-300">ไม่มีใบงาน {idle} คน</span>
      </summary>
      <p className="px-4 pb-3 text-xs text-ti-400">เฉพาะใบงานที่เปิดอยู่ · ยอดคงเหลือนับเฉพาะโควตารายคน · เลือกชื่อเพื่อแบ่งงาน</p>
      {rows.map(({ id, name, assignments, known, done, remaining, shared, drafts, rework }) => (
        <div key={id} className="border-t border-carbon-700">
          <button type="button" disabled={!assignments.length} aria-expanded={selected === id}
            onClick={() => setSelected(selected === id ? null : id)}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm enabled:hover:bg-carbon-700">
            <span className="font-medium text-ti-100">{name} <span className="text-xs text-ti-400">· {assignments.length} ใบ</span></span>
            {!assignments.length ? <span className="text-xs text-emerald-300">ว่าง</span> : !known ? "ไม่พบยอดตรวจ" : (
              <span className="flex flex-wrap gap-2 text-xs tabular-nums text-ti-200">
                <span>ตรวจแล้ว {done}</span>
                {shared < assignments.length && <span className="text-ember-300">เหลือ {remaining} เครื่อง</span>}
                {shared > 0 && <span>งานร่วม {shared} ใบ</span>}
                {drafts > 0 && <span>กำลังตรวจ {drafts}</span>}
                {rework > 0 && <span className="text-fail">รอแก้ {rework}</span>}
                <span aria-hidden>{selected === id ? "▴" : "▾"}</span>
              </span>
            )}
          </button>
          {selected === id && assignments.map(({ job, person }) => (
            <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 bg-carbon-900 px-4 py-3 text-xs">
              <div className="space-y-1">
                <p className="font-medium text-ti-100">{job.modelCode} · {job.woNo}</p>
                <p className="text-ti-300">
                  ตรวจแล้ว {person.doneQty ?? "–"} / {person.targetQty ?? "งานร่วม"} · ทั้งใบ {job.qtyDone}/{job.calledQty} เครื่อง
                  {job.status === "RETURNED" && " · ส่งกลับ"}
                </p>
              </div>
              {job.correctionLocked ? <span className="text-ember-300">แก้ไขโดย Admin เท่านั้น</span> : <EditAssigneesButton planId={job.planId} workOrderId={job.id} woNo={job.woNo}
                calledQty={job.calledQty} assignees={job.assignees} inspectors={inspectors} />}
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}
