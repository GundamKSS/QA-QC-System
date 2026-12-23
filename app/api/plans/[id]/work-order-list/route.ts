import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData, apiError } from "@/lib/api/response";
import { canAccessPage } from "@/lib/auth/page-access";
import { PLAN_NOT_FOUND, planIdOf } from "@/lib/plans/api";
import { isQaOnlyPlanReader, QA_FORBIDDEN_PLAN_MESSAGE } from "@/lib/plans/qa-access";
import { loadWorkOrderList } from "@/lib/plans/work-order-list";

/**
 * The work orders of one plan (the "ใบงาน" tab of `/plans/[id]`); whoever may manage work orders also gets the
 * inspectors to pick from. Same gate as the plan page; 404 for an id that can't be a plan or a plan that doesn't
 * exist (after the gate). Reads only, so no origin check. Answers `WorkOrderListPayload` (`lib/plans/work-order-list.ts`).
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const planId = planIdOf((await context.params).id);
  const guard = await guardApi(request, { page: "plans", returnTo: planId ? `/plans/${planId}?tab=work` : "/plans" });
  if ("response" in guard) return guard.response;
  if (planId === null) return apiError(404, PLAN_NOT_FOUND);
  try {
    const canManage = canAccessPage(guard.user.roles, "work-order", guard.user.programRole);
    const restrictToQa = isQaOnlyPlanReader(guard.user.roles);
    const result = restrictToQa
      ? await loadWorkOrderList(planId, canManage, { restrictToQa: true })
      : await loadWorkOrderList(planId, canManage);
    if (result.kind === "not_found") return apiError(404, PLAN_NOT_FOUND);
    if (result.kind === "forbidden") return apiError(403, QA_FORBIDDEN_PLAN_MESSAGE);
    if (!guard.user.roles.includes("ADMIN")) {
      for (const order of result.payload.workOrders) if (order.delegatedBy) order.correctionLocked = true;
    }
    return apiData(result.payload);
  } catch (error) {
    return dbFailure(error, "work order list");
  }
}
