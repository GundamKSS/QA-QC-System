import "server-only";
import { getInspectionStore } from "@/lib/inspections/runtime";
import type { InspectorProgress, PendingReworkItem } from "@/lib/inspections/types";
import { isActiveQaWorkOrder, isQaVisiblePlan } from "./qa-access";
import { getPlanStore } from "./runtime";
import type { Inspector, WorkOrder } from "./store";

/**
 * The work orders of one plan for `GET /api/plans/[id]/work-order-list` (docs/16 §3): one row per call-in, plus —
 * for whoever may open, re-assign and cancel them — the inspectors to pick from. The browser side
 * (components/plans) imports only the types from this file, never a value — it reaches the database.
 */

/** A work order as the plan page's "ใบงาน" tab draws it. */
export type WorkOrderAssigneeRow = WorkOrder["assignees"][number] & {
  doneQty: number;
  passedQty: number;
  reworkPending: number;
  rejectedQty: number;
};

export type WorkOrderRow = Omit<
  Pick<WorkOrder, "id" | "seq" | "woNo" | "type" | "calledQty" | "calledDate" | "qtyNeed" | "qtyDone" | "status" | "cancelReason" | "assignees">,
  "assignees"
> & { delegatedBy?: string; correctionLocked?: boolean; reworkCount: number; assignees: WorkOrderAssigneeRow[] };

export type WorkOrderListPayload = {
  workOrders: WorkOrderRow[];
  /** Empty unless the person may manage work orders (`work-order`: QC Head, Admin). */
  inspectors: Inspector[];
};

export type WorkOrderListResult =
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "loaded"; payload: WorkOrderListPayload };

const toRow = (wo: WorkOrder, reworkCount = 0, progress?: Map<string, InspectorProgress>): WorkOrderRow => ({
  ...(wo.delegatedBy && { delegatedBy: wo.delegatedBy }),
  id: wo.id,
  seq: wo.seq,
  woNo: wo.woNo,
  type: wo.type,
  calledQty: wo.calledQty,
  calledDate: wo.calledDate,
  qtyNeed: wo.qtyNeed,
  qtyDone: wo.qtyDone,
  status: wo.status,
  cancelReason: wo.cancelReason,
  assignees: wo.assignees.map((person) => {
    const p = progress?.get(`${wo.id}:${person.userId}`);
    return { ...person, doneQty: p?.done ?? 0, passedQty: p?.passed ?? 0, reworkPending: p?.reworkPending ?? 0, rejectedQty: p?.rejected ?? 0 };
  }),
  reworkCount,
});

/** Throws the database's own errors; the route turns them into a 503. */
export async function loadWorkOrderList(
  planId: number,
  canManage: boolean,
  options?: { restrictToQa?: boolean },
): Promise<WorkOrderListResult> {
  const store = getPlanStore();
  const plan = await store.getPlan(planId);
  if (!plan) return { kind: "not_found" };
  const orders = await store.workOrdersOf(plan.id);
  if (
    options?.restrictToQa &&
    !isQaVisiblePlan({
      status: plan.status,
      qaAcceptedAt: plan.qaAcceptedAt,
      hasActiveQaWorkOrder: orders.some(isActiveQaWorkOrder),
    })
  ) {
    return { kind: "forbidden" };
  }
  const workOrders = orders.filter((wo) =>
    !(plan.status === "QC_REVIEW" && wo.type === "QA" && wo.status === "CLOSED" && wo.qtyDone === 0),
  );
  let reworks: PendingReworkItem[] = [];
  let progress: Map<string, InspectorProgress> | undefined;
  try {
    const inspectionStore = getInspectionStore();
    [reworks, progress] = await Promise.all([
      inspectionStore.getPendingReworks(),
      inspectionStore.getInspectorProgress ? inspectionStore.getInspectorProgress(workOrders.map((wo) => wo.id)) : Promise.resolve(undefined),
    ]);
  } catch {
    reworks = [];
  }
  const reworkMap = new Map<string, number>();
  for (const rw of reworks) {
    if (rw.planId === planId) {
      reworkMap.set(rw.workOrderId, (reworkMap.get(rw.workOrderId) ?? 0) + 1);
    }
  }

  return {
    kind: "loaded",
    payload: {
      workOrders: workOrders.map((wo) => toRow(wo, reworkMap.get(wo.id) ?? 0, progress)),
      inspectors: canManage ? await store.listInspectors() : [],
    },
  };
}
