import {
  correctionPointChoice,
  parseCorrectionMedia,
  type CorrectionMedia,
  type CorrectionOverview,
} from "@/lib/inspections/correction-evidence";
import { readOverviewVideo } from "@/lib/inspections/overview-rules";
import { defectRowKey, matchesDefect, UNIT_PHOTO_SLOT_LABELS } from "@/lib/inspections/rules";
import {
  ADMIN_DECISIONS,
  UNIT_PHOTO_SLOTS,
  type AdminDecisionKind,
  type DefectVideo,
  type InputType,
  type InspectionItem,
  type InspectionPhoto,
  type InspectionRole,
  type InspectionVideo,
  type ItemAnswer,
  type SelectedDefect,
  type UnitAction,
  type UnitAdminStatusInfo,
  type UnitPhotoSlot,
  type UnitResult,
  type UnitWalkaroundPhoto,
} from "@/lib/inspections/types";

export { ADMIN_DECISIONS, type AdminDecisionKind, type UnitAdminStatusInfo };

export const CORRECTION_REASON_LIMIT = 400;
export const CORRECTION_ACTION = "unit_inspection.correct";

/** Stale threshold (4 hours) so an abandoned browser tab never blocks plan approval indefinitely. */
export const ADMIN_EDITING_TTL_MS = 4 * 60 * 60 * 1000;

export const ADMIN_STATUS_LABELS = {
  EDITING: "กำลังแก้ไขโดย Admin",
  REWORK_PENDING: "รอตรวจซ้ำ Rework (คำสั่ง Admin)",
  REWORK_COMPLETED: "ตรวจซ้ำแล้ว · คำสั่ง Admin",
  ADJUSTED: "แก้ไขผลโดย Admin",
} as const;

export const ADMIN_DECISION_LABELS: Record<AdminDecisionKind, string> = {
  PASS: "ผ่านเกณฑ์ (Pass)",
  CONCESSION: "อนุโลม (Concession)",
  REWORK: "ส่งซ่อม / ตรวจซ้ำ (Rework)",
  REJECT: "คัดออก (Reject)",
};

export type AdminEditingFlag = {
  actorId: string;
  actorName: string;
  startedAt: string;
  updatedAt: string;
};

export type AdminOrderFlag = {
  kind: AdminDecisionKind;
  orderedBy: string;
  orderedById: string;
  orderedAt: string;
  reason: string;
  assignedInspectorId?: string | null;
  assignedInspectorName?: string | null;
  qcWorkOrderId?: string | null;
  qcWoNo?: string | null;
  previousPlanStatus?: string | null;
  reopenedFromCompleted?: boolean;
};

export type AdminOrderCompletedFlag = {
  orderedBy: string;
  orderedAt: string;
  reason: string;
  completedBy: string;
  completedAt: string;
};

export type CorrectionInspectorOption = {
  id: string;
  code: string;
  name: string;
  isOriginal?: boolean;
  isWorkOrderAssignee?: boolean;
};

export type CorrectionItem = {
  id: string;
  itemId: number;
  seq: number;
  title: string;
  inputType: InputType;
  isRequired: boolean;
  status: NonNullable<ItemAnswer["status"]>;
  value: string | null;
  remark: string | null;
  item: InspectionItem;
  bindings: SelectedDefect[];
  findings: (SelectedDefect & { id: string })[];
  naKeys?: string[];
  photos?: InspectionPhoto[];
  video?: InspectionVideo | null;
  defectVideos?: DefectVideo[];
};

export type CorrectionData = {
  serialPump: string;
  serialMotor?: string | null;
  role?: InspectionRole;
  roundNo?: number;
  planNo?: string;
  planStatus?: string;
  isReportLocked?: boolean;
  woNo?: string | null;
  workOrderId?: string | null;
  inspectorId?: string;
  inspectorName?: string;
  modelCode?: string;
  modelDescription?: string | null;
  templateName?: string;
  templateVersionNo?: number;
  pressureSpecs: { start?: number | null; stop?: number | null; isConcession?: boolean };
  canEditMeasurements: boolean;
  overview: CorrectionOverview & {
    unitPhotos?: UnitWalkaroundPhoto[];
    overviewVideo?: InspectionVideo | null;
  };
  templateItems: InspectionItem[];
  revision: string;
  canChangeStatus: boolean;
  canEdit: boolean;
  hasLaterInspection?: boolean;
  latestInspectionId?: string | null;
  currentResult?: UnitResult;
  currentAction?: UnitAction | null;
  adminStatus?: UnitAdminStatusInfo | null;
  qcInspectors?: CorrectionInspectorOption[];
  items: CorrectionItem[];
  history: {
    id: string;
    at: string;
    actor: string;
    reason: string;
    itemTitle: string;
    decision?: AdminDecisionKind | null;
  }[];
};

