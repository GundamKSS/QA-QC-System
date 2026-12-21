import { overviewEvidenceRequired, readOverviewVideo } from "@/lib/inspections/overview-rules";
import type { InspectionVideo } from "@/lib/inspections/types";
import {
  evalUnitResult,
  formatMissingUnitPhotosMessage,
  defectRowKey,
  matchesDefect,
  missingEvidenceForItem,
  requiresDefectVideo,
  missingUnitPhotoSlots,
  normalizeUnitPhotos,
  unansweredRequiredItems,
  validateSerial,
} from "./rules";
import type {
  CompletedInspectionInput,
  InspectionQuota,
  InspectionStore,
  InspectionTemplateData,
  NewClaimInput,
  StoredInspection,
} from "./store";
import type {
  EntryMode,
  InspectionRole,
  ItemAnswer,
  RequiredUnitPhotoSlot,
  SerialEntryMode,
  UnitAction,
  UnitEvaluation,
  UnitWalkaroundPhoto,
} from "./types";

export type InspectionContext = {
  actorId: string;
  actorName: string;
  ip?: string | null;
  userAgent?: string | null;
  now?: Date;
};

/** Load checklist template and defect items for a plan and role. */
export async function loadInspectionTemplate(
  store: InspectionStore,
  planId: number,
  role: InspectionRole = "QC",
): Promise<InspectionTemplateData | null> {
  return store.getTemplate(planId, role);
}

/** Get live queue quota and active claims for a work order. */
export async function loadWorkOrderQuota(
  store: InspectionStore,
  workOrderId: string,
): Promise<InspectionQuota | null> {
  return store.getQuota(workOrderId);
}

export type ClaimUnitInput = {
  planId: number;
  workOrderId: string;
  role?: InspectionRole;
  serialPump: string;
  serialMotor?: string | null;
  serialSupplier?: string | null;
  serialEntryMode?: SerialEntryMode;
  entryMode?: EntryMode;
  inspectionId?: string;
  existingSerials?: string[];
};

export type ClaimUnitResult =
  | { kind: "claimed"; inspection: StoredInspection; quota: InspectionQuota }
  | { kind: "resumed"; inspection: StoredInspection; quota: InspectionQuota }
  | { kind: "invalid_serial"; message: string }
  | { kind: "already_completed"; message: string }
  | { kind: "claimed_by_other"; message: string; inspectorName: string; quota: InspectionQuota }
  | { kind: "quota_full"; message: string; quota: InspectionQuota }
  | { kind: "not_found"; message: string };

/**
 * Claim and reserve a unit for inspection (Live Unit Claiming pool).
 * Locks the serial number to the inspector and deducts from the live quota.
 */
export async function claimUnitInspection(
  store: InspectionStore,
  input: ClaimUnitInput,
  context: InspectionContext,
): Promise<ClaimUnitResult> {
  // 1. Validate serial format and uniqueness
  const validation = validateSerial(input.serialPump, {
    existingSerials: input.existingSerials ?? [],
  });
  if (!validation.ok) {
    return { kind: "invalid_serial", message: validation.message };
  }

  const claimInput: NewClaimInput = {
    id: input.inspectionId,
    planId: input.planId,
    workOrderId: input.workOrderId,
    role: input.role ?? "QC",
    serialPump: validation.serial,
    serialMotor: input.serialMotor,
    serialSupplier: input.serialSupplier,
    serialEntryMode: input.serialEntryMode ?? "MANUAL",
    entryMode: input.entryMode ?? "LIVE",
    inspectorId: context.actorId,
    inspectorName: context.actorName,
  };

  const outcome = await store.claimUnit(claimInput);
  return outcome;
}

/** Cancel / release an in-progress unit claim, returning the quota back to the pool. */
export async function cancelUnitClaim(
  store: InspectionStore,
  inspectionId: string,
  context: InspectionContext,
): Promise<boolean> {
  return store.cancelClaim(inspectionId, context.actorId);
}

