import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { actorIdOf, NO_ACCOUNT, PLAN_NOT_FOUND, planIdOf, revalidateWorkOrders } from "@/lib/plans/api";
import { fieldErrorMessage } from "@/lib/plans/form";
import { getPlanStore } from "@/lib/plans/runtime";
import { updatePlan, type EditPlanField } from "@/lib/plans/service";

function parseWholeNumber(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.replace(/,/g, "").trim();
  if (!trimmed) return null;
  return /^\d{1,9}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/**
 * Edit live plan header & lot details (UAT Slide 2):
 * lotQty, invoiceDate (or docDate for PO), receiptDate ("วันที่สินค้าเข้าโรงงาน"), and remarks.
 * Guarded by `plan-open` (QC Head, Admin). Audited with before → after.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const at = Date.now();
  const planId = planIdOf((await context.params).id);
  const guard = await guardApi(request, { page: "plan-open", returnTo: planId ? `/plans/${planId}` : "/plans" });
  if ("response" in guard) return guard.response;
  const { user: actor } = guard;
  if (!planId) return apiError(404, PLAN_NOT_FOUND, { at });

  const fields = await readFields(request);
  const lotQty = parseWholeNumber(fields.get("lotQty"));
  const invoiceDate = fields.get("invoiceDate");
  const docDate = fields.get("docDate");
  const receiptDate = fields.get("receiptDate");
  const remarks = fields.get("remarks");

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT, { at });
    const result = await updatePlan(
      getPlanStore(),
      {
        planId,
        lotQty,
        ...(invoiceDate !== null ? { invoiceDate } : {}),
        ...(docDate !== null ? { docDate } : {}),
        ...(receiptDate !== null ? { receiptDate } : {}),
        ...(remarks !== null ? { remarks } : {}),
      },
      { actorId },
    );

    if (result.kind === "not_found") return apiError(404, PLAN_NOT_FOUND, { at });
    if (result.kind === "plan_closed") {
      return apiError(409, "แผนที่ยกเลิกหรือเสร็จสมบูรณ์แล้วแก้ไขข้อมูลไม่ได้", { at });
    }
    if (result.kind === "lot_below_progress") {
      return apiError(
        409,
        `จำนวนล็อตต้องไม่น้อยกว่าจำนวนที่เรียกเข้าหรือตรวจไปแล้ว (${result.minimum.toLocaleString("th-TH")} เครื่อง)`,
        { at },
      );
    }
    if (result.kind === "invalid") {
      const fieldErrors = Object.fromEntries(
        (Object.entries(result.errors) as [EditPlanField, NonNullable<(typeof result.errors)[EditPlanField]>][]).map(
          ([field, error]) => [field, fieldErrorMessage(field, error)],
        ),
      );
      const firstMessage = Object.values(fieldErrors)[0] ?? "กรุณาแก้ช่องที่มีปัญหา";
      return apiError(422, firstMessage, { fieldErrors, at });
    }

    audit(
      {
        action: "plan.edit",
        employeeCode: actor.employeeCode,
        userId: actor.id,
        entity: { type: "plans", id: String(planId) },
        before: result.before,
        after: result.after,
        detail: { planNo: result.planNo, docId: result.docId, docNo: result.docNo },
      },
      auditContext(request.headers),
    );
  } catch (error) {
    return dbFailure(error, "plan edit", { at });
  }

  revalidateWorkOrders(planId);
  return apiJson({ status: "done", at });
}
