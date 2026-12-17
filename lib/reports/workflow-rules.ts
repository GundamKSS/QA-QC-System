import type { ProgramRole, Role } from "@/lib/auth/types";

/** Default correction SLA when a head returns a specific unit from Report Review (FR-RPT-05: 1 business day). */
export const DEFAULT_RETURN_BUSINESS_DAYS = 1;
export const MAX_RETURN_BUSINESS_DAYS = 14;
export const MIN_WORKFLOW_REASON_LENGTH = 5;
export const MAX_WORKFLOW_REASON_LENGTH = 400;

export type ReportWorkflowAction =
  | "qc_review"
  | "submit_report_review"
  | "approve"
  | "reopen"
  | "return_unit";

export type ReturnedCorrectionFlag = {
  reason: string;
  returnedBy: string;
  returnedById: string | null;
  returnedAt: string;
  dueAt: string;
  previousPlanStatus: string;
  revisionNo: number;
};

export type CorrectionHistoryEntry = ReturnedCorrectionFlag & {
  correctedAt: string;
  correctedBy: string;
  previousResult: string | null;
  newResult: string;
};

export type ReportWorkflowPayload =
  | { action: "qc_review"; remarks: string | null }
  | { action: "submit_report_review"; remarks: string | null }
  | { action: "approve"; remarks: string | null }
  | { action: "reopen"; reason: string }
  | { action: "return_unit"; unitInspectionId: string; reason: string; dueBusinessDays: number };

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Adds N business days (skipping Saturday & Sunday in Asia/Bangkok UTC+7) to a Date.
 * Used for FR-RPT-05 correction deadlines (default 1 business day).
 */
export function addBusinessDays(from: Date, businessDays: number): Date {
  const days = Math.max(1, Math.min(MAX_RETURN_BUSINESS_DAYS, Math.trunc(businessDays)));
  // Shift to Bangkok (+7h) to check weekday accurately regardless of server TZ
  const offsetMs = 7 * 60 * 60 * 1000;
  const cursor = new Date(from.getTime() + offsetMs);
  let remaining = days;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dow !== 0 && dow !== 6) {
      remaining -= 1;
    }
  }
  return new Date(cursor.getTime() - offsetMs);
}

/** Computes whether a returned-for-correction unit is past its due deadline. */
export function computeCorrectionOverdue(
  dueAtIso: string,
  now: Date = new Date(),
): { isOverdue: boolean; overdueHours: number; remainingHours: number } {
  const dueMs = Date.parse(dueAtIso);
  if (Number.isNaN(dueMs)) return { isOverdue: false, overdueHours: 0, remainingHours: 0 };
  const diffMs = now.getTime() - dueMs;
  if (diffMs > 0) {
    return {
      isOverdue: true,
      overdueHours: Math.max(1, Math.ceil(diffMs / 3_600_000)),
      remainingHours: 0,
    };
  }
  return {
    isOverdue: false,
    overdueHours: 0,
    remainingHours: Math.max(0, Math.ceil(-diffMs / 3_600_000)),
  };
}

/** Role authorization for each sensitive Report workflow action (FR-RPT-05 / FR-RPT-06). */
export function canPerformReportAction(
  roles: readonly Role[],
  action: ReportWorkflowAction,
  programRole?: ProgramRole,
): boolean {
  if (programRole === "DEV") return true;
  if (roles.includes("ADMIN")) return true;
  switch (action) {
    case "qc_review":
      return roles.includes("QC_HEAD");
    case "submit_report_review":
      return roles.includes("QA_HEAD") || roles.includes("QC_HEAD");
    case "approve":
    case "reopen":
      return roles.includes("QA_HEAD");
    case "return_unit":
      return roles.includes("QC_HEAD") || roles.includes("QA_HEAD");
  }
}

