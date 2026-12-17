import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData, apiError, apiJson } from "@/lib/api/response";
import { auditContext } from "@/lib/auth/audit";
import { canCorrectQcInspection } from "@/lib/auth/roles";
import { dbConfigured } from "@/lib/db/config";
import {
  beginAdminCorrectionSession,
  cancelAdminCorrectionSession,
  loadCorrectionEvidence,
  loadInspectionCorrection,
  saveInspectionCorrection,
  submitAdminCorrectionFlow,
} from "@/lib/db/inspection-correction";
import { actorIdOf, NO_ACCOUNT, revalidateInspections } from "@/lib/inspections/api";
import { CORRECTION_MAX_BODY_BYTES } from "@/lib/inspections/correction-evidence";
import {
  isInspectionGuid,
  parseAdminFlowRequest,
  readCorrectionInput,
} from "@/lib/inspections/correction";
import { planIdOf } from "@/lib/plans/api";

type Context = { params: Promise<{ id: string; inspectionId: string }> };

async function authorize(request: Request, context: Context) {
  const { id, inspectionId } = await context.params;
  const planId = planIdOf(id);
  const guard = await guardApi(request, {
    page: "plans",
    returnTo: planId ? `/plans/${planId}?tab=inspections` : "/plans",
  });
  if ("response" in guard) return guard;
  if (!canCorrectQcInspection(guard.user)) {
    return { response: apiError(403, "เฉพาะแอดมินที่แก้ไขผลตรวจเช็กลิสต์ได้") };
  }
  if (planId === null || !isInspectionGuid(inspectionId)) {
    return { response: apiError(404, "ไม่พบรายการตรวจ") };
  }
  if (!dbConfigured()) {
    return { response: apiError(503, "การแก้ไขเช็กลิสต์ต้องเชื่อมต่อฐานข้อมูลเพื่อบันทึกประวัติ") };
  }
  return { user: guard.user, identity: { planId, inspectionId } };
}

export async function GET(request: Request, context: Context) {
  const access = await authorize(request, context);
  if ("response" in access) return access.response;
  try {
    const itemId = new URL(request.url).searchParams.get("evidenceFor");
    if (itemId !== null) {
      if (!isInspectionGuid(itemId)) return apiError(404, "ไม่พบหัวข้อเช็กลิสต์นี้");
      const evidence = await loadCorrectionEvidence(access.identity, itemId);
      return evidence ? apiData(evidence) : apiError(404, "ไม่พบหลักฐานของรายการตรวจนี้");
    }
    const data = await loadInspectionCorrection(access.identity);
    return data ? apiData(data) : apiError(404, "ไม่พบรายการตรวจที่เสร็จแล้วในแผนนี้");
  } catch (error) {
    return dbFailure(error, "load inspection correction");
  }
}

export async function POST(request: Request, context: Context) {
  const access = await authorize(request, context);
  if ("response" in access) return access.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiError(400, "รูปแบบข้อมูล JSON ไม่ถูกต้อง");
  }

  const parsed = parseAdminFlowRequest(rawBody);
  if (!parsed.ok) {
    return apiError(422, parsed.message);
  }

  try {
    const user = access.user;
    const id = await actorIdOf(user);
    if (!id) return apiError(403, NO_ACCOUNT);
    const actor = { id, code: user.employeeCode, name: user.fullName || user.employeeCode };

    if (parsed.value.mode === "begin_edit") {
      const outcome = await beginAdminCorrectionSession(access.identity, actor);
      if (outcome.status !== 200) return apiError(outcome.status, outcome.message);
      revalidateInspections(access.identity.planId);
      return apiJson({ status: "done", message: outcome.message });
    }

    if (parsed.value.mode === "cancel_edit") {
      const outcome = await cancelAdminCorrectionSession(access.identity, actor);
      if (outcome.status !== 200) return apiError(outcome.status, outcome.message);
      revalidateInspections(access.identity.planId);
      return apiJson({ status: "done", message: outcome.message });
    }

    const outcome = await submitAdminCorrectionFlow(
      access.identity,
      parsed.value,
      actor,
      auditContext(request.headers),
    );
    if (outcome.status !== 200) return apiError(outcome.status, outcome.message);
    revalidateInspections(access.identity.planId);
    return apiJson({
      status: "done",
      message: outcome.message,
      nextPlanStatus: outcome.nextPlanStatus,
      reworkOpened: outcome.reworkOpened,
      assignedInspectorName: outcome.assignedInspectorName,
      qcWoNo: outcome.qcWoNo,
    });
  } catch (error) {
    return dbFailure(error, "submit admin checklist correction flow");
  }
}

export async function PATCH(request: Request, context: Context) {
  const access = await authorize(request, context);
  if ("response" in access) return access.response;
  const input = readCorrectionInput(
    await readFields(request, { maxBytes: CORRECTION_MAX_BODY_BYTES }),
  );
  if (!input) {
    return apiError(422, "ข้อมูลการแก้ไขไม่ถูกต้อง เหตุผลของแต่ละ Defect ต้องไม่เกิน 400 ตัวอักษร");
  }
  try {
    const user = access.user;
    const id = await actorIdOf(user);
    if (!id) return apiError(403, NO_ACCOUNT);
    const outcome = await saveInspectionCorrection(
      access.identity,
      input,
      {
        id,
        code: user.employeeCode,
        name: user.fullName || user.employeeCode,
      },
      auditContext(request.headers),
    );
    if (outcome.status !== 200) return apiError(outcome.status, outcome.message);
    revalidateInspections(access.identity.planId);
    return apiJson({ status: "done", message: outcome.message });
  } catch (error) {
    return dbFailure(error, "save QC inspection correction");
  }
}
