"use client";

import { assignmentsMet } from "@/lib/plans/job-progress";
import Link from "next/link";
import { LoadError } from "@/components/feedback/LoadError";
import type { PlanView } from "@/lib/plans/detail";
import { canOpenWorkOrder, OPEN_WORK_ORDER_STATUSES, WORK_ORDER_STATUS_LABELS, WORK_ORDER_TYPE_LABELS, workOrderBlock, type WorkOrderStatus } from "@/lib/plans/rules";
import type { Inspector } from "@/lib/plans/store";
import type { WorkOrderRow } from "@/lib/plans/work-order-list";
import { dateText } from "./PlanBits";
import { CancelWorkOrderButton, EditAssigneesButton } from "./WorkOrderActions";
import { useWorkOrderList } from "./useWorkOrderList";

const WO_TONE: Record<WorkOrderStatus, string> = {
  IN_PROGRESS: "border-ember-500/60 text-ember-400",
  RETURNED: "border-fail/60 text-fail",
  SUBMITTED: "border-emerald-500/60 bg-emerald-500/15 text-emerald-300",
  CLOSED: "border-carbon-600 text-ti-400",
  FAILED: "border-carbon-600 text-ti-500",
  CANCELLED: "border-carbon-600/80 bg-carbon-900/60 text-ti-500",
};