/** Checks which workflow actions are structurally valid for a given plan status (before quota checks). */
export function isPlanStatusAllowedForAction(status: string, action: ReportWorkflowAction): boolean {
  switch (action) {
    case "qc_review":
      return status === "QC_IN_PROGRESS" || status === "QC_REVIEW";
    case "submit_report_review":
      return status === "QA_PENDING" || status === "QA_IN_PROGRESS";
    case "approve":
      return status === "REPORT_REVIEW" || status === "QA_IN_PROGRESS" || status === "QA_PENDING";
    case "reopen":
      return status === "COMPLETED";
    case "return_unit":
      return (
        status === "QC_IN_PROGRESS" ||
        status === "QC_REVIEW" ||
        status === "QA_PENDING" ||
        status === "QA_IN_PROGRESS" ||
        status === "REPORT_REVIEW"
      );
  }
}

/** Whether a plan's report is locked (approved and immutable until QA Head reopens with reason). */
export function isReportLocked(planStatus: string): boolean {
  return planStatus === "COMPLETED";
}

function cleanOptionalRemarks(raw: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, message: "หมายเหตุไม่ถูกต้อง" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_WORKFLOW_REASON_LENGTH) {
    return { ok: false, message: `หมายเหตุต้องไม่เกิน ${MAX_WORKFLOW_REASON_LENGTH} ตัวอักษร` };
  }
  return { ok: true, value: trimmed };
}

function cleanRequiredReason(raw: unknown, label: string): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof raw !== "string") return { ok: false, message: `กรุณาระบุ${label}` };
  const trimmed = raw.trim();
  if (trimmed.length < MIN_WORKFLOW_REASON_LENGTH) {
    return { ok: false, message: `กรุณาระบุ${label}อย่างน้อย ${MIN_WORKFLOW_REASON_LENGTH} ตัวอักษร` };
  }
  if (trimmed.length > MAX_WORKFLOW_REASON_LENGTH) {
    return { ok: false, message: `${label}ต้องไม่เกิน ${MAX_WORKFLOW_REASON_LENGTH} ตัวอักษร` };
  }
  return { ok: true, value: trimmed };
}

/** Strictly validates JSON payloads sent to POST /api/plans/[id]/report/workflow. */
export function validateWorkflowPayload(
  body: unknown,
): { ok: true; payload: ReportWorkflowPayload } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "รูปแบบคำขอไม่ถูกต้อง" };
  }
  const rec = body as Record<string, unknown>;
  const action = rec.action;

  if (action === "qc_review" || action === "submit_report_review" || action === "approve") {
    const remarks = cleanOptionalRemarks(rec.remarks);
    if (!remarks.ok) return remarks;
    return { ok: true, payload: { action, remarks: remarks.value } };
  }

  if (action === "reopen") {
    const reason = cleanRequiredReason(rec.reason, "เหตุผลในการเปิดรายงานใหม่");
    if (!reason.ok) return reason;
    return { ok: true, payload: { action: "reopen", reason: reason.value } };
  }

  if (action === "return_unit") {
    const unitId = typeof rec.unitInspectionId === "string" ? rec.unitInspectionId.trim() : "";
    if (!GUID_RE.test(unitId)) {
      return { ok: false, message: "กรุณาเลือกเครื่อง (Serial) ที่ต้องการตีกลับ" };
    }
    const reason = cleanRequiredReason(rec.reason, "เหตุผล / สิ่งที่ให้ผู้ตรวจแก้ไข");
    if (!reason.ok) return reason;

    let dueBusinessDays = DEFAULT_RETURN_BUSINESS_DAYS;
    if (rec.dueBusinessDays !== undefined && rec.dueBusinessDays !== null && rec.dueBusinessDays !== "") {
      const parsed = Number(rec.dueBusinessDays);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_RETURN_BUSINESS_DAYS) {
        return {
          ok: false,
          message: `กำหนดแก้ไขต้องอยู่ระหว่าง 1–${MAX_RETURN_BUSINESS_DAYS} วันทำการ`,
        };
      }
      dueBusinessDays = parsed;
    }

    return {
      ok: true,
      payload: {
        action: "return_unit",
        unitInspectionId: unitId,
        reason: reason.value,
        dueBusinessDays,
      },
    };
  }

  return { ok: false, message: "คำสั่ง Workflow รายงานไม่ถูกต้อง" };
}