export type CorrectionInput = {
  revision: string;
  itemId: string;
  status: CorrectionItem["status"];
  value: string;
  remark?: string;
  reason: string;
  defectReasons?: Record<string, string>;
  decision: UnitAction | null;
  measurements: Record<string, string>;
  newFindings: Record<number, string>;
  unboundDefectId?: number;
  removedFindings: string[];
  naKeys?: string[];
  media: CorrectionMedia;
};

export type AdminFlowTopicInput = {
  itemResultId: string;
  itemId: number;
  status: "NORMAL" | "FAIL" | "NA";
  value: string | null;
  remark: string | null;
  naKeys?: string[];
  defects: {
    itemDefectId?: number | null;
    defectId: number;
    measuredValue?: string | null;
    locationNote?: string | null;
    causeTag?: "SUPPLIER" | "TRANSPORT" | "INTERNAL" | "UNKNOWN" | null;
  }[];
  photos?: {
    uri: string;
    defectId?: number | null;
    part?: string | null;
    scope?: "TOPIC" | "PASS";
  }[];
  video?: InspectionVideo | null;
  defectVideos?: {
    uri: string;
    durationSeconds: number;
    defectId: number;
    part?: string | null;
  }[];
};

export type AdminFlowSubmitInput = {
  mode: "submit_flow";
  revision: string;
  items: AdminFlowTopicInput[];
  unitPhotos: UnitWalkaroundPhoto[];
  overviewVideo?: InspectionVideo | null;
  decision: AdminDecisionKind;
  reason: string;
  assignedInspectorId?: string | null;
};

export type AdminFlowRequest =
  | { mode: "begin_edit" }
  | { mode: "cancel_edit" }
  | AdminFlowSubmitInput;

function parseFlagsObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function parseAdminEditingFlag(
  raw: string | null | undefined,
  now: Date = new Date(),
): AdminEditingFlag | null {
  const flags = parseFlagsObject(raw);
  const entry = flags.adminEditing;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  if (typeof rec.actorName !== "string" || typeof rec.updatedAt !== "string") return null;
  const updatedMs = Date.parse(rec.updatedAt);
  if (Number.isNaN(updatedMs) || now.getTime() - updatedMs > ADMIN_EDITING_TTL_MS) {
    return null;
  }
  return {
    actorId: typeof rec.actorId === "string" ? rec.actorId : "",
    actorName: rec.actorName,
    startedAt: typeof rec.startedAt === "string" ? rec.startedAt : rec.updatedAt,
    updatedAt: rec.updatedAt,
  };
}

export function parseAdminOrderFlag(raw: string | null | undefined): AdminOrderFlag | null {
  const flags = parseFlagsObject(raw);
  const entry = flags.adminOrder;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  const kind = rec.kind;
  if (typeof kind !== "string" || !(ADMIN_DECISIONS as readonly string[]).includes(kind)) return null;
  if (typeof rec.orderedBy !== "string" || typeof rec.orderedAt !== "string") return null;
  return {
    kind: kind as AdminDecisionKind,
    orderedBy: rec.orderedBy,
    orderedById: typeof rec.orderedById === "string" ? rec.orderedById : "",
    orderedAt: rec.orderedAt,
    reason: typeof rec.reason === "string" ? rec.reason : "",
    assignedInspectorId: typeof rec.assignedInspectorId === "string" ? rec.assignedInspectorId : null,
    assignedInspectorName: typeof rec.assignedInspectorName === "string" ? rec.assignedInspectorName : null,
    qcWorkOrderId: typeof rec.qcWorkOrderId === "string" ? rec.qcWorkOrderId : null,
    qcWoNo: typeof rec.qcWoNo === "string" ? rec.qcWoNo : null,
    previousPlanStatus: typeof rec.previousPlanStatus === "string" ? rec.previousPlanStatus : null,
    reopenedFromCompleted: rec.reopenedFromCompleted === true,
  };
}

