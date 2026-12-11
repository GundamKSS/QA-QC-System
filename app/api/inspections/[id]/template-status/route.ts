import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData, apiError } from "@/lib/api/response";
import { actorIdOf, NO_ACCOUNT } from "@/lib/inspections/api";
import { getInspectionStore } from "@/lib/inspections/runtime";
import {
  computeTemplateDiff,
  type InspectionTemplateStatus,
  type TemplateVersionSummary,
} from "@/lib/inspections/template-sync";

/**
 * Check whether an in-progress unit inspection has a newer template version (same template)
 * or has been reassigned to a completely different template by Head QC / Admin.
 *
 * Optional query param:
 * - currentVersionId: versionId currently loaded in the inspector's runner UI.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const guard = await guardApi(request, { page: "scan", returnTo: "/scan" });
  if ("response" in guard) return guard.response;
  const { user: actor } = guard;

  const { id: rawId } = await context.params;
  const inspectionId = rawId?.trim();
  if (!inspectionId) {
    return apiError(422, "กรุณาระบุ inspectionId");
  }

  const url = new URL(request.url);
  const rawCurrentVersionId = url.searchParams.get("currentVersionId");
  const parsedCurrentVersionId =
    rawCurrentVersionId && /^\d+$/.test(rawCurrentVersionId.trim())
      ? Number(rawCurrentVersionId.trim())
      : undefined;

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT);

    const store = getInspectionStore();
    const claim = await store.findInspection(inspectionId);
    if (!claim || claim.inspectorId !== actorId) {
      return apiError(404, "ไม่พบรายการตรวจนี้ หรือไม่มีสิทธิ์เข้าถึง");
    }

    if (claim.status !== "IN_PROGRESS") {
      return apiError(409, "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ");
    }

    const activeVersionId = parsedCurrentVersionId ?? claim.templateVersionId;
    const currentTemplate = await store.getTemplate(claim.planId, claim.role, activeVersionId);
    if (!currentTemplate) {
      return apiError(404, "ไม่พบแบบตรวจปัจจุบันของรายการนี้");
    }

    let latestMeta: TemplateVersionSummary | null = null;
    if (store.getLatestTemplateVersion) {
      latestMeta = await store.getLatestTemplateVersion(claim.planId, claim.role);
    } else {
      const latestTpl = await store.getTemplate(claim.planId, claim.role);
      if (latestTpl) {
        latestMeta = {
          templateId: latestTpl.template.id,
          templateCode: latestTpl.template.code,
          templateName: latestTpl.template.name,
          versionId: latestTpl.template.versionId,
          versionNo: latestTpl.template.versionNo,
          publishedAt: null,
          publishedByName: null,
        };
      }
    }

    if (!latestMeta) {
      return apiError(404, "ไม่พบแบบตรวจล่าสุดสำหรับแผนนี้");
    }

    const currentSummary: TemplateVersionSummary = {
      templateId: currentTemplate.template.id,
      templateCode: currentTemplate.template.code,
      templateName: currentTemplate.template.name,
      versionId: currentTemplate.template.versionId,
      versionNo: currentTemplate.template.versionNo,
    };

    if (currentSummary.versionId === latestMeta.versionId) {
      const payload: InspectionTemplateStatus = {
        kind: "up_to_date",
        current: currentSummary,
        latest: latestMeta,
        diff: null,
      };
      return apiData(payload);
    }

    if (currentSummary.templateId === latestMeta.templateId) {
      const latestTemplate = await store.getTemplate(claim.planId, claim.role, latestMeta.versionId);
      const diff = latestTemplate ? computeTemplateDiff(currentTemplate, latestTemplate) : null;
      const payload: InspectionTemplateStatus = {
        kind: "same_template_updated",
        current: currentSummary,
        latest: latestMeta,
        diff,
      };
      return apiData(payload);
    }

    const payload: InspectionTemplateStatus = {
      kind: "different_template",
      current: currentSummary,
      latest: latestMeta,
      diff: null,
    };
    return apiData(payload);
  } catch (error) {
    return dbFailure(error, "check inspection template status");
  }
}
