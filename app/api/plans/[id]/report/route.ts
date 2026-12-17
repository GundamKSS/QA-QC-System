import { revalidatePath } from "next/cache";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { readQuery } from "@/lib/api/query";
import { apiData, apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { actorIdOf, NO_ACCOUNT, PLAN_NOT_FOUND, planIdOf } from "@/lib/plans/api";
import { loadInspectionReport, loadInspectionReportDetails, loadInspectionReportOverview, savePlanDefectSummaries } from "@/lib/reports/inspection-report";
import { loadReportQcCorrections } from "@/lib/reports/qc-corrections";
import { parseDefectSummaryPayload } from "@/lib/reports/metrics";

const SUMMARY_EDITOR_ROLES = new Set([
  "ADMIN",
  "QC_HEAD",
  "QA_HEAD",
  "QC_INSPECTOR",
  "QA_INSPECTOR",
]);

/**
 * Official QC/QA Inspection Report data for a plan (Screen S15 / docs/02 FR-RPT-01..08).
 * Provides certificate data, QC/QA summaries, defect statistics, photos, and digital sign-offs.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const planId = planIdOf((await context.params).id);
  const guard = await guardApi(request, {
    page: "reports",
    returnTo: planId ? `/plans/${planId}/report` : "/reports",
  });
  if ("response" in guard) return guard.response;
  if (planId === null) return apiError(404, PLAN_NOT_FOUND);

  const { section, showCorrections } = readQuery(request);
  if (section !== undefined && section !== "overview" && section !== "details") {
    return apiError(422, "ส่วนของรายงานที่ระบุไม่ถูกต้อง");
  }

  try {
    const report = section === "overview"
      ? await loadInspectionReportOverview(planId)
      : section === "details" ? await loadInspectionReportDetails(planId)
        : showCorrections === "1" ? await loadInspectionReport(planId, true) : await loadInspectionReport(planId);
    if (!report) return apiError(404, PLAN_NOT_FOUND);

    return apiData(section === "details" && showCorrections === "1"
      ? { ...report, qcCorrections: await loadReportQcCorrections([planId]) } : report);
  } catch (error) {
    return dbFailure(error, "inspection report data");
  }
}

/**
 * Save per-plan per-defect QIR Section 3 summary fields (UAT Slide 5):
 * fixMethod, recommendation, materialCost, partsCost, laborCost.
 */
export async function PUT(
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

  const { user: actor } = guard;
  const canEdit =
    actor.programRole === "DEV" ||
    actor.roles.some((role) => SUMMARY_EDITOR_ROLES.has(role));
  if (!canEdit) {
    return apiError(403, "เฉพาะฝ่าย QC / QA หรือผู้ดูแลระบบเท่านั้นที่บันทึกสรุปผลการแก้ไขได้", { at });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiError(400, "ข้อมูลที่ส่งมาไม่ถูกต้อง", { at });
  }

  const parsed = parseDefectSummaryPayload(rawBody);
  if (!parsed.ok) {
    return apiError(422, parsed.message, { at });
  }

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT, { at });

    const saved = await savePlanDefectSummaries(planId, parsed.items, actorId);
    if (saved.kind === "not_found") {
      return apiError(404, PLAN_NOT_FOUND, { at });
    }
    if (saved.kind === "locked") {
      return apiError(
        409,
        `รายงานแผน ${saved.planNo} อนุมัติและล็อกแล้ว — ต้องให้ QA Head กดเปิดรายงานใหม่พร้อมเหตุผลก่อนจึงจะแก้ไขได้`,
        { at },
      );
    }

    audit(
      {
        action: "report.defect_summary",
        employeeCode: actor.employeeCode,
        userId: actor.id,
        entity: { type: "plans", id: String(planId) },
        after: { updatedCount: parsed.items.length },
        detail: {
          planNo: saved.planNo,
          defectIds: parsed.items.map((item) => item.defectId),
        },
      },
      auditContext(request.headers),
    );
  } catch (error) {
    return dbFailure(error, "save report defect summaries", { at });
  }

  revalidatePath(`/plans/${planId}/report`);
  return apiJson({ status: "done", at });
}