export type SubmitInspectionInput = {
  inspectionId: string;
  workOrderId: string;
  planId: number;
  role?: InspectionRole;
  answers: Record<number, ItemAnswer>;
  decision?: UnitAction | null;
  unitPhotos?: UnitWalkaroundPhoto[];
  overviewVideo?: InspectionVideo | null;
};

export type SubmitInspectionResult =
  | {
      kind: "saved";
      inspection: StoredInspection;
      evaluation: UnitEvaluation;
      qtyDone: number;
      qtyNeed: number;
    }
  | { kind: "incomplete"; message: string; missingItemIds: number[] }
  | { kind: "missing_unit_photos"; message: string; missingSlots: RequiredUnitPhotoSlot[] }
  | { kind: "decision_required"; message: string }
  | { kind: "forced_reject"; message: string }
  | { kind: "not_found"; message: string }
  | { kind: "not_in_progress"; message: string };

/**
 * Submit completed inspection answers, evaluate result according to BR-04,
 * and update the work order's inspected count.
 */
export async function submitUnitInspection(
  store: InspectionStore,
  input: SubmitInspectionInput,
  context: InspectionContext,
): Promise<SubmitInspectionResult> {
  const claim = await store.findInspection(input.inspectionId);
  if (!claim?.workOrderId || claim.inspectorId !== context.actorId ||
      claim.workOrderId.toLowerCase() !== input.workOrderId.toLowerCase() ||
      claim.planId !== input.planId || claim.role !== (input.role ?? "QC")) {
    return { kind: "not_found", message: "ไม่พบรายการตรวจที่ตรงกับผู้จองและใบงานนี้" };
  }
  if (claim.status !== "IN_PROGRESS") {
    return { kind: "not_in_progress", message: "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ" };
  }
  const role = claim.role;
  const templateData = await store.getTemplate(claim.planId, role, claim.templateVersionId);
  if (!templateData?.items.length) return { kind: "not_found", message: "ไม่พบแบบตรวจที่ใช้จองเครื่องนี้" };
  const items = templateData.items.map((item) => ({
    ...item,
    defectBindings: templateData.itemDefects[item.id],
  }));

  // 1.5 Validate answer statuses before touching DB (avoids SQL CHECK constraint 503 on bad input)
  const VALID_ITEM_STATUSES = new Set(["NORMAL", "FAIL", "NA"]);
  const invalidStatusIds: number[] = [];
  for (const [rawKey, ans] of Object.entries(input.answers)) {
    if (ans?.status != null && !VALID_ITEM_STATUSES.has(ans.status)) {
      const numericId = Number(rawKey);
      if (Number.isFinite(numericId)) invalidStatusIds.push(numericId);
    }
  }
  if (invalidStatusIds.length > 0) {
    return {
      kind: "incomplete",
      message: "สถานะผลตรวจไม่ถูกต้อง (ต้องเป็น NORMAL, FAIL หรือ NA)",
      missingItemIds: invalidStatusIds,
    };
  }

  const templateIds = new Set(items.map((item) => item.id));
  if (Object.keys(input.answers).some((id) => !templateIds.has(Number(id)))) {
    return { kind: "incomplete", message: "หัวข้อในร่างไม่ตรงกับแบบตรวจของรายการนี้ กรุณาตรวจสอบก่อนส่ง", missingItemIds: [] };
  }

  // 2. Validate all required items are answered with adequate evidence
  for (const item of items) {
    const answer = input.answers[item.id];
    if (answer?.defectVideos === undefined) continue;
    const bindings = item.defectBindings ?? [];
    const seen = new Set<number>();
    const valid = Array.isArray(answer.defectVideos) && answer.defectVideos.every((clip) => {
      if (!clip || !readOverviewVideo(clip)) return false;
      const index = bindings.findIndex((binding) => matchesDefect(clip, binding));
      const binding = bindings[index];
      if (!binding || binding.defectId !== clip.defectId || (binding.part ?? "") !== (clip.part ?? "") ||
          seen.has(index) || answer.status === "NA" || answer.naDefectKeys?.includes(defectRowKey(binding, index))) return false;
      seen.add(index);
      const choice = answer.status === "FAIL" && answer.defects?.some((d) => matchesDefect(d, binding)) ? "NG" : "PASS";
      return requiresDefectVideo(binding, choice) || (binding.videoRule ?? (binding.requiresVideo ? "ON_FAIL" : "NONE")) === "NONE";
    });
    if (!valid) return { kind: "incomplete", message: `วิดีโอรายจุดไม่ตรงกับรายการตรวจในหัวข้อ ${item.seq}`, missingItemIds: [item.id] };
  }
  const missing = unansweredRequiredItems(items, input.answers);
  if (missing.length > 0) {
    const firstMissing = missing[0];
    const firstAnswer = input.answers[firstMissing.id];
    const firstEvidence = missingEvidenceForItem(firstMissing, firstAnswer);
    const firstReason = firstEvidence[0] ?? (
      firstAnswer?.status && (firstMissing.inputType === "NUMBER" || firstMissing.inputType === "TEXT") && !firstAnswer.value?.trim()
        ? "ยังไม่ได้กรอกค่าที่วัดได้"
        : null
    );
    const detailSuffix = firstReason ? ` — หัวข้อ ${firstMissing.seq}: ${firstReason}` : "";
    return {
      kind: "incomplete",
      message: `ยังตอบไม่ครบ ${missing.length} หัวข้อบังคับ (หัวข้อ ${missing.map((m) => m.seq).join(", ")})${detailSuffix}`,
      missingItemIds: missing.map((m) => m.id),
    };
  }

  // 3. Evaluate machine outcome (BR-04)
  const evaluation = evalUnitResult(items, input.answers, { role });

  // 3.5 Validate 4-side walkaround photos when PASS/CONCESSION on required role
  const unitPhotos = normalizeUnitPhotos(input.unitPhotos);
  if (templateData.overviewRules?.photoRule === "ALWAYS" && unitPhotos.length > 5) {
    return { kind: "incomplete", message: "รูปหลักฐานภาพรวมต้องไม่เกิน 5 รูป", missingItemIds: [] };
  }
  const missingSlots = missingUnitPhotoSlots(evaluation.result, unitPhotos, role, templateData.overviewRules?.photoRule);
  if (missingSlots.length > 0) {
    return {
      kind: "missing_unit_photos",
      message: formatMissingUnitPhotosMessage(missingSlots)!,
      missingSlots,
    };
  }

  const overviewVideo = readOverviewVideo(input.overviewVideo);
  if (overviewEvidenceRequired(templateData.overviewRules?.videoRule, evaluation.result) && !overviewVideo) {
    return { kind: "incomplete", message: "กรุณาถ่ายวิดีโอภาพรวมก่อนส่งผลตรวจ", missingItemIds: [] };
  }

  // 4. Validate decision for NOT_PASSED
  let action: UnitAction | null = null;
  if (evaluation.result === "NOT_PASSED") {
    if (!input.decision) {
      return {
        kind: "decision_required",
        message: "ผลตรวจไม่ผ่าน กรุณาเลือกว่าจะส่งซ่อม (Rework) หรือคัดออก (Reject)",
      };
    }
    action = input.decision;
  }

  // 5. Save to database/store
  const completedInput: CompletedInspectionInput = {
    inspectionId: input.inspectionId,
    workOrderId: claim.workOrderId,
    planId: claim.planId,
    role,
    answers: input.answers,
    result: evaluation.result,
    action,
    suggestedAction: evaluation.suggestedAction,
    inspectorId: context.actorId,
    unitPhotos: evaluation.result === "NOT_PASSED" && !templateData.overviewRules?.photoRule ? [] : unitPhotos,
    overviewVideo,
  };

  const outcome = await store.submitResult(completedInput);

  if (outcome.kind !== "saved") {
    return outcome;
  }

  return {
    kind: "saved",
    inspection: outcome.inspection,
    evaluation,
    qtyDone: outcome.qtyDone,
    qtyNeed: outcome.qtyNeed,
  };
}
