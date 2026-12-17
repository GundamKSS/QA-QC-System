import { revalidatePath } from "next/cache";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext, type AuditAction } from "@/lib/auth/audit";
import { actorIdOf, NO_ACCOUNT, PLAN_NOT_FOUND, planIdOf } from "@/lib/plans/api";
import { executeReportWorkflow } from "@/lib/reports/workflow";
import {
  canPerformReportAction,
  validateWorkflowPayload,
  type ReportWorkflowAction,
} from "@/lib/reports/workflow-rules";

const AUDIT_ACTION_BY_WORKFLOW: Record<ReportWorkflowAction, AuditAction> = {
  qc_review: "report.qc_review",
  submit_report_review: "report.submit_review",
  approve: "report.approve",
  reopen: "report.reopen",
  return_unit: "report.return_unit",
};

const FORBIDDEN_MESSAGE: Record<ReportWorkflowAction, string> = {
  qc_review: "เฉพาะหัวหน้า QC (QC Head) หรือผู้ดูแลระบบเท่านั้นที่ตรวจทานและส่งต่อรายงาน QC ได้",
  submit_report_review: "เฉพาะหัวหน้า QC/QA หรือผู้ดูแลระบบเท่านั้นที่ส่งรายงานเข้าขั้นตอนรออนุมัติได้",
  approve: "เฉพาะหัวหน้า QA (QA Head) หรือผู้ดูแลระบบเท่านั้นที่อนุมัติและล็อกรายงานได้",
  reopen: "เฉพาะหัวหน้า QA (QA Head) หรือผู้ดูแลระบบเท่านั้นที่เปิดรายงานที่อนุมัติแล้วใหม่ได้",
  return_unit: "เฉพาะหัวหน้า QC/QA หรือผู้ดูแลระบบเท่านั้นที่ตีกลับเครื่องให้ผู้ตรวจแก้ไขได้",
};

/**
 * Sensitive Report Review / Approval / Lock / Reopen / Return-Unit Workflow (FR-RPT-05, FR-RPT-06, BR-13).
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const at = Date.now();
  const planId = planIdOf((await context.params).id);
  const guard = await guardApi(request, {
    page: "reports",
    returnTo: planId ? `/plans/${planId}/report` : "/reports",
  });
  if ("response" in guard) return guard.response;
  if (planId === null) return apiError(404, PLAN_NOT_FOUND, { at });

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiError(400, "ข้อมูลที่ส่งมาไม่ถูกต้อง", { at });
  }

  const parsed = validateWorkflowPayload(rawBody);
  if (!parsed.ok) {
    return apiError(422, parsed.message, { at });
  }

  const { payload } = parsed;
  const { user: actor } = guard;
  if (!canPerformReportAction(actor.roles, payload.action, actor.programRole)) {
    return apiError(403, FORBIDDEN_MESSAGE[payload.action], { at });
  }

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT, { at });

    const outcome = await executeReportWorkflow({
      planId,
      payload,
      actorId,
      actorName: actor.fullName || actor.employeeCode,
    });

    switch (outcome.kind) {
      case "not_found":
        return apiError(404, PLAN_NOT_FOUND, { at });
      case "unit_not_found":
        return apiError(404, "ไม่พบรายการตรวจเครื่อง (Serial) ที่ระบุในแผนนี้", { at });
      case "unit_not_completed":
        return apiError(409, "เครื่องนี้กำลังอยู่ในสถานะกำลังตรวจ/ตีกลับอยู่แล้ว ไม่สามารถตีกลับซ้ำได้", { at });
      case "invalid_status":
        return apiError(409, outcome.message, { at });
      case "quota_not_met":
        return apiError(
          409,
          `ยังตรวจฝั่ง ${outcome.side} ไม่ครบยอด (${outcome.done}/${outcome.required} เครื่อง) — ต้องตรวจครบก่อนดำเนินการ`,
          { at },
        );
      case "rework_pending":
        return apiError(
          409,
          `ยังมีเครื่องรอแก้ไข (Rework) ค้างอยู่ ${outcome.count} เครื่อง — ต้องปิดงาน Rework ให้ครบก่อน`,
          { at },
        );
      case "returns_pending":
        return apiError(
          409,
          `ยังมีเครื่องที่ตีกลับให้ผู้ตรวจแก้ไขค้างอยู่ ${outcome.count} เครื่อง — ต้องรอให้ผู้ตรวจส่งกลับก่อน`,
          { at },
        );
      case "admin_editing_pending":
        return apiError(
          409,
          `มีเครื่องกำลังแก้ไขเช็กลิสต์โดย Admin ค้างอยู่ ${outcome.count} เครื่อง — ต้องรอให้ Admin บันทึกเสร็จก่อนดำเนินการ`,
          { at },
        );
      case "done": {
        audit(
          {
            action: AUDIT_ACTION_BY_WORKFLOW[payload.action],
            employeeCode: actor.employeeCode,
            userId: actor.id,
            entity: { type: "plans", id: String(planId) },
            before: { status: outcome.fromStatus },
            after: { status: outcome.toStatus },
            detail: {
              planNo: outcome.planNo,
              action: payload.action,
              ...(outcome.serialPump ? { serialPump: outcome.serialPump } : {}),
              ...(outcome.dueAt ? { dueAt: outcome.dueAt } : {}),
              ...("reason" in payload ? { reason: payload.reason } : {}),
              ...("remarks" in payload && payload.remarks ? { remarks: payload.remarks } : {}),
            },
          },
          auditContext(request.headers),
        );

        revalidatePath(`/plans/${planId}/report`);
        revalidatePath(`/plans/${planId}`);
        revalidatePath("/reports");
        revalidatePath("/qa-queue");

        return apiJson({
          status: "done",
          at,
          planId: outcome.planId,
          planNo: outcome.planNo,
          fromStatus: outcome.fromStatus,
          toStatus: outcome.toStatus,
          ...(outcome.serialPump ? { serialPump: outcome.serialPump } : {}),
          ...(outcome.dueAt ? { dueAt: outcome.dueAt } : {}),
        });
      }
    }
  } catch (error) {
    return dbFailure(error, "report workflow action", { at });
  }
}