export function parseAdminOrderCompletedFlag(raw: string | null | undefined): AdminOrderCompletedFlag | null {
  const flags = parseFlagsObject(raw);
  const entry = flags.adminOrderCompleted;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  if (typeof rec.orderedBy !== "string" || typeof rec.completedAt !== "string") return null;
  return {
    orderedBy: rec.orderedBy,
    orderedAt: typeof rec.orderedAt === "string" ? rec.orderedAt : rec.completedAt,
    reason: typeof rec.reason === "string" ? rec.reason : "",
    completedBy: typeof rec.completedBy === "string" ? rec.completedBy : "ผู้ตรวจ QC",
    completedAt: rec.completedAt,
  };
}

/**
 * Resolves the canonical Admin 2-phase status for any unit inspection row across
 * Reports, QA Queue, Plan Inspections, Jobs, Excel, PDF, and Email.
 */
export function resolveUnitAdminStatus(
  rawFlags: string | null | undefined,
  options: {
    hasChildInspection?: boolean;
    action?: string | null;
    now?: Date;
  } = {},
): UnitAdminStatusInfo | null {
  const now = options.now ?? new Date();
  const editing = parseAdminEditingFlag(rawFlags, now);
  if (editing) {
    return {
      phase: "EDITING",
      label: ADMIN_STATUS_LABELS.EDITING,
      actorName: editing.actorName,
      at: editing.updatedAt,
    };
  }

  const completed = parseAdminOrderCompletedFlag(rawFlags);
  if (completed) {
    return {
      phase: "REWORK_COMPLETED",
      label: ADMIN_STATUS_LABELS.REWORK_COMPLETED,
      actorName: completed.orderedBy,
      at: completed.completedAt,
      reason: completed.reason || null,
    };
  }

  const order = parseAdminOrderFlag(rawFlags);
  if (!order) return null;

  if (order.kind === "REWORK") {
    const resolved = Boolean(options.hasChildInspection) || options.action !== "REWORK";
    return {
      phase: resolved ? "REWORK_COMPLETED" : "REWORK_PENDING",
      label: resolved ? ADMIN_STATUS_LABELS.REWORK_COMPLETED : ADMIN_STATUS_LABELS.REWORK_PENDING,
      actorName: order.orderedBy,
      at: order.orderedAt,
      reason: order.reason || null,
      decision: "REWORK",
      assignedInspectorId: order.assignedInspectorId ?? null,
      assignedInspectorName: order.assignedInspectorName ?? null,
      qcWorkOrderId: order.qcWorkOrderId ?? null,
      qcWoNo: order.qcWoNo ?? null,
    };
  }

  return {
    phase: "ADJUSTED",
    label: ADMIN_STATUS_LABELS.ADJUSTED,
    actorName: order.orderedBy,
    at: order.orderedAt,
    reason: order.reason || null,
    decision: order.kind,
  };
}

/** Map Admin's 4-way final decision to `unit_inspections.result` + `unit_inspections.action`. */
export function decisionToUnitOutcome(decision: AdminDecisionKind): {
  result: UnitResult;
  action: UnitAction | null;
} {
  switch (decision) {
    case "PASS":
      return { result: "PASS", action: null };
    case "CONCESSION":
      return { result: "CONCESSION", action: null };
    case "REWORK":
      return { result: "NOT_PASSED", action: "REWORK" };
    case "REJECT":
      return { result: "NOT_PASSED", action: "REJECT" };
  }
}

/** Derive the initial AdminDecisionKind from a unit's stored or evaluated result + action. */
export function outcomeToAdminDecision(
  result: UnitResult,
  action: UnitAction | null | undefined,
  suggestedAction?: UnitAction | null,
): AdminDecisionKind {
  if (result === "PASS") return "PASS";
  if (result === "CONCESSION") return "CONCESSION";
  if (action === "REJECT") return "REJECT";
  if (action === "REWORK") return "REWORK";
  return suggestedAction === "REJECT" ? "REJECT" : "REWORK";
}

