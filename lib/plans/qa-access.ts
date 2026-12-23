import type { Role } from "@/lib/auth/types";
import type { PlanStatus, WorkOrderStatus, WorkOrderType } from "@/lib/plans/rules";

/**
 * Statuses that QA Head may always read once a plan has been handed off to QA
 * (including REPORT_REVIEW for report approval and post-QA terminal states).
 */
export const QA_ONLY_READABLE_STATUSES: readonly PlanStatus[] = [
  "QA_PENDING",
  "QA_IN_PROGRESS",
  "REPORT_REVIEW",
  "COMPLETED",
  "ON_HOLD",
  "QA_LOT_REJECTED",
];

export const QA_FORBIDDEN_PLAN_MESSAGE =
  "แผนตรวจนี้ยังอยู่ในขั้นตอนของฝ่าย QC (ยังไม่ได้กดส่งต่องานมาให้ฝ่าย QA)";

/** True for QA_HEAD users without QC_HEAD or ADMIN privileges. */
export function isQaOnlyPlanReader(roles: readonly Role[]): boolean {
  return (
    roles.includes("QA_HEAD") &&
    !roles.includes("QC_HEAD") &&
    !roles.includes("ADMIN")
  );
}

/**
 * A QA work order counts as active/substantive unless it was cancelled or recalled before
 * any inspection started (RECALL_FROM_QA marks it CLOSED with qty_done = 0).
 */
export function isActiveQaWorkOrder(wo: {
  type: WorkOrderType;
  status: WorkOrderStatus;
  qtyDone: number;
}): boolean {
  return wo.type === "QA" && wo.status !== "CANCELLED" && !(wo.status === "CLOSED" && wo.qtyDone === 0);
}

/**
 * Shared read scope for QA_HEAD across `/plans?tab=qa`, plan detail, work-order list,
 * and plan inspections. Matches the queue visibility rule: a plan pulled back to
 * QC_IN_PROGRESS stays visible only if QA had already accepted it or has a substantive QA work order.
 */
export function isQaVisiblePlan(input: {
  status: PlanStatus;
  qaAcceptedAt?: Date | string | null;
  hasActiveQaWorkOrder?: boolean;
}): boolean {
  if ((QA_ONLY_READABLE_STATUSES as readonly string[]).includes(input.status)) {
    return true;
  }
  return (
    input.status === "QC_IN_PROGRESS" &&
    (Boolean(input.qaAcceptedAt) || Boolean(input.hasActiveQaWorkOrder))
  );
}
