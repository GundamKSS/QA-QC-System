import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData, apiError, apiJson } from "@/lib/api/response";
import { actorIdOf, NO_ACCOUNT } from "@/lib/inspections/api";
import {
  emptyInspectionDraft,
  parseInspectionDraft,
  type StoredInspectionDraft,
} from "@/lib/inspections/draft";
import { normalizeUnitPhotos } from "@/lib/inspections/rules";
import { getInspectionStore } from "@/lib/inspections/runtime";

/**
 * Load the inspector's saved draft for an in-progress unit inspection (cross-device resume).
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

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT);

    const store = getInspectionStore();
    const existing = await store.findInspection(inspectionId);
    if (!existing || existing.inspectorId !== actorId) {
      return apiError(404, "ไม่พบรายการตรวจนี้ หรือไม่มีสิทธิ์เข้าถึง");
    }

    if (existing.status !== "IN_PROGRESS") {
      return apiData({ draft: null, unitPhotos: [], updatedAt: null });
    }

    const stored = (await store.getDraft?.(inspectionId, actorId)) ?? null;
    return apiData({
      draft: stored?.draft ?? null,
      unitPhotos: stored?.unitPhotos ?? [],
      updatedAt: stored?.updatedAt ?? null,
    });
  } catch (error) {
    return dbFailure(error, "load inspection draft");
  }
}

/**
 * Save/sync the inspector's in-progress checklist draft to the database so it can be resumed on any device.
 */
export async function PUT(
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
      return apiError(422, "รูปแบบข้อมูลฉบับร่างไม่ถูกต้อง");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return apiError(400, "รูปแบบข้อมูล JSON ไม่ถูกต้อง");
  }

  const draftInput =
    body.draft && typeof body.draft === "object" && !Array.isArray(body.draft)
      ? body.draft
      : null;
  if (!draftInput) {
    return apiError(422, "กรุณาระบุข้อมูลฉบับร่าง (draft)");
  }

  const parsedDraft = parseInspectionDraft(JSON.stringify(draftInput));
  const unitPhotos = normalizeUnitPhotos(body.unitPhotos);
  const updatedAt =
    typeof body.updatedAt === "string" && !Number.isNaN(Date.parse(body.updatedAt))
      ? body.updatedAt
      : parsedDraft.updatedAt && !Number.isNaN(Date.parse(parsedDraft.updatedAt))
        ? parsedDraft.updatedAt
        : new Date().toISOString();

  const storedPayload: StoredInspectionDraft = {
    draft: { ...emptyInspectionDraft(), ...parsedDraft, updatedAt },
    unitPhotos,
    updatedAt,
  };

  try {
    const actorId = await actorIdOf(actor);
    if (!actorId) return apiError(403, NO_ACCOUNT);

    const store = getInspectionStore();
    const saved = (await store.saveDraft?.(inspectionId, actorId, storedPayload)) ?? false;
    if (!saved) {
      const existing = await store.findInspection(inspectionId);
      if (!existing || existing.inspectorId !== actorId) {
        return apiError(404, "ไม่พบรายการตรวจนี้ หรือไม่มีสิทธิ์บันทึกร่าง");
      }
      if (existing.status !== "IN_PROGRESS") {
        return apiError(409, "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ");
      }
      return apiError(500, "ไม่สามารถบันทึกร่างได้");
    }

    return apiJson({ status: "saved", updatedAt });
  } catch (error) {
    return dbFailure(error, "save inspection draft");
  }
}