export function correctionDefectChanges(bindings: readonly SelectedDefect[], before: ItemAnswer, after: ItemAnswer) {
  const points = [...bindings];
  for (const finding of [...(before.defects ?? []), ...(after.defects ?? [])]) {
    if (!points.some((point) => matchesDefect(finding, point))) points.push(finding);
  }
  return points.flatMap((point, index) => {
    const saved = before.defects?.find((finding) => matchesDefect(finding, point));
    const current = after.defects?.find((finding) => matchesDefect(finding, point));
    const previousChoice = correctionPointChoice(before, point, index);
    const nextChoice = correctionPointChoice(after, point, index);
    if (previousChoice === nextChoice && Boolean(saved) === Boolean(current) &&
        (saved?.measuredValue?.trim() ?? "") === (current?.measuredValue?.trim() ?? "")) return [];
    return [{ key: defectRowKey(point, index), label: [point.nameTh, point.part].filter(Boolean).join(" · ") }];
  });
}

/**
 * The latest inspection round of a Serial can be corrected by Admin across all active AND completed
 * plan statuses (unlocking COMPLETED plans automatically with Admin's reason). Only CANCELLED plans
 * or superseded earlier rounds keep result changes locked.
 */
export function canChangeQcCorrectionResult(inspection: {
  planStatus: string;
  hasLaterQcInspection?: boolean;
  hasLaterInspection?: boolean;
}): boolean {
  const superseded = Boolean(inspection.hasLaterInspection ?? inspection.hasLaterQcInspection);
  if (superseded) return false;
  return [
    "OPEN",
    "ASSIGNED",
    "QC_IN_PROGRESS",
    "QC_REVIEW",
    "QA_PENDING",
    "QA_IN_PROGRESS",
    "ON_HOLD",
    "QA_LOT_REJECTED",
    "REPORT_REVIEW",
    "COMPLETED",
  ].includes(inspection.planStatus);
}

