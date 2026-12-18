import { revalidatePath } from "next/cache";
import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { actorIdOf, NO_ACCOUNT, planIdOf, PLAN_NOT_FOUND, revalidateWorkOrders } from "@/lib/plans/api";
import { recallFromQa } from "@/lib/plans/recall-from-qa";
import { getPlanStore } from "@/lib/plans/runtime";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const at = Date.now();
  const planId = planIdOf((await context.params).id);
  const guard = await guardApi(request, { page: "plans", returnTo: planId ? `/plans/${planId}` : "/plans" });
  if ("response" in guard) return guard.response;
  const { user } = guard;
  if (!user.roles.includes("QC_HEAD")) return apiError(403, "เฉพาะหัวหน้า QC เท่านั้นที่ดึงงานกลับได้", { at });
  if (!planId) return apiError(404, PLAN_NOT_FOUND, { at });

  const reason = (await readFields(request)).get("reason")?.trim();
  if (!reason || reason.length > 400) return apiError(422, "กรุณาระบุเหตุผลที่ดึงงานกลับไม่เกิน 400 ตัวอักษร", { at });

  try {
    const actorId = await actorIdOf(user);
    if (!actorId) return apiError(403, NO_ACCOUNT, { at });
    const result = await recallFromQa(getPlanStore(), planId, reason, actorId);
    if (result.kind === "not_found") return apiError(404, PLAN_NOT_FOUND, { at });
    if (result.kind === "conflict") {
      return apiError(409, "QA รับงานแล้วหรือสถานะแผนเปลี่ยนไป กรุณารีเฟรชหน้าจอ", { at });
    }
    audit({
      action: "plan.recall_from_qa",
      employeeCode: user.employeeCode,
      userId: user.id,
      entity: { type: "plans", id: String(planId) },
      before: { status: "QA_PENDING" },
      after: { status: "QC_REVIEW" },
      detail: { planNo: result.planNo, reason },
    }, auditContext(request.headers));
    revalidateWorkOrders(planId);
    revalidatePath("/qa-queue");
    return apiJson({ status: "done", planNo: result.planNo, to: "QC_REVIEW", at });
  } catch (error) {
    return dbFailure(error, "recall plan from QA", { at });
  }
}