function WorkOrderStatusBadge({ workOrder, planStatus }: { workOrder: WorkOrderRow; planStatus: PlanView["status"] }) {
  if (workOrder.type === "QA" && workOrder.status === "IN_PROGRESS" && planStatus === "QA_PENDING") {
    return <span className="text-xs font-medium text-amber-500">รอ QA รับงาน</span>;
  }
  if (workOrder.type === "QC" && workOrder.status === "SUBMITTED" && !assignmentsMet(workOrder)) {
    return <span className="text-xs font-medium text-amber-500">รอตรวจตามยอดมอบหมาย</span>;
  }
  const isComplete =
    workOrder.status === "SUBMITTED" ||
    (workOrder.status === "IN_PROGRESS" &&
      (workOrder.type === "QC" || workOrder.type === "QA") &&
      workOrder.qtyNeed > 0 &&
      workOrder.qtyDone >= workOrder.qtyNeed &&
      (workOrder.type !== "QC" || assignmentsMet(workOrder)) &&
      (workOrder.reworkCount ?? 0) === 0);

  if (isComplete) {
    return (
      <span className="inline-block whitespace-nowrap rounded-full border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
        ✓ ตรวจครบแล้ว
      </span>
    );
  }

  return (
    <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${WO_TONE[workOrder.status]}`}>
      {WORK_ORDER_STATUS_LABELS[workOrder.status]}
    </span>
  );
}

type Props = {
  /** The plan the page already holds (lot figures, status); the list only adds the work orders. */
  plan: PlanView;
  /** QC Head / Admin: may open, re-assign and cancel work orders. */
  canManage: boolean;
  /** `?opened=<woNo>`: the work order that was just opened, to highlight. */
  opened: string;
  /** Where the QA work-order row links to (`lib/plans/qa-links`); null hides the link (QC-only Head). */
  qaHref?: string | null;
};

/**
 * docs/16 §3: one row per call-in, with the people sharing it; QC Head / Admin open, re-assign and cancel. The
 * rows are read from `GET /api/plans/[id]/work-order-list` and load again after a re-assign or a cancel. Rows are
 * keyed by work-order id so an open dialog and what was typed in it survive that reload.
 */
export function WorkOrdersTab({ plan, canManage, opened, qaHref = null }: Props) {
  const { data, loading, error, reload } = useWorkOrderList(plan.id);
  if (!data) return error ? <LoadError message={error} onRetry={reload} /> : <div role="status" aria-label="กำลังโหลดใบงาน" className="app-panel h-40 animate-pulse rounded-panel border border-carbon-700 bg-carbon-800" />;

  const { workOrders, inspectors } = data;
  const remaining = plan.lotQty - plan.lotCalledTotal;
  const qcWorkOrders = workOrders.filter((wo) => wo.type !== "QA");
  const callIns = qcWorkOrders.filter((wo) => wo.status !== "CANCELLED").length;
  const totalReworks = workOrders.reduce((sum, wo) => sum + (wo.reworkCount ?? 0), 0);
  const nextSeq = Math.max(0, ...qcWorkOrders.map((wo) => wo.seq)) + 1;
  const blocked = !canOpenWorkOrder(plan.status) ? "แผนนี้เสร็จ ยกเลิก หรือถูกพักล็อตแล้ว" : remaining <= 0 ? "ล็อตนี้เรียกเข้าครบแล้ว" : null;
  const justOpened = opened ? workOrders.find((wo) => wo.woNo === opened) : undefined;

  return (
    <section aria-label="ใบงาน" aria-busy={loading} className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      {error && <LoadError message={error} onRetry={reload} />}
      {justOpened && (
        <p role="status" className="rounded-panel border border-pass/40 bg-carbon-800 px-4 py-3 text-sm text-ti-200">
          เปิดใบงาน <span className="whitespace-nowrap font-mono font-semibold text-pass">{justOpened.woNo}</span> แล้ว — {WORK_ORDER_TYPE_LABELS[justOpened.type]} · Need {justOpened.qtyNeed} · QC {justOpened.assignees.length} คน
        </p>
      )}
      {totalReworks > 0 && (
        <div role="alert" className="flex items-center gap-3 rounded-panel border border-fail/40 bg-fail/10 px-4 py-3 text-sm text-fail">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-fail animate-pulse shrink-0" />
          <p>
            ค้าง <span className="font-semibold text-fail">Rework {totalReworks} เครื่อง</span> — ต้องแก้ไขและตรวจผ่านก่อนปิดใบงาน
          </p>
        </div>
      )}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-4">
        <dl className="grid w-full grid-cols-2 gap-2.5 text-center text-sm sm:grid-cols-4 lg:flex-1">
          <div className="rounded-control border border-carbon-700/60 bg-carbon-900/45 px-2.5 py-2.5">
            <dt className="whitespace-nowrap text-xs text-ti-400">ยอดล็อต</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ti-50">
              {plan.lotQty.toLocaleString("th-TH")}
            </dd>
          </div>
          <div className="rounded-control border border-carbon-700/60 bg-carbon-900/45 px-2.5 py-2.5">
            <dt className="whitespace-nowrap text-xs text-ti-400">เรียกเข้าแล้ว ({callIns} ครั้ง)</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ti-50">
              {plan.lotCalledTotal.toLocaleString("th-TH")}
            </dd>
          </div>
          <div className="rounded-control border border-carbon-700/60 bg-carbon-900/45 px-2.5 py-2.5">
            <dt className="whitespace-nowrap text-xs text-ti-400">คงเหลือ</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ti-50">
              {remaining.toLocaleString("th-TH")}
            </dd>
          </div>
          <div className="rounded-control border border-carbon-700/60 bg-carbon-900/45 px-2.5 py-2.5">
            <dt className="whitespace-nowrap text-xs text-ti-400">QC ตรวจ / เป้า</dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ti-50">
              {plan.qcDoneTotal} / {plan.qcRequired}
            </dd>
          </div>
        </dl>
        {canManage &&
          (blocked ? (
            <p className="text-center text-sm text-ti-500 lg:text-right">{blocked} — เปิดใบงานเพิ่มไม่ได้</p>
          ) : (
            <Link
              href={`/plans/${plan.id}/work-orders/new`}
              className="inline-flex h-11 w-full items-center justify-center whitespace-nowrap rounded-control app-primary-action bg-ember-500 px-4 text-sm font-semibold text-carbon-900 hover:bg-ember-400 lg:w-auto lg:shrink-0"
            >
              ＋ เปิดใบงาน ครั้งที่ {nextSeq}
            </Link>
          ))}
      </div>

      {workOrders.length === 0 ? (
        <p className="rounded-panel border border-dashed border-carbon-600 p-5 text-sm text-ti-400">
          ยังไม่มีใบงาน — เปิดใบงานทุกครั้งที่เรียกของเข้า (เลข {plan.planNo}-1, -2, …) แล้วเลือกผู้ตรวจ QC (ตั้งแต่ 1 คนขึ้นไป)
        </p>
      ) : (
        <>
          <div className="hidden overflow-x-auto app-panel rounded-panel border border-carbon-700 bg-carbon-800 md:block">
            <table className="w-full min-w-[960px] text-sm">
              <caption className="sr-only">ใบงานของแผน {plan.planNo}</caption>
              <thead className="bg-carbon-900 text-left text-xs text-ti-400">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">เลขใบงาน</th>
                  <th scope="col" className="px-3 py-2 font-medium">วันที่เรียกเข้า</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">เรียกเข้า</th>
                  <th scope="col" className="px-3 py-2 font-medium">ประเภท</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Need</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">ตรวจแล้ว</th>
                  <th scope="col" className="px-3 py-2 font-medium">QC ผู้รับผิดชอบ</th>
                  <th scope="col" className="px-3 py-2 font-medium">สถานะ</th>
                  {canManage && <th scope="col" className="px-3 py-2"><span className="sr-only">จัดการ</span></th>}
                </tr>
              </thead>
              <tbody>
                {workOrders.map((wo) => {
                  const isCancelled = wo.status === "CANCELLED";
                  return (
                    <tr
                      key={wo.id}
                      className={`border-t border-carbon-700 align-top transition-colors ${
                        isCancelled
                          ? "bg-carbon-900/50 text-ti-500 opacity-60"
                          : wo.woNo === opened
                            ? "bg-pass/10 text-ti-200"
                            : "text-ti-200 hover:bg-carbon-700/20"
                      }`}
                    >
                      <td className={`px-3 py-2 font-mono ${isCancelled ? "text-ti-500 line-through" : ""}`}>{wo.woNo}{wo.delegatedBy && <small className="block text-ember-300">จ่ายโดย {wo.delegatedBy}</small>}</td>
                      <td className="px-3 py-2">{dateText(wo.calledDate)}</td>
                      <td className="px-3 py-2 text-right font-mono">{wo.calledQty.toLocaleString("th-TH")}</td>
                      <td className="px-3 py-2">{WORK_ORDER_TYPE_LABELS[wo.type]}</td>
                      <td className="px-3 py-2 text-right font-mono">{wo.qtyNeed}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        <span>{wo.qtyDone}</span>
                        {!isCancelled && wo.reworkCount > 0 && (
                          <span className="ml-2 inline-flex items-center rounded bg-fail/20 px-1.5 py-0.5 text-xs font-semibold text-fail border border-fail/40" title={`มีงานค้าง Rework ${wo.reworkCount} เครื่อง`}>
                            แก้ {wo.reworkCount}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2"><People workOrder={wo} /></td>
                      <td className="px-3 py-2">
                        <WorkOrderStatusBadge workOrder={wo} planStatus={plan.status} />
                        {wo.cancelReason && <span className="mt-1 block text-xs text-ti-500">เหตุผล: {wo.cancelReason}</span>}
                      </td>
                      {canManage && <td className="px-3 py-2"><RowActions planId={plan.id} workOrder={wo} inspectors={inspectors} qaHref={qaHref} /></td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="space-y-3 md:hidden" aria-label={`ใบงานของแผน ${plan.planNo}`}>
            {workOrders.map((wo) => {
              const isCancelled = wo.status === "CANCELLED";
              return (
                <li
                  key={wo.id}
                  className={`space-y-2 rounded-panel border p-4 text-sm transition-colors ${
                    isCancelled
                      ? "border-carbon-700/60 bg-carbon-900/60 text-ti-500 opacity-60"
                      : wo.woNo === opened
                        ? "border-pass/50 bg-carbon-800 text-ti-200"
                        : "border-carbon-700 bg-carbon-800 text-ti-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={`font-mono font-semibold ${isCancelled ? "text-ti-500 line-through" : "text-ti-50"}`}>{wo.woNo}{wo.delegatedBy && <small className="block text-ember-300">จ่ายโดย {wo.delegatedBy}</small>}</span>
                    <WorkOrderStatusBadge workOrder={wo} planStatus={plan.status} />
                  </div>
                  <p className={isCancelled ? "text-ti-500" : ""}>{dateText(wo.calledDate)} · เรียกเข้า {wo.calledQty.toLocaleString("th-TH")} · {WORK_ORDER_TYPE_LABELS[wo.type]}</p>
                  <p className={`font-mono ${isCancelled ? "text-ti-500" : ""}`}>
                    Need {wo.qtyNeed} · ตรวจแล้ว {wo.qtyDone}
                    {!isCancelled && wo.reworkCount > 0 && (
                      <span className="ml-2 inline-flex items-center rounded bg-fail/20 px-1.5 py-0.2 text-xs font-semibold text-fail border border-fail/40">
                        ค้างแก้ {wo.reworkCount} เครื่อง
                      </span>
                    )}
                  </p>
                  <People workOrder={wo} />
                  {wo.cancelReason && <p className="text-xs text-ti-500">เหตุผลที่ยกเลิก: {wo.cancelReason}</p>}
                  {canManage && <RowActions planId={plan.id} workOrder={wo} inspectors={inspectors} qaHref={qaHref} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function People({ workOrder }: { workOrder: WorkOrderRow }) {
  const isCancelled = workOrder.status === "CANCELLED";
  const showActual = workOrder.type === "QC" && workOrder.qtyDone >= workOrder.qtyNeed &&
    (workOrder.status === "CLOSED" || assignmentsMet(workOrder));
  if (workOrder.type === "QA" && workOrder.assignees.length === 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-xs font-medium text-sky-300">
        ฝ่าย QA (สุ่มตรวจตาม AQL)
      </span>
    );
  }
  return (
    <ol className="space-y-1.5 text-xs">
      {workOrder.assignees.map((person) => {
        const target = showActual ? null : person.targetQty ?? null;
        const complete = person.reworkPending === 0 && (showActual || (target != null && person.doneQty >= target));
        return (
          <li key={person.userId} className="space-y-0.5">
            <div className={isCancelled ? "text-ti-500" : ""}>
              <span className="font-mono text-ti-500">{person.slot}.</span> {person.name}
              {person.slot === 1 && <span className="text-ti-500"> (หลัก)</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pl-4 font-mono">
              <span className={isCancelled ? "text-ti-500" : complete ? "text-emerald-300" : "text-ember-400"}>
                ตรวจแล้ว {person.doneQty}{target != null ? `/${target}` : ""} ตัว
              </span>
              {showActual && person.targetQty != null && <span className="text-ti-400">มอบหมาย {person.targetQty} ตัว</span>}
              {!isCancelled && complete && !showActual && <span className="rounded bg-emerald-500/15 px-1.5 text-emerald-300">✓ เสร็จแล้ว</span>}
              {!isCancelled && person.reworkPending > 0 && (
                <span className="rounded border border-fail/40 bg-fail/15 px-1.5 text-fail">รอแก้ {person.reworkPending}</span>
              )}
              {!isCancelled && person.rejectedQty > 0 && (
                <span className="rounded border border-carbon-600 px-1.5 text-ti-400">Reject {person.rejectedQty}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function RowActions({ planId, workOrder, inspectors, qaHref }: { planId: number; workOrder: WorkOrderRow; inspectors: Inspector[]; qaHref: string | null }) {
  if (workOrder.correctionLocked) return <span className="text-xs text-ember-300">แก้ไขโดย Admin เท่านั้น</span>;
  if (workOrder.type === "QA") {
    if (!qaHref) return null;
    return (
      <div className="flex justify-end">
        <Link
          href={qaHref}
          className="inline-flex h-8 items-center rounded-control border border-sky-500/40 bg-sky-500/10 px-2.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
        >
          ไปหน้าคิว QA →
        </Link>
      </div>
    );
  }
  const isComplete =
    workOrder.status === "SUBMITTED" ||
    workOrder.status === "CLOSED" ||
    (workOrder.status === "IN_PROGRESS" &&
      workOrder.type === "QC" &&
      workOrder.qtyDone >= workOrder.qtyNeed &&
      (workOrder.type !== "QC" || assignmentsMet(workOrder)) &&
      (workOrder.reworkCount ?? 0) === 0);

  if (!OPEN_WORK_ORDER_STATUSES.includes(workOrder.status) || isComplete) return null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <EditAssigneesButton
        planId={planId}
        workOrderId={workOrder.id}
        woNo={workOrder.woNo}
        calledQty={workOrder.calledQty}
        assignees={workOrder.assignees}
        inspectors={inspectors}
      />
      {!workOrderBlock(workOrder, "cancel") && <CancelWorkOrderButton planId={planId} workOrderId={workOrder.id} woNo={workOrder.woNo} calledQty={workOrder.calledQty} />}
    </div>
  );
}
