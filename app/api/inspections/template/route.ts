import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData, apiError } from "@/lib/api/response";
import { canInspectSide } from "@/lib/auth/roles";
import { getInspectionStore } from "@/lib/inspections/runtime";
import type { InspectionRole } from "@/lib/inspections/types";

/**
 * Load checklist template, items, and defect catalogs for an inspection (FR-QC-03).
 * Query parameters:
 * - planId: number (required)
 * - role: "QC" | "QA" (default: "QC")
 */
export async function GET(request: Request) {
  const guard = await guardApi(request, { page: "scan", returnTo: "/jobs" });
  if ("response" in guard) return guard.response;

  const url = new URL(request.url);
  const rawPlanId = url.searchParams.get("planId");
  const planId = rawPlanId ? Number(rawPlanId) : NaN;
  if (!Number.isFinite(planId) || planId <= 0) {
    return apiError(422, "กรุณาระบุ planId ให้ถูกต้อง");
  }

  const roleParam = url.searchParams.get("role");
  const role: InspectionRole = roleParam === "QA" ? "QA" : "QC";
  if (!canInspectSide(guard.user.roles, role, guard.user.programRole)) {
    return apiError(403, role === "QA" ? "บัญชีนี้ไม่มีสิทธิ์ดูแบบตรวจฝั่ง QA" : "บัญชีนี้ไม่มีสิทธิ์ดูแบบตรวจฝั่ง QC");
  }

  try {
    const store = getInspectionStore();
    const inspectionId = url.searchParams.get("inspectionId");
    const claim = inspectionId ? await store.findInspection(inspectionId) : null;
    if (claim && (claim.planId !== planId || claim.role !== role)) return apiError(404, "ไม่พบแบบตรวจสำหรับรายการนี้");
    const template = await store.getTemplate(planId, role, claim?.templateVersionId);
    if (!template) {
      return apiError(404, "ไม่พบแบบตรวจสำหรับแผนนี้");
    }
    return apiData(template);
  } catch (error) {
    return dbFailure(error, "load inspection template");
  }
}
