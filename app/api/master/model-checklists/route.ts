import { revalidatePath } from "next/cache";
import { masterWriteProblem } from "@/lib/master/repo";
import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { readQuery } from "@/lib/api/query";
import { apiData, apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { canAccessPage } from "@/lib/auth/page-access";
import {
  TEMPLATE_ROLE_LABELS,
  normalizeTemplateRole,
  parseSaveModelChecklistInput,
  parseUpdateMasterDefectInput,
} from "@/lib/master/model-checklist-types";
import {
  ChecklistStepMediaMigrationRequired,
  DuplicateTemplateCode,
  assignModelChecklistTemplate,
  loadModelChecklistHistory,
  loadModelChecklistPayload,
  saveModelChecklist,
  switchChecklistTemplateVersion,
  updateMasterDefectFromChecklist,
} from "@/lib/master/model-checklists";

const MAX_CHECKLIST_BODY_BYTES = 5 * 1024 * 1024;

async function readChecklistJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_CHECKLIST_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return "too-large";
      }
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/**
 * GET /api/master/model-checklists
 * Load checklist templates, models, active checklist items + bound defects, and active Master Defect catalog.
 * When `history=1`, returns the complete version timeline and audit logs for that template (or model + role).
 */
export async function GET(request: Request) {
  const guard = await guardApi(request, {
    page: "master",
    returnTo: "/master/model-checklists",
  });
  if ("response" in guard) return guard.response;

  const query = readQuery(request);
  const rawTemplateId = typeof query.templateId === "string" ? Number(query.templateId) : undefined;
  const templateId = rawTemplateId && Number.isFinite(rawTemplateId) && rawTemplateId > 0 ? rawTemplateId : undefined;
  const rawModelId = typeof query.modelId === "string" ? Number(query.modelId) : undefined;
  const modelId = rawModelId && Number.isFinite(rawModelId) && rawModelId > 0 ? rawModelId : undefined;
  const role = normalizeTemplateRole(query.role, "QC");

  const isHistory = query.history === "1" || query.history === "true";
  if (isHistory) {
    if (!templateId && !modelId) {
      return apiError(422, "กรุณาระบุรหัสเทมเพลต (templateId) หรือรหัสโมเดล (modelId)");
    }
    try {
      const history = await loadModelChecklistHistory({ templateId, modelId, role });
      if (!history) {
        return apiError(404, "ไม่พบข้อมูลประวัติของเทมเพลตหรือโมเดลที่ระบุ");
      }
      return apiData(history);
    } catch (error) {
      return dbFailure(error, "load model checklist history");
    }
  }

  try {
    const payload = await loadModelChecklistPayload({ templateId, modelId, role });
    return apiData(payload);
  } catch (error) {
    return dbFailure(error, "load model checklists");
  }
}

/**
 * POST /api/master/model-checklists
 * 1) Create a new Checklist Template OR save & publish a new version of an existing Checklist Template.
 * 2) When `action = "assign_model_template"`, bind a Master Model to a Checklist Template (QC, QA, or BOTH).
 * 3) When `action = "switch_template_version"`, switch active version to a past version.
 * 4) When `action = "update_master_defect"`, update Master Defect attributes inline from Template Builder (two-way sync).
 */
