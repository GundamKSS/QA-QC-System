import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { PLAN_NOT_FOUND, planIdOf } from "@/lib/plans/api";
import { buildInspectionReportExcel, excelDownloadHeaders, type ReportScope } from "@/lib/reports/excel";
import { loadInspectionReport } from "@/lib/reports/inspection-report";

/**
 * Exports a single plan's Quality Inspection Report as a 2-sheet Excel workbook (.xlsx)
 * (Screen S15 / docs/02 FR-RPT-01, FR-RPT-07). Supports `?scope=ALL|QC|QA`.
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

  const rawScope = new URL(request.url).searchParams.get("scope")?.toUpperCase();
  const scope: ReportScope = rawScope === "QC" || rawScope === "QA" ? rawScope : "ALL";

  try {
    const report = new URL(request.url).searchParams.get("showCorrections") === "1"
      ? await loadInspectionReport(planId, true) : await loadInspectionReport(planId);
    if (!report) return apiError(404, PLAN_NOT_FOUND);

    const buffer = buildInspectionReportExcel(report, scope);
    const scopeSuffix = scope === "ALL" ? "" : `_${scope}`;
    const fileBase = `QIR_${report.plan.planNo}_${report.plan.modelCode}${scopeSuffix}`;

    audit(
      {
        action: "report.export_excel",
        employeeCode: guard.user.employeeCode,
        userId: guard.user.id,
        entity: { type: "plans", id: String(planId) },
        detail: { planNo: report.plan.planNo, modelCode: report.plan.modelCode, scope, format: "xlsx" },
      },
      auditContext(request.headers),
    );

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: excelDownloadHeaders(fileBase),
    });
  } catch (error) {
    return dbFailure(error, "export inspection report excel");
  }
}
