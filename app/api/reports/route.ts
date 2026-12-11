import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData } from "@/lib/api/response";
import { loadReportsList } from "@/lib/reports/inspection-report";
import { parseReportDateParam, parseReportIdParam } from "@/lib/reports/metrics";

/**
 * Global quality inspection reports index (Screen S15 list / docs/02 FR-RPT-08).
 * Provides searchable and filterable list of plans with inspection metrics, Serial lookup, and SLA aging.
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

    return apiData(data);
  } catch (error) {
    return dbFailure(error, "reports list");
  }
}