export async function POST(request: Request) {
  const guard = await guardApi(request, {
    page: "master",
    returnTo: "/master/model-checklists",
  });
  if ("response" in guard) return guard.response;

  const { user } = guard;
  const canEdit =
    canAccessPage(user.roles, "master-edit", user.programRole) ||
    user.roles.includes("ADMIN") ||
    user.roles.includes("QC_HEAD") ||
    user.roles.includes("QA_HEAD");

  if (!canEdit) {
    return apiError(403, "ไม่มีสิทธิ์แก้ไขเทมเพลตเช็คลิสต์ (เฉพาะ Admin / Master Admin / หัวหน้า QC-QA)");
  }

  const contentType = request.headers.get("content-type") ?? "";
  const tooLarge = () => apiError(413, "ข้อมูลเทมเพลตมีขนาดเกิน 5 MB");
  if (Number(request.headers.get("content-length")) > MAX_CHECKLIST_BODY_BYTES) return tooLarge();
  let rawBody: Record<string, unknown> = {};
  if (contentType.includes("application/json")) {
    const body = await readChecklistJson(request);
    if (body === "too-large") return tooLarge();
    if (!body) return apiError(422, "รูปแบบข้อมูล JSON ไม่ถูกต้อง");
    rawBody = body;
  } else {
    const fields = await readFields(request);
    rawBody = {
      action: fields.get("action"),
      templateId: fields.get("templateId"),
      versionId: fields.get("versionId"),
      isNewTemplate: fields.get("isNewTemplate"),
      templateCode: fields.get("templateCode"),
      templateName: fields.get("templateName"),
      scope: fields.get("scope"),
      modelId: fields.get("modelId"),
      role: fields.get("role"),
      items: fields.get("items"),
      defectId: fields.get("defectId"),
      nameTh: fields.get("nameTh"),
      severityPuma: fields.get("severityPuma"),
      severityOther: fields.get("severityOther"),
      isConcession: fields.get("isConcession"),
      requiresValue: fields.get("requiresValue"),
      valueHint: fields.get("valueHint"),
    };
  }

  if (rawBody.action === "update_master_defect") {
    const parsedDefect = parseUpdateMasterDefectInput(rawBody);
    if (!parsedDefect.ok) {
      return apiError(422, parsedDefect.message);
    }

    try {
      const updated = await updateMasterDefectFromChecklist(user.id, parsedDefect.data);
      if (!updated) {
        return apiError(404, "ไม่พบรายการอาการ (Defect) ที่ระบุใน Master Defect");
      }

      audit(
        {
          action: "master.update",
          employeeCode: user.employeeCode,
          userId: user.id,
          entity: {
            type: "defects",
            id: String(parsedDefect.data.defectId),
          },
          before: updated.before,
          after: updated.after,
        },
        auditContext(request.headers),
      );

      revalidatePath("/master");
      revalidatePath("/master/defects");
      revalidatePath("/master/checklist-templates");
      revalidatePath("/master/model-checklists");

      return apiJson({
        status: "done",
        message: `อัปเดตอาการ “${updated.after.nameTh}” (${updated.after.code}) และซิงก์ไปที่ Master Defect เรียบร้อยแล้ว`,
        defect: updated.after,
      });
    } catch (error) {
      return dbFailure(error, "update master defect from checklist");
    }
  }

  if (rawBody.action === "switch_template_version") {
    const templateId = Number(rawBody.templateId);
    const versionId = Number(rawBody.versionId);
    if (!Number.isInteger(templateId) || templateId <= 0) {
      return apiError(422, "รหัส Template ไม่ถูกต้อง");
    }
    if (!Number.isInteger(versionId) || versionId <= 0) {
      return apiError(422, "รหัสเวอร์ชัน (versionId) ไม่ถูกต้อง");
    }

    try {
      const switched = await switchChecklistTemplateVersion(
        user.id,
        {
          templateId,
          versionId,
        },
        {
          employeeCode: user.employeeCode,
          fullName: user.fullName,
        },
      );
      if (!switched) {
        return apiError(404, "ไม่พบเทมเพลตหรือเวอร์ชันที่ระบุ");
      }

      audit(
        {
          action: "master.update",
          employeeCode: user.employeeCode,
          userId: user.id,
          entity: {
            type: "checklist_templates",
            id: String(templateId),
          },
          after: {
            action: "switch_version",
            actorCode: user.employeeCode,
            actorName: user.fullName,
            description: `สลับกลับมาใช้เวอร์ชัน v${switched.versionNo} (${switched.itemCount} ขั้นตอน) เป็นเวอร์ชันปัจจุบัน`,
            templateId: switched.templateId,
            templateCode: switched.templateCode,
            templateName: switched.templateName,
            role: switched.role,
            versionId: switched.versionId,
            versionNo: switched.versionNo,
            itemCount: switched.itemCount,
          },
        },
        auditContext(request.headers),
      );

      revalidatePath("/master");
      revalidatePath("/master/models");
      revalidatePath("/master/checklist-templates");
      revalidatePath("/master/model-checklists");

      return apiJson({
        status: "done",
        message: `สลับกลับมาใช้เวอร์ชัน v${switched.versionNo} (${switched.itemCount} ขั้นตอน) เป็นเวอร์ชันปัจจุบันเรียบร้อยแล้ว`,
        templateId: switched.templateId,
        templateCode: switched.templateCode,
        versionId: switched.versionId,
        versionNo: switched.versionNo,
        itemCount: switched.itemCount,
      });
    } catch (error) {
      return dbFailure(error, "switch checklist template version");
    }
  }

  if (rawBody.action === "assign_model_template") {
    const modelId = Number(rawBody.modelId);
    if (!Number.isInteger(modelId) || modelId <= 0) {
      return apiError(422, "กรุณาเลือกโมเดลที่ต้องการผูก Template");
    }
    const role = normalizeTemplateRole(rawBody.role, "QC");
    const rawTplId = rawBody.templateId;
    const templateId =
      rawTplId === null || rawTplId === "" || rawTplId === undefined ? null : Number(rawTplId);
    if (templateId !== null && (!Number.isInteger(templateId) || templateId <= 0)) {
      return apiError(422, "รหัส Template ไม่ถูกต้อง");
    }

    try {
      const assigned = await assignModelChecklistTemplate(user.id, {
        modelId,
        role,
        templateId,
      });
      if (!assigned) {
        return apiError(404, "ไม่พบโมเดลหรือ Template ที่รองรับฝั่งที่เลือก");
      }

      audit(
        {
          action: "master.update",
          employeeCode: user.employeeCode,
          userId: user.id,
          entity: {
            type: "models",
            id: String(modelId),
          },
          after: {
            modelCode: assigned.modelCode,
            role,
            templateId: assigned.templateId,
            templateName: assigned.templateName,
          },
        },
        auditContext(request.headers),
      );

      revalidatePath("/master");
      revalidatePath("/master/models");
      revalidatePath("/master/model-checklists");

      const roleText = TEMPLATE_ROLE_LABELS[role];
      return apiJson({
        status: "done",
        message: assigned.templateName
          ? `ผูกรุ่น ${assigned.modelCode} (${roleText}) เข้ากับ “${assigned.templateName}” เรียบร้อยแล้ว`
          : `ยกเลิกการผูก Template ของรุ่น ${assigned.modelCode} (${roleText}) แล้ว`,
        modelId: assigned.modelId,
        templateId: assigned.templateId,
      });
    } catch (error) {
      return dbFailure(error, "assign model checklist template");
    }
  }

  const parsed = parseSaveModelChecklistInput(rawBody);

  if (!parsed.ok) {
    return apiError(422, parsed.message);
  }

  try {
    const saved = await saveModelChecklist(user.id, parsed.data, {
      employeeCode: user.employeeCode,
      fullName: user.fullName,
    });
    if (!saved) {
      return apiError(404, "ไม่พบเทมเพลตหรือโมเดลที่ต้องการบันทึกเช็คลิสต์");
    }

    const roleLabel = TEMPLATE_ROLE_LABELS[saved.role];
    audit(
      {
        action: parsed.data.isNewTemplate ? "master.create" : "master.update",
        employeeCode: user.employeeCode,
        userId: user.id,
        entity: {
          type: "model_checklist",
          id: parsed.data.modelId ? `${parsed.data.modelId}:${saved.role}` : `tpl:${saved.templateId}`,
        },
        after: {
          templateId: saved.templateId,
          templateCode: saved.templateCode,
          templateName: saved.templateName,
          modelCode: saved.modelCode,
          role: saved.role,
          versionNo: saved.versionNo,
          itemCount: saved.itemCount,
          actorCode: user.employeeCode,
          actorName: user.fullName,
          description: parsed.data.isNewTemplate
            ? `สร้างเทมเพลตใหม่ ${saved.templateCode} (${roleLabel}) และเผยแพร่เวอร์ชันแรก v1 (${saved.itemCount} ขั้นตอน)`
            : `บันทึกและเผยแพร่เวอร์ชันใหม่ v${saved.versionNo} (${roleLabel} · ${saved.itemCount} ขั้นตอน)`,
        },
      },
      auditContext(request.headers),
    );

    revalidatePath("/master");
    revalidatePath("/master/models");
    revalidatePath("/master/checklist-templates");
    revalidatePath("/master/model-checklists");

    return apiJson({
      status: "done",
      message: parsed.data.isNewTemplate
        ? `สร้างเทมเพลต “${saved.templateName}” (${saved.templateCode}) เวอร์ชัน v1 (${saved.itemCount} ขั้นตอน) เรียบร้อยแล้ว`
        : `บันทึกและเผยแพร่เทมเพลต “${saved.templateName}” (${roleLabel}) เวอร์ชัน v${saved.versionNo} (${saved.itemCount} ขั้นตอน) เรียบร้อยแล้ว`,
      templateId: saved.templateId,
      templateCode: saved.templateCode,
      templateName: saved.templateName,
      role: saved.role,
      versionId: saved.versionId,
      versionNo: saved.versionNo,
      itemCount: saved.itemCount,
    });
  } catch (error) {
    if (error instanceof ChecklistStepMediaMigrationRequired) {
      const feature = error.migration === "041" ? "กติกาหลักฐานท้ายการตรวจ"
        : error.migration === "040" ? "กติกาถ่ายวิดีโอของ Defect"
        : error.migration === "039" ? "กติกาถ่ายรูปของ Defect"
        : error.migration === "038" ? "แอนิเมชันชุดตรวจปั๊มลม" : "แอนิเมชันหรือรูปอ้างอิง";
      return apiError(503, `ยังบันทึก${feature}ไม่ได้ กรุณาอัปเดตฐานข้อมูล QCheck (migration ${error.migration})`);
    }
    if (error instanceof DuplicateTemplateCode || masterWriteProblem(error) === "duplicate") {
      return apiError(409, "บันทึกไม่ได้ เพราะมีรหัสหรือรายการซ้ำ กรุณาตรวจสอบอีกครั้ง");
    }
    return dbFailure(error, "save model checklist");
  }
}