/** Parses `unit_inspections.flags` safely into a plain record. */
export function parseUnitFlags(raw: string | null | undefined): Record<string, unknown> {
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

/** Reads active `returnedForCorrection` metadata from a unit inspection's `flags` JSON. */
export function parseReturnedForCorrection(raw: string | null | undefined): ReturnedCorrectionFlag | null {
  const flags = parseUnitFlags(raw);
  const entry = flags.returnedForCorrection;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const r = entry as Record<string, unknown>;
  if (typeof r.reason !== "string" || typeof r.dueAt !== "string") return null;
  return {
    reason: r.reason,
    returnedBy: typeof r.returnedBy === "string" ? r.returnedBy : "หัวหน้างาน",
    returnedById: typeof r.returnedById === "string" ? r.returnedById : null,
    returnedAt: typeof r.returnedAt === "string" ? r.returnedAt : r.dueAt,
    dueAt: r.dueAt,
    previousPlanStatus: typeof r.previousPlanStatus === "string" ? r.previousPlanStatus : "REPORT_REVIEW",
    revisionNo: typeof r.revisionNo === "number" && Number.isFinite(r.revisionNo) ? r.revisionNo : 1,
  };
}

/** Reads past `correctionHistory` entries from a unit inspection's `flags` JSON. */
export function parseCorrectionHistory(raw: string | null | undefined): CorrectionHistoryEntry[] {
  const flags = parseUnitFlags(raw);
  const list = flags.correctionHistory;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is CorrectionHistoryEntry => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const rec = item as Record<string, unknown>;
    return typeof rec.reason === "string" && typeof rec.correctedAt === "string";
  });
}

/**
 * Transitions a unit's flags from active `returnedForCorrection` into immutable `correctionHistory`
 * when the inspector submits their corrected checklist.
 */
export function completeCorrectionFlags(
  rawFlags: string | null | undefined,
  completion: {
    correctedAt: string;
    correctedBy: string;
    previousResult: string | null;
    newResult: string;
  },
): string | null {
  const flags = parseUnitFlags(rawFlags);
  const active = parseReturnedForCorrection(rawFlags);
  const next: Record<string, unknown> = { ...flags };
  delete next.__draft;
  delete next.__draftUpdatedAt;
  if (active) {
    const history = parseCorrectionHistory(rawFlags);
    history.push({
      ...active,
      correctedAt: completion.correctedAt,
      correctedBy: completion.correctedBy,
      previousResult: completion.previousResult,
      newResult: completion.newResult,
    });
    next.correctionHistory = history;
    delete next.returnedForCorrection;
  }
  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}

export type HydratedDefectRef<T extends { defectId: number; part?: string | null }> = {
  itemDefectResultId?: string | null;
  defect: T;
};

/**
 * Matches a saved item photo back to its exact defect finding when hydrating a draft for return/correction:
 * 1. Direct match by `itemDefectResultId` (case-insensitive UUID). If an ID is present on the photo
 *    but no defect has that ID, returns `null` rather than guessing another finding.
 * 2. Legacy fallback (no `itemDefectResultId`): match by `(defectId, part)` ONLY when a single
 *    defect matches uniquely. Ambiguous or unmatched photos return `null` and stay at item level.
 */
export function matchHydratedPhotoToDefect<T extends { defectId: number; part?: string | null }>(
  defects: readonly HydratedDefectRef<T>[],
  photo: { itemDefectResultId?: string | null; defectId?: number | null; part?: string | null },
): T | null {
  const resultId = photo.itemDefectResultId?.trim().toLowerCase();
  if (resultId) {
    const exact = defects.find((entry) => entry.itemDefectResultId?.trim().toLowerCase() === resultId);
    return exact ? exact.defect : null;
  }
  if (photo.defectId == null) return null;
  const targetDefectId = Number(photo.defectId);
  const targetPart = (photo.part ?? "").trim();
  const candidates = defects.filter(
    (entry) => entry.defect.defectId === targetDefectId && (entry.defect.part ?? "").trim() === targetPart,
  );
  return candidates.length === 1 ? candidates[0].defect : null;
}
