import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { actorIdOf, NO_ACCOUNT, revalidateInspections } from "@/lib/inspections/api";
import {
  emptyInspectionDraft,
  parseInspectionDraft,
  pickLatestInspectionDraft,
  type StoredInspectionDraft,
} from "@/lib/inspections/draft";
import { normalizeUnitPhotos } from "@/lib/inspections/rules";
import { getInspectionStore } from "@/lib/inspections/runtime";
import { migrateInspectionDraftToTemplate } from "@/lib/inspections/template-sync";

/**
 * Sync an in-progress unit inspection to the latest template version for its plan/model:
 * - mode = "merge": same template updated (e.g. Head QC added a defect / step in v2) ->
 *   migrates the inspector's existing answers/checks/photos to the new version without starting over.
 * - mode = "reset": switched to a completely different template ->
 *   clears old draft answers and binds the inspection to the new template so the inspector can start fresh.
 */
export async function POST(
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

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return apiError(422, "รูปแบบข้อมูลไม่ถูกต้อง");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return apiError(400, "รูปแบบข้อมูล JSON ไม่ถูกต้อง");
  }

  const mode = body.mode === "merge" || body.mode === "reset" ? body.mode : null;
  if (!mode) {
    return apiError(422, "กรุณาระบุโหมดการอัปเดต (merge หรือ reset)");
  }

  const clientCurrentVersionId =
    typeof body.currentVersionId === "number" && Number.isSafeInteger(body.currentVersionId) && body.currentVersionId > 0
      ? body.currentVersionId
      : undefined;

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT);

    const store = getInspectionStore();
    if (!store.syncInspectionTemplate) {
      return apiError(500, "ระบบไม่รองรับการอัปเดตแบบตรวจระหว่างตรวจ");
    }

    const claim = await store.findInspection(inspectionId);
    if (!claim || claim.inspectorId !== actorId) {
      return apiError(404, "ไม่พบรายการตรวจนี้ หรือไม่มีสิทธิ์อัปเดตแบบตรวจ");
    }
    if (claim.status !== "IN_PROGRESS") {
      return apiError(409, "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ");
    }

    const latestMeta = store.getLatestTemplateVersion
      ? await store.getLatestTemplateVersion(claim.planId, claim.role)
      : null;
    const latestTemplate = await store.getTemplate(
      claim.planId,
      claim.role,
      latestMeta?.versionId,
    );
    if (!latestTemplate) {
      return apiError(404, "ไม่พบแบบตรวจล่าสุดสำหรับแผนนี้");
    }

    const fromVersionId = clientCurrentVersionId ?? claim.templateVersionId;
    const oldTemplate = await store.getTemplate(claim.planId, claim.role, fromVersionId);
    if (!oldTemplate) {
      return apiError(404, "ไม่พบแบบตรวจเดิมของรายการนี้");
    }

    if (mode === "merge") {
      if (oldTemplate.template.id !== latestTemplate.template.id) {
        return apiError(
          409,
          `รุ่นนี้ถูกเปลี่ยนไปใช้เทมเพลต "${latestTemplate.template.name}" แล้ว กรุณายืนยันเริ่มตรวจใหม่ในเทมเพลตใหม่`,
        );
      }

      const clientDraft =
        body.draft && typeof body.draft === "object" && !Array.isArray(body.draft)
          ? parseInspectionDraft(JSON.stringify(body.draft))
          : emptyInspectionDraft();
      const serverStored = (await store.getDraft?.(inspectionId, actorId)) ?? null;
      const effectiveDraft = pickLatestInspectionDraft(clientDraft, serverStored?.draft ?? null);
      const clientPhotos = normalizeUnitPhotos(body.unitPhotos);
      const unitPhotos = clientPhotos.length > 0 ? clientPhotos : (serverStored?.unitPhotos ?? []);

      const nowIso = new Date().toISOString();
      const migrated = migrateInspectionDraftToTemplate(
        oldTemplate,
        latestTemplate,
        effectiveDraft,
        nowIso,
      );

      const storedPayload: StoredInspectionDraft = {
        draft: migrated.draft,
        unitPhotos,
        updatedAt: nowIso,
      };

      const synced = await store.syncInspectionTemplate({
        inspectionId,
        inspectorId: actorId,
        targetVersionId: latestTemplate.template.versionId,
        draft: storedPayload,
        clearDraft: false,
      });

      if (!synced) {
        return apiError(409, "ไม่สามารถอัปเดตแบบตรวจได้ (รายการตรวจอาจถูกปิดหรือยกเลิกไปแล้ว)");
      }

      audit(
        {
          action: "unit_inspection.template_sync",
          employeeCode: actor.employeeCode,
          userId: actor.id,
          entity: { type: "unit_inspections", id: inspectionId },
          detail: {
            mode: "merge",
            templateId: latestTemplate.template.id,
            fromVersionId: oldTemplate.template.versionId,
            fromVersionNo: oldTemplate.template.versionNo,
            toVersionId: latestTemplate.template.versionId,
            toVersionNo: latestTemplate.template.versionNo,
            addedDefectCount: migrated.diff.addedDefectCount,
            addedItemCount: migrated.diff.addedItemCount,
            preservedItemCount: migrated.preservedItemCount,
          },
        },
        auditContext(request.headers),
      );

      revalidateInspections();
      return apiJson({
        status: "synced",
        mode: "merge",
        template: latestTemplate,
        draft: migrated.draft,
        unitPhotos,
        diff: migrated.diff,
        preservedItemCount: migrated.preservedItemCount,
        reopenedStepSeqs: migrated.reopenedStepSeqs,
        nextCurrentIndex: migrated.nextCurrentIndex,
      });
    }

    // mode === "reset": switching to a new template cleanly resets draft while keeping the claim
    const synced = await store.syncInspectionTemplate({
      inspectionId,
      inspectorId: actorId,
      targetVersionId: latestTemplate.template.versionId,
      draft: null,
      clearDraft: true,
    });

    if (!synced) {
      return apiError(409, "ไม่สามารถเปลี่ยนแบบตรวจได้ (รายการตรวจอาจถูกปิดหรือยกเลิกไปแล้ว)");
    }

    audit(
      {
        action: "unit_inspection.template_sync",
        employeeCode: actor.employeeCode,
        userId: actor.id,
        entity: { type: "unit_inspections", id: inspectionId },
        detail: {
          mode: "reset",
          fromTemplateId: oldTemplate.template.id,
          fromTemplateName: oldTemplate.template.name,
          fromVersionId: oldTemplate.template.versionId,
          toTemplateId: latestTemplate.template.id,
          toTemplateName: latestTemplate.template.name,
          toVersionId: latestTemplate.template.versionId,
        },
      },
      auditContext(request.headers),
    );

    revalidateInspections();
    return apiJson({
      status: "synced",
      mode: "reset",
      template: latestTemplate,
      draft: emptyInspectionDraft(),
      unitPhotos: [],
    });
  } catch (error) {
    return dbFailure(error, "sync inspection template");
  }
}
