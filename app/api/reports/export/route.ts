import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { audit, auditContext } from "@/lib/auth/audit";
import { buildReportsIndexExcel, excelDownloadHeaders } from "@/lib/reports/excel";
import { loadReportsList } from "@/lib/reports/inspection-report";
import { loadReportQcCorrections } from "@/lib/reports/qc-corrections";
import { parseReportDateParam, parseReportIdParam } from "@/lib/reports/metrics";

/**
 * Exports the filtered `/reports` index list as an Excel (.xlsx) workbook (FR-RPT-07 / FR-RPT-08).
 */
export async function GET(request: Request) {
  const guard = await guardApi(request, { page: "reports", returnTo: "/reports" });
  if ("response" in guard) return guard.response;

  try {
    const url = new URL(request.url);
    const q = url.searchParams.get("q")?.trim() || undefined;
    const status = url.searchParams.get("status")?.trim() || undefined;
    const vendorId = parseReportIdParam(url.searchParams.get("vendorId"));
    const modelId = parseReportIdParam(url.searchParams.get("modelId"));
    const pumpTypeId = parseReportIdParam(url.searchParams.get("pumpTypeId"));
    const dateFrom = parseReportDateParam(url.searchParams.get("dateFrom"));
    const dateTo = parseReportDateParam(url.searchParams.get("dateTo"));
    const overdueParam = url.searchParams.get("overdue");
    const overdueOnly = overdueParam === "1" || overdueParam === "true" ? true : undefined;

    const data = await loadReportsList({
      q,
      status,
      vendorId,
      modelId,
      pumpTypeId,
      dateFrom,
      dateTo,
      overdueOnly,
    });

    const corrections = url.searchParams.get("showCorrections") === "1"
      ? await loadReportQcCorrections(data.reports.map(({ id }) => id)) : [];
    const buffer = buildReportsIndexExcel(data.reports, corrections);
    const today = new Date().toISOString().slice(0, 10);

    audit(
      {
        action: "reports.export_excel",
        employeeCode: guard.user.employeeCode,
        userId: guard.user.id,
        detail: { count: data.reports.length, status: status ?? "ALL", overdueOnly: Boolean(overdueOnly), format: "xlsx" },
      },
      auditContext(request.headers),
    );

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: excelDownloadHeaders(`QA_QC_System_Reports_${today}`),
    });
  } catch (error) {
    return dbFailure(error, "export reports index excel");
  }
}