export function readCorrectionInput(fields: { get: (key: string) => string | null; text: (key: string) => string; all: (key: string) => string[] }): CorrectionInput | null {
  const revision = fields.text("revision");
  const itemId = fields.text("itemId");
  const status = fields.text("status");
  const reason = fields.text("reason").trim();
  const value = fields.text("value").trim();
  const remark = fields.get("remark")?.trim();
  const rawDefectReasons = fields.text("defectReasons");
  const rawDecision = fields.text("decision");
  if (!/^[\da-f]{64}$/i.test(revision) || !isInspectionGuid(itemId) ||
      (status !== "NORMAL" && status !== "FAIL" && status !== "NA") ||
      (!reason && !rawDefectReasons) || reason.length > CORRECTION_REASON_LIMIT || value.length > 500 || (remark?.length ?? 0) > 500 ||
      (rawDecision && rawDecision !== "REWORK" && rawDecision !== "REJECT")) return null;

  const naKeys = fields.text("pointChecks") === "1" ? [...new Set(fields.all("naPoint"))].sort() : undefined;
  if (naKeys?.some((key) => key.length > 160)) return null;
  const removedFindings = fields.all("removedFinding");
  if (!removedFindings.every(isInspectionGuid)) return null;
  const measurements: Record<string, string> = {};
  const newFindings: Record<number, string> = {};
  let defectReasons: Record<string, string> | undefined;
  try {
    if (rawDefectReasons) {
      const parsed: unknown = JSON.parse(rawDefectReasons);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      defectReasons = Object.create(null) as Record<string, string>;
      for (const [key, raw] of Object.entries(parsed)) {
        if (!/^(id:|d:)./.test(key) || key.length > 160 || typeof raw !== "string") return null;
        const text = raw.trim();
        if (!text || text.length > CORRECTION_REASON_LIMIT) return null;
        defectReasons[key] = text;
      }
    }
    const additions: unknown = JSON.parse(fields.text("newFindings") || "{}");
    if (!additions || typeof additions !== "object" || Array.isArray(additions)) return null;
    for (const [key, raw] of Object.entries(additions)) {
      const id = Number(key);
      if (!Number.isSafeInteger(id) || id <= 0 || typeof raw !== "string" || raw.trim().length > 100) return null;
      newFindings[id] = raw.trim();
    }
    const parsed: unknown = JSON.parse(fields.text("measurements") || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    for (const [key, raw] of Object.entries(parsed)) {
      if (!isInspectionGuid(key) || typeof raw !== "string" || raw.trim().length > 100) return null;
      measurements[key] = raw.trim();
    }
  } catch {
    return null;
  }
  const rawDefect = fields.text("unboundDefectId");
  const unboundDefectId = rawDefect ? Number(rawDefect) : undefined;
  if (unboundDefectId !== undefined && (!Number.isSafeInteger(unboundDefectId) || unboundDefectId <= 0)) return null;
  const media = parseCorrectionMedia(fields.text("media"));
  if (!media) return null;
  return {
    revision,
    itemId,
    status,
    value,
    remark,
    reason,
    defectReasons,
    decision: rawDecision === "REWORK" || rawDecision === "REJECT" ? rawDecision : null,
    measurements,
    newFindings,
    removedFindings,
    naKeys,
    media,
    unboundDefectId,
  };
}

const VALID_IMAGE_URI_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+=*$/i;
const MAX_FLOW_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_FLOW_VIDEO_BYTES = 8 * 1024 * 1024;

function isValidImageOrIdUri(uri: string): boolean {
  if (isInspectionGuid(uri)) return true;
  if (uri.length > MAX_FLOW_PHOTO_BYTES) return false;
  return VALID_IMAGE_URI_RE.test(uri);
}

/**
 * Validates JSON requests posted by the unified Admin Checklist Flow (`begin_edit`, `cancel_edit`, `submit_flow`).
 */
export function parseAdminFlowRequest(
  body: unknown,
): { ok: true; value: AdminFlowRequest } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "รูปแบบคำขอไม่ถูกต้อง" };
  }
  const rec = body as Record<string, unknown>;
  if (rec.mode === "begin_edit") return { ok: true, value: { mode: "begin_edit" } };
  if (rec.mode === "cancel_edit") return { ok: true, value: { mode: "cancel_edit" } };
  if (rec.mode !== "submit_flow") {
    return { ok: false, message: "คำสั่งการแก้ไขเช็กลิสต์ไม่ถูกต้อง" };
  }

  const revision = typeof rec.revision === "string" ? rec.revision.trim() : "";
  if (!/^[\da-f]{64}$/i.test(revision)) {
    return { ok: false, message: "เวอร์ชันข้อมูลไม่ถูกต้อง กรุณารีเฟรชหน้าจอ" };
  }

  const rawDecision = typeof rec.decision === "string" ? rec.decision.trim().toUpperCase() : "";
  if (!(ADMIN_DECISIONS as readonly string[]).includes(rawDecision)) {
    return { ok: false, message: "กรุณาเลือกการตัดสินใจสุดท้าย (ผ่าน / อนุโลม / Rework / Reject)" };
  }
  const decision = rawDecision as AdminDecisionKind;

  const reason = typeof rec.reason === "string" ? rec.reason.trim() : "";
  if (reason.length < 3) {
    return { ok: false, message: "กรุณาระบุเหตุผลการแก้ไขหรือคำสั่งของ Admin อย่างน้อย 3 ตัวอักษร" };
  }
  if (reason.length > CORRECTION_REASON_LIMIT) {
    return { ok: false, message: `เหตุผลต้องไม่เกิน ${CORRECTION_REASON_LIMIT} ตัวอักษร` };
  }

  const assignedInspectorId =
    typeof rec.assignedInspectorId === "string" && rec.assignedInspectorId.trim()
      ? rec.assignedInspectorId.trim()
      : null;
  if (assignedInspectorId !== null && !/^\d+$/.test(assignedInspectorId)) {
    return { ok: false, message: "รหัสผู้ตรวจ QC ที่เลือกไม่ถูกต้อง" };
  }

  if (!Array.isArray(rec.items) || rec.items.length === 0 || rec.items.length > 150) {
    return { ok: false, message: "ไม่พบรายการคำตอบเช็กลิสต์ที่ต้องการบันทึก" };
  }

  const items: AdminFlowTopicInput[] = [];
  for (const rawItem of rec.items) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      return { ok: false, message: "รูปแบบหัวข้อเช็กลิสต์ไม่ถูกต้อง" };
    }
    const it = rawItem as Record<string, unknown>;
    const itemResultId = typeof it.itemResultId === "string" ? it.itemResultId.trim() : "";
    const itemId = Number(it.itemId);
    const status = it.status;
    if (
      !isInspectionGuid(itemResultId) ||
      !Number.isSafeInteger(itemId) ||
      itemId <= 0 ||
      (status !== "NORMAL" && status !== "FAIL" && status !== "NA")
    ) {
      return { ok: false, message: "ข้อมูลสถานะของหัวข้อเช็กลิสต์ไม่ถูกต้อง" };
    }

    const value =
      typeof it.value === "string" ? (it.value.trim() ? it.value.trim() : null) : null;
    const remark =
      typeof it.remark === "string" ? (it.remark.trim() ? it.remark.trim() : null) : null;
    if ((value && value.length > 500) || (remark && remark.length > 500)) {
      return { ok: false, message: "ค่าที่กรอกหรือหมายเหตุต้องไม่เกิน 500 ตัวอักษร" };
    }

    let naKeys: string[] | undefined;
    if (Array.isArray(it.naKeys)) {
      const cleanKeys = it.naKeys
        .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        .map((k) => k.trim());
      if (cleanKeys.some((k) => k.length > 160)) {
        return { ok: false, message: "รหัสจุดตรวจ N/A ไม่ถูกต้อง" };
      }
      naKeys = [...new Set(cleanKeys)].sort();
    }

    const defects: AdminFlowTopicInput["defects"] = [];
    if (Array.isArray(it.defects)) {
      for (const rawDef of it.defects) {
        if (!rawDef || typeof rawDef !== "object") continue;
        const df = rawDef as Record<string, unknown>;
        const defectId = Number(df.defectId);
        if (!Number.isSafeInteger(defectId) || defectId <= 0) {
          return { ok: false, message: "รหัสอาการ Defect ไม่ถูกต้อง" };
        }
        const itemDefectId =
          df.itemDefectId !== null && df.itemDefectId !== undefined && df.itemDefectId !== ""
            ? Number(df.itemDefectId)
            : null;
        if (itemDefectId !== null && (!Number.isSafeInteger(itemDefectId) || itemDefectId <= 0)) {
          return { ok: false, message: "รหัสจุดผูก Defect ไม่ถูกต้อง" };
        }
        const measuredValue =
          typeof df.measuredValue === "string" && df.measuredValue.trim()
            ? df.measuredValue.trim().slice(0, 100)
            : null;
        const locationNote =
          typeof df.locationNote === "string" && df.locationNote.trim()
            ? df.locationNote.trim().slice(0, 200)
            : null;
        const causeTag =
          typeof df.causeTag === "string" &&
          ["SUPPLIER", "TRANSPORT", "INTERNAL", "UNKNOWN"].includes(df.causeTag)
            ? (df.causeTag as "SUPPLIER" | "TRANSPORT" | "INTERNAL" | "UNKNOWN")
            : null;
        defects.push({ itemDefectId, defectId, measuredValue, locationNote, causeTag });
      }
    }

    let photos: AdminFlowTopicInput["photos"];
    if (Array.isArray(it.photos)) {
      photos = [];
      for (const rawPh of it.photos.slice(0, 12)) {
        if (!rawPh || typeof rawPh !== "object") continue;
        const ph = rawPh as Record<string, unknown>;
        const uri = typeof ph.uri === "string" ? ph.uri.trim() : "";
        if (!uri || !isValidImageOrIdUri(uri)) {
          return { ok: false, message: "ไฟล์รูปหลักฐานไม่ถูกต้อง (รองรับเฉพาะไฟล์รูปภาพ JPEG/PNG/WebP)" };
        }
        const defectId =
          ph.defectId !== null && ph.defectId !== undefined && ph.defectId !== ""
            ? Number(ph.defectId)
            : null;
        const part = typeof ph.part === "string" && ph.part.trim() ? ph.part.trim().slice(0, 100) : null;
        const scope = ph.scope === "TOPIC" || ph.scope === "PASS" ? ph.scope : undefined;
        photos.push({ uri, defectId: Number.isSafeInteger(defectId) ? defectId : null, part, scope });
      }
    }

    let video: InspectionVideo | null | undefined;
    if (it.video === null) {
      video = null;
    } else if (it.video !== undefined && typeof it.video === "object") {
      const v = it.video as Record<string, unknown>;
      if (typeof v.uri === "string" && isInspectionGuid(v.uri)) {
        video = { uri: v.uri, durationSeconds: Number(v.durationSeconds ?? 0) };
      } else {
        const parsedClip = readOverviewVideo(it.video);
        if (!parsedClip || parsedClip.uri.length > MAX_FLOW_VIDEO_BYTES) {
          return { ok: false, message: "ไฟล์วิดีโอของหัวข้อไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" };
        }
        video = parsedClip;
      }
    }

    let defectVideos: AdminFlowTopicInput["defectVideos"];
    if (Array.isArray(it.defectVideos)) {
      defectVideos = [];
      for (const rawDv of it.defectVideos.slice(0, 12)) {
        if (!rawDv || typeof rawDv !== "object") continue;
        const dv = rawDv as Record<string, unknown>;
        const defectId = Number(dv.defectId);
        if (!Number.isSafeInteger(defectId) || defectId <= 0) continue;
        const part = typeof dv.part === "string" && dv.part.trim() ? dv.part.trim().slice(0, 100) : null;
        if (typeof dv.uri === "string" && isInspectionGuid(dv.uri)) {
          defectVideos.push({
            uri: dv.uri,
            durationSeconds: Number(dv.durationSeconds ?? 0),
            defectId,
            part,
          });
        } else {
          const parsedClip = readOverviewVideo(rawDv);
          if (!parsedClip || parsedClip.uri.length > MAX_FLOW_VIDEO_BYTES) {
            return { ok: false, message: "ไฟล์วิดีโอของจุดตรวจไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" };
          }
          defectVideos.push({ ...parsedClip, defectId, part });
        }
      }
    }

    items.push({
      itemResultId,
      itemId,
      status,
      value,
      remark,
      naKeys,
      defects,
      photos,
      video,
      defectVideos,
    });
  }

  const unitPhotos: UnitWalkaroundPhoto[] = [];
  if (Array.isArray(rec.unitPhotos)) {
    for (const rawUp of rec.unitPhotos.slice(0, 7)) {
      if (!rawUp || typeof rawUp !== "object") continue;
      const up = rawUp as Record<string, unknown>;
      const slot = typeof up.slot === "string" ? up.slot : "";
      const uri = typeof up.uri === "string" ? up.uri.trim() : "";
      if (!(UNIT_PHOTO_SLOTS as readonly string[]).includes(slot) || !uri || !isValidImageOrIdUri(uri)) {
        return { ok: false, message: "รูปถ่ายรอบตัวเครื่องไม่ถูกต้อง" };
      }
      const typedSlot = slot as UnitPhotoSlot;
      unitPhotos.push({
        id: typeof up.id === "string" ? up.id : undefined,
        slot: typedSlot,
        label:
          typeof up.label === "string" && up.label.trim()
            ? up.label.trim().slice(0, 200)
            : UNIT_PHOTO_SLOT_LABELS[typedSlot],
        uri,
        timestamp: typeof up.timestamp === "string" ? up.timestamp : new Date().toISOString(),
      });
    }
  }

  let overviewVideo: InspectionVideo | null | undefined;
  if (rec.overviewVideo === null) {
    overviewVideo = null;
  } else if (rec.overviewVideo !== undefined && typeof rec.overviewVideo === "object") {
    const ov = rec.overviewVideo as Record<string, unknown>;
    if (typeof ov.uri === "string" && isInspectionGuid(ov.uri)) {
      overviewVideo = { uri: ov.uri, durationSeconds: Number(ov.durationSeconds ?? 0) };
    } else {
      const parsedClip = readOverviewVideo(rec.overviewVideo);
      if (!parsedClip || parsedClip.uri.length > MAX_FLOW_VIDEO_BYTES) {
        return { ok: false, message: "ไฟล์วิดีโอภาพรวมไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" };
      }
      overviewVideo = parsedClip;
    }
  }

  return {
    ok: true,
    value: {
      mode: "submit_flow",
      revision,
      items,
      unitPhotos,
      overviewVideo,
      decision,
      reason,
      assignedInspectorId,
    },
  };
}

export function isInspectionGuid(value: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
