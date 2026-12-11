/**
 * Pure business rules and calculation engine for Unit Inspections (docs/03 BR-04, BR-05, BR-18).
 * Pure on purpose: shared by both client (Checklist Runner UI) and server (API validation & audit).
 */

import { parsePumpQr } from "@/lib/plans/qr";
import { estimateDataUrlBytes } from "./photo-watermark";
import {
  ANIMATION_TYPES,
  REQUIRED_UNIT_PHOTO_SLOTS,
  UNIT_PHOTO_SLOTS,
  type AnimationType,
  type Disposition,
  type InspectionItem,
  type InspectionPhoto,
  type InspectionRole,
  type ItemAnswer,
  type RequiredUnitPhotoSlot,
  type SelectedDefect,
  type Severity,
  type UnitAction,
  type UnitEvaluation,
  type UnitPhotoSlot,
  type UnitResult,
  type UnitWalkaroundPhoto,
} from "./types";

export const ANIMATION_TYPE_LABELS: Record<AnimationType, string> = {
  SCAN_PUMP: "สแกนปั๊มลม & สภาพภายนอก",
  PISTON_HEAD: "หัวปั๊ม ลูกสูบ & จุดยึด",
  MOTOR_BELT: "มอเตอร์ สายพาน & มู่เล่ย์",
  PRESSURE_GAUGE: "เกจวัดแรงดัน & Pressure Switch",
  AIR_TANK: "ถังลม ระดับน้ำมัน & รอยเชื่อม",
  VALVE_LEAK: "เช็ควาล์ว ข้อต่อ & รอยรั่วซึม",
  GENERAL_CHECK: "ตรวจสอบมาตรฐานทั่วไป",
};

/**
 * Resolve the minimal vector animation type for a checklist item.
 * Uses explicit `animationType` if configured; otherwise infers from title/topic/seq.
 */
export function inferItemAnimationType(item: InspectionItem): AnimationType {
  if (
    item.animationType &&
    (ANIMATION_TYPES as readonly string[]).includes(item.animationType)
  ) {
    return item.animationType;
  }

  const text = `${item.topicCode ?? ""} ${item.title}`.toLowerCase();
  if (text.includes("สแกน") || text.includes("ภายนอก") || text.includes("serial") || text.includes("สีเคลือบ")) {
    return "SCAN_PUMP";
  }
  if (text.includes("แรงดัน") || text.includes("เกจ") || text.includes("pressure") || text.includes("bar")) {
    return "PRESSURE_GAUGE";
  }
  if (text.includes("สายพาน") || text.includes("มู่เล่ย์") || text.includes("มอเตอร์") || text.includes("เดินเครื่อง")) {
    return "MOTOR_BELT";
  }
  if (text.includes("รั่ว") || text.includes("เช็ควาล์ว") || text.includes("ข้อต่อ")) {
    return "VALVE_LEAK";
  }
  if (text.includes("น็อต") || text.includes("ฝาสูบ") || text.includes("ลูกสูบ") || text.includes("หัวปั๊ม")) {
    return "PISTON_HEAD";
  }
  if (text.includes("น้ำมัน") || text.includes("ถัง") || text.includes("รอยเชื่อม")) {
    return "AIR_TANK";
  }

  switch (item.seq) {
    case 1:
      return "SCAN_PUMP";
    case 2:
      return "PISTON_HEAD";
    case 3:
      return "AIR_TANK";
    case 4:
      return "MOTOR_BELT";
    case 5:
      return "VALVE_LEAK";
    case 6:
      return "PRESSURE_GAUGE";
    default:
      return "GENERAL_CHECK";
  }
}

export const UNIT_RESULT_LABELS: Record<UnitResult, string> = {
  PASS: "ผ่าน",
  CONCESSION: "อนุโลม",
  NOT_PASSED: "ไม่ผ่าน",
};

export const UNIT_ACTION_LABELS: Record<UnitAction, string> = {
  REWORK: "ส่งซ่อม",
  REJECT: "คัดออก",
};

export const DISPOSITION_LABELS: Record<Disposition, string> = {
  CONCESSION: "อนุโลม",
  REWORK: "ส่งซ่อม",
  REJECT: "คัดออก",
  CHOOSE: "เลือก",
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  MINOR: "เล็กน้อย",
  MAJOR: "ปานกลาง",
  CRITICAL: "วิกฤต",
};

export const MIN_SERIAL_LENGTH = 4;

/**
 * BR-04: Evaluate machine-level inspection result from item answers.
 *
 * Rules:
 * 1. PASS: No item failed.
 * 2. CONCESSION: At least one item failed, but ALL selected defects carry CONCESSION disposition.
 * 3. NOT_PASSED: At least one defect carries REWORK, REJECT, or CHOOSE.
 *    - Forced action: If any defect is CRITICAL with REJECT disposition -> forced REJECT (B5).
 *    - Suggested action: REJECT takes priority over REWORK; if all are CHOOSE -> null (no default suggestion).
 *    - For QA role: A failed machine is strictly QA Reject (QA does not order rework directly).
 */
export function evalUnitResult(
  items: readonly InspectionItem[],
  answers: Record<number, ItemAnswer | undefined>,
  options?: { role?: InspectionRole },
): UnitEvaluation {
  const failedItems: { item: InspectionItem; answer: ItemAnswer }[] = [];

  for (const item of items) {
    if (item.inputType === "DISPLAY") continue;
    const answer = answers[item.id];
    if (answer?.status === "FAIL") {
      failedItems.push({ item, answer });
    }
  }

  // 1. All normal (or no fail)
  if (failedItems.length === 0) {
    return {
      result: "PASS",
      failedItems: [],
      allDefects: [],
      suggestedAction: null,
      forcedAction: null,
      reason: "ทุกหัวข้อปกติ",
    };
  }

  const allDefects = failedItems.flatMap((fi) => fi.answer.defects ?? []);

  // 2. All defects are CONCESSION
  if (allDefects.length > 0 && allDefects.every((d) => d.disposition === "CONCESSION")) {
    return {
      result: "CONCESSION",
      failedItems,
      allDefects,
      suggestedAction: null,
      forcedAction: null,
      reason: "อาการที่พบเป็นอาการอนุโลมทั้งหมด (อนุมัติไว้ล่วงหน้า)",
    };
  }

  // 3. NOT_PASSED: contains REWORK, REJECT, or CHOOSE
  // NOTE: Per user direction (แนวทางที่ 1), inspectors have the autonomy to decide between REWORK or REJECT.
  // Critical defects suggest REJECT, but do not hard-lock forcedAction, giving inspectors the ability to order rework.
  const forcedAction: UnitAction | null = null;

  let suggestedAction: UnitAction | null = null;
  if (options?.role === "QA") {
    // QA only rejects back to QC
    suggestedAction = "REJECT";
  } else if (allDefects.some((d) => d.disposition === "REJECT")) {
    suggestedAction = "REJECT";
  } else if (allDefects.some((d) => d.disposition === "REWORK")) {
    suggestedAction = "REWORK";
  } else {
    // All defects are CHOOSE (ผู้ตรวจเลือก) -> no automated suggestion
    suggestedAction = null;
  }

  const nonConcessionDispositions = [
    ...new Set(
      allDefects
        .filter((d) => d.disposition !== "CONCESSION")
        .map((d) => DISPOSITION_LABELS[d.disposition]),
    ),
  ];

  return {
    result: "NOT_PASSED",
    failedItems,
    allDefects,
    suggestedAction,
    forcedAction,
    reason: `พบอาการไม่ผ่าน (${nonConcessionDispositions.join(" / ")})`,
  };
}

export type StepMeasurementField = {
  key: string;
  label: string;
  unit: string;
  required: boolean;
  placeholder: string;
  presets?: readonly string[];
};

export type StepMeasurementConfig = {
  kind: "BELT_TENSION" | "ELECTRICAL_OL" | "MAX_CURRENT" | "PRESSURE_START_STOP";
  fields: readonly StepMeasurementField[];
};

/**
 * Resolves numeric measurement fields embedded inside a PASS_FAIL checklist step
 * (matching New Piston Checklist V.1 columns: ค่าความตึงสายพาน, ค่าOLที่ตั้งค่า, กระแสมอเตอร์สูงสุด, แรงดัน Stop / Start).
 */
export function getStepMeasurementConfig(item: InspectionItem): StepMeasurementConfig | null {
  if (item.inputType !== "PASS_FAIL") return null;
  const title = item.title;

  // Step 16: ตรวจการตัด-ต่อแรงดัน (แรงดัน Stop / แรงดัน Start)
  if (title.includes("ตัด-ต่อแรงดัน") || title.includes("ตัดต่อแรงดัน")) {
    return {
      kind: "PRESSURE_START_STOP",
      fields: [
        {
          key: "stop",
          label: "แรงดันตัด (Stop)",
          unit: "bar",
          required: false,
          placeholder: "เช่น 8.0 หรือ 10.0",
          presets: ["7", "8", "10", "12", "14.5"],
        },
        {
          key: "start",
          label: "แรงดันต่อ (Start)",
          unit: "bar",
          required: false,
          placeholder: "เช่น 6.0 หรือ 8.0",
          presets: ["4", "5", "6", "7", "8"],
        },
      ],
    };
  }

  // Step 15: ตรวจกระแสและโหลดระหว่างอัดลม (กระแสมอเตอร์สูงสุด)
  if (title.includes("กระแสและโหลด")) {
    return {
      kind: "MAX_CURRENT",
      fields: [
        {
          key: "amp",
          label: "กระแสมอเตอร์สูงสุด",
          unit: "A",
          required: false,
          placeholder: "เช่น 4.5, 8.7, 14.2",
        },
      ],
    };
  }

  // Step 13: ตรวจระบบไฟฟ้าและวงจรควบคุม (ค่า OL ที่ตั้งค่า)
  if (title.includes("ระบบไฟฟ้าและวงจรควบคุม")) {
    return {
      kind: "ELECTRICAL_OL",
      fields: [
        {
          key: "ol",
          label: "ค่า OL ที่ตั้งค่า (ถ้ามีแมกเนติกส์)",
          unit: "A",
          required: false,
          placeholder: "เว้นว่างถ้าไม่มีแมกเนติกส์",
          presets: ["3.8", "6.8", "11", "15", "16", "20", "28"],
        },
      ],
    };
  }

  // Step 10: ความถูกต้องสมบูรณ์ของระบบส่งกำลัง (ค่าความตึงสายพาน)
  if (title.includes("ความถูกต้องสมบูรณ์ของระบบส่งกำลัง") || title === "ระบบส่งกำลัง") {
    return {
      kind: "BELT_TENSION",
      fields: [
        {
          key: "belt",
          label: "ค่าความตึงสายพาน (ถ้าวัดค่า)",
          unit: "mm",
          required: false,
          placeholder: "ไม่บังคับ (เช่น 14.5)",
        },
      ],
    };
  }

  return null;
}

/**
 * Parses `answer.value` into a key-value map for step measurement fields.
 * Supports both single-field plain string and multi-field `stop=10 | start=8` format.
 */
export function parseStepMeasurements(
  config: StepMeasurementConfig | null,
  rawValue?: string | null,
): Record<string, string> {
  if (!config || !rawValue) return {};
  const trimmed = rawValue.trim();
  if (!trimmed) return {};

  if (config.fields.length === 1 && !trimmed.includes("=")) {
    return { [config.fields[0].key]: trimmed };
  }

  const out: Record<string, string> = {};
  for (const part of trimmed.split("|")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx > 0) {
      const k = part.slice(0, eqIdx).trim();
      const v = part.slice(eqIdx + 1).trim();
      if (v) out[k] = v;
    }
  }
  return out;
}

/**
 * Formats a key-value map of step measurements back into `answer.value` string.
 */
export function formatStepMeasurements(
  config: StepMeasurementConfig,
  values: Record<string, string>,
): string | null {
  if (config.fields.length === 1) {
    const v = (values[config.fields[0].key] ?? "").trim();
    return v || null;
  }
  const parts: string[] = [];
  for (const f of config.fields) {
    const v = (values[f.key] ?? "").trim();
    if (v) parts.push(`${f.key}=${v}`);
  }
  return parts.length > 0 ? parts.join(" | ") : null;
}

/**
 * Formats a human-readable badge of recorded measurements for display in Summary / Reports.
 */
export function formatMeasurementSummaryBadge(
  item: InspectionItem,
  rawValue?: string | null,
): string | null {
  const config = getStepMeasurementConfig(item);
  if (!config) {
    if (rawValue && rawValue.trim()) {
      const trimmed = rawValue.trim();
      if (item.inputType !== "NUMBER") return trimmed;
      const hint = `${item.title} ${item.helpText ?? ""}`;
      if (/แรงดัน|pressure|\bbar\b/i.test(hint)) return `${trimmed} bar`;
      if (/กระแส|แอมป์|\bamp\b|\bol\b/i.test(hint)) return `${trimmed} A`;
      if (/สายพาน|ความตึง|\bbelt\b|\bmm\b/i.test(hint)) return `${trimmed} mm`;
      return trimmed;
    }
    return null;
  }
  const parsed = parseStepMeasurements(config, rawValue);
  const parts: string[] = [];
  for (const f of config.fields) {
    const v = parsed[f.key];
    if (v) {
      if (config.kind === "PRESSURE_START_STOP") {
        parts.push(`${f.key === "stop" ? "Stop" : "Start"} ${v} ${f.unit}`);
      } else if (config.kind === "MAX_CURRENT") {
        parts.push(`${v} ${f.unit}`);
      } else if (config.kind === "ELECTRICAL_OL") {
        parts.push(`OL ${v} ${f.unit}`);
      } else {
        parts.push(`${v} ${f.unit}`);
      }
    }
  }
  return parts.length > 0 ? parts.join(" / ") : null;
}

/**
 * BR-05: Missing evidence check for a single item.
 *
 * Rules:
 * - When FAIL:
 *   - Must have at least 1 defect selected.
 *   - Must have at least 1 photo taken in-app for each selected defect.
 *   - Must have video if item has videoRule = 'ALWAYS' | 'ON_FAIL', or any selected defect has requiresVideo = true.
 * - When NORMAL:
 *   - Must have video if item has videoRule = 'ALWAYS'.
 */
export function missingEvidenceForItem(
  item: InspectionItem,
  answer?: ItemAnswer | null,
): string[] {
  const missing: string[] = [];
  if (!answer || !answer.status) return missing;

  if (item.inputType === "DISPLAY") return missing;

  if (answer.status === "FAIL") {
    const defects = answer.defects ?? [];
    const photos = answer.photos ?? [];

    if (defects.length === 0) {
      missing.push("เลือกอาการอย่างน้อย 1 อาการ");
    }

    // Check mandatory photo evidence for defects
    if (defects.length > 0) {
      const defectsWithoutPhotos = defects.filter((d) => {
        const hasDirectPhoto = Boolean(d.photos && d.photos.length > 0);
        const hasLinkedPhoto = photos.some(
          (p) => p.defectId === d.defectId && (!d.part || !p.part || p.part === d.part),
        );
        // Legacy backward compatibility: unlinked photo pool if total photos >= defects
        const hasLegacyPhoto = photos.some((p) => !p.defectId);
        return !hasDirectPhoto && !hasLinkedPhoto && !hasLegacyPhoto;
      });

      if (defectsWithoutPhotos.length > 0) {
        if (defectsWithoutPhotos.length === 1) {
          const d = defectsWithoutPhotos[0];
          missing.push(`ถ่ายรูปหลักฐานอย่างน้อย 1 รูป (จุดที่พบ: ${d.nameTh}${d.part ? ` - ${d.part}` : ""})`);
        } else {
          missing.push(`ถ่ายรูปหลักฐานอย่างน้อย 1 รูปสำหรับแต่ละจุด (ยังขาด ${defectsWithoutPhotos.length} จุด)`);
        }
      }
    } else if (photos.length === 0) {
      missing.push("ถ่ายรูปหลักฐานอย่างน้อย 1 รูป");
    }

    const defectsMissingValue = defects.filter(
      (d) => d.requiresValue && !d.measuredValue?.trim(),
    );
    if (defectsMissingValue.length > 0) {
      if (defectsMissingValue.length === 1) {
        const d = defectsMissingValue[0];
        missing.push(`กรอกค่าที่วัดได้ (${d.nameTh}${d.valueHint ? ` — ${d.valueHint}` : ""})`);
      } else {
        missing.push(`กรอกค่าที่วัดได้ให้ครบ (ยังขาด ${defectsMissingValue.length} อาการ)`);
      }
    }

    const videoRequired =
      item.videoRule === "ALWAYS" ||
      item.videoRule === "ON_FAIL" ||
      defects.some((d) => d.requiresVideo);

    if (videoRequired && !answer.video) {
      missing.push("ถ่ายวิดีโอสั้น ≤ 20 วินาที");
    }
  } else if (item.inputType !== "PASS_FAIL" && answer.status !== "NA") {
    if (item.photoRule === "ALWAYS" && (answer.photos ?? []).length === 0) {
      missing.push("ถ่ายรูปหลักฐานอย่างน้อย 1 รูป (หัวข้อนี้บังคับถ่ายรูปทุกครั้ง)");
    }
    if (item.videoRule === "ALWAYS" && !answer.video) {
      missing.push("ถ่ายวิดีโอสั้น ≤ 20 วินาที (หัวข้อนี้บังคับวิดีโอทุกครั้ง)");
    }
  }
  // When status === "NORMAL" (Pass) on PASS_FAIL or status === "NA", no photo, video, or remark is required.

  return missing;
}

/**
 * Helper to sync all photos from selected defects into an item-level photo array,
 * ensuring each photo has defectId and part correctly attached.
 */
export function syncDefectPhotos(
  defects: readonly SelectedDefect[] = [],
  extraPhotos: readonly InspectionPhoto[] = [],
): InspectionPhoto[] {
  const defectPhotos: InspectionPhoto[] = defects.flatMap((d) =>
    (d.photos ?? []).map((p) => ({
      ...p,
      defectId: p.defectId ?? d.defectId,
      itemDefectId: p.itemDefectId ?? d.itemDefectId,
      part: p.part ?? d.part ?? null,
    })),
  );

  const defectPhotoUris = new Set(defectPhotos.map((p) => p.uri));
  const unlinkedPhotos = extraPhotos.filter((p) => !defectPhotoUris.has(p.uri));
  return [...defectPhotos, ...unlinkedPhotos];
}

/**
 * Determines whether a checklist item is considered completed.
 */
export function isItemDone(item: InspectionItem, answer?: ItemAnswer | null): boolean {
  if (item.inputType === "DISPLAY") return true;

  if (item.inputType === "PASS_FAIL") {
    if (!answer?.status) return !item.isRequired;
    return missingEvidenceForItem(item, answer).length === 0;
  }

  if (item.inputType === "NUMBER") {
    if (answer?.status === "NA") return true;
    const val = answer?.value?.trim();
    const hasValidValue = Boolean(val && val.length > 0 && !Number.isNaN(Number(val)));
    if (item.isRequired && !hasValidValue) return false;
    if (missingEvidenceForItem(item, answer).length > 0) return false;
    if (item.photoRule === "ALWAYS" && (answer?.photos ?? []).length === 0) return false;
    if (item.videoRule === "ALWAYS" && !answer?.video) return false;
    return true;
  }

  if (item.inputType === "TEXT") {
    if (answer?.status === "NA") return true;
    const hasValue = Boolean(answer?.value && answer.value.trim().length > 0);
    if (item.isRequired && !hasValue) return false;
    if (missingEvidenceForItem(item, answer).length > 0) return false;
    if (item.photoRule === "ALWAYS" && (answer?.photos ?? []).length === 0) return false;
    if (item.videoRule === "ALWAYS" && !answer?.video) return false;
    return true;
  }

  return !item.isRequired || Boolean(answer?.value && answer.value.trim().length > 0);
}

/**
 * Returns true when every checklist item in `items` satisfies `isItemDone`.
 * Used to automatically open the Screen S07 Summary Modal as soon as all items are completed.
 */
export function areAllItemsDone(
  items: readonly InspectionItem[],
  answers: Record<number, ItemAnswer | undefined>,
): boolean {
  return items.length > 0 && items.every((item) => isItemDone(item, answers[item.id]));
}

/**
 * Block reason if the inspector attempts to leave or navigate away from a failed item
 * without fulfilling the defect selection and photo requirements (AC FR-QC-04/05/06).
 */
export function leaveBlockReason(
  item: InspectionItem,
  answer?: ItemAnswer | null,
): string | null {
  if (item.inputType === "DISPLAY" || answer?.status !== "FAIL") return null;
  const missing = missingEvidenceForItem(item, answer);
  if (missing.length === 0) return null;
  return `หัวข้อ ${item.seq}: ${missing.join(" และ ")} ก่อนไปหัวข้ออื่น`;
}

/**
 * Strict Step-by-Step Gate:
 * Returns the maximum step index (0-based) that the inspector is allowed to access.
 * Step k is unlocked if and only if all steps 0 .. k-1 are completed (`isItemDone`).
 */
export function maxUnlockedStepIndex(
  items: readonly InspectionItem[],
  answers: Record<number, ItemAnswer | undefined>,
): number {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isItemDone(item, answers[item.id])) {
      return i;
    }
  }
  return Math.max(0, items.length - 1);
}

/**
 * Strict Step-by-Step Advance Block Reason:
 * Blocks advancing to the next step if the current step is not yet completed (`isItemDone`),
 * enforcing sequential 1 -> 2 -> 3 -> 4 -> 5 -> 6 progression without skipping.
 */
export function stepAdvanceBlockReason(
  item: InspectionItem,
  answer?: ItemAnswer | null,
): string | null {
  const failBlock = leaveBlockReason(item, answer);
  if (failBlock) return failBlock;

  if (isItemDone(item, answer)) return null;

  const missing = missingEvidenceForItem(item, answer);
  if (missing.length > 0) {
    return `ขั้นตอนที่ ${item.seq}: ยังขาด${missing.join(" และ ")}`;
  }

  if (item.inputType === "PASS_FAIL") {
    return `กรุณาเลือกผลขั้นตอนที่ ${item.seq} ก่อน (ห้ามข้ามขั้นตอน)`;
  }
  if (item.inputType === "NUMBER") {
    return `กรุณากรอกค่าขั้นตอนที่ ${item.seq} ก่อน (ห้ามข้ามขั้นตอน)`;
  }
  return `กรุณาทำขั้นตอนที่ ${item.seq} ให้เสร็จก่อน (ห้ามข้ามขั้นตอน)`;
}

/**
 * Checks whether jumping from `currentIndex` to `targetIndex` is permitted under strict step-by-step rules.
 * - Backward navigation (`targetIndex < currentIndex`) is allowed once any incomplete FAIL evidence on the current item is resolved.
 * - Forward navigation (`targetIndex > currentIndex`) is only allowed up to `maxUnlockedStepIndex`.
 */
export function canJumpToStep(
  items: readonly InspectionItem[],
  answers: Record<number, ItemAnswer | undefined>,
  currentIndex: number,
  targetIndex: number,
  options?: { maxUnlocked?: number },
): { allowed: true } | { allowed: false; reason: string } {
  if (targetIndex === currentIndex) return { allowed: true };

  const currentItem = items[currentIndex];
  if (currentItem) {
    const failBlock = leaveBlockReason(currentItem, answers[currentItem.id]);
    if (failBlock) {
      return { allowed: false, reason: failBlock };
    }
  }

  const unlocked = options?.maxUnlocked ?? maxUnlockedStepIndex(items, answers);
  if (targetIndex > unlocked) {
    const isCurrentFail = currentItem && answers[currentItem.id]?.status === "FAIL";
    if (isCurrentFail && isItemDone(currentItem, answers[currentItem.id])) {
      return {
        allowed: false,
        reason: `ขั้นตอนที่ ${currentItem.seq}: กรุณากด "ถัดไป" เพื่อยืนยันผลตรวจและปลดล็อกขั้นตอนถัดไป`,
      };
    }
    const blockingItem = items[unlocked];
    const seqLabel = blockingItem ? blockingItem.seq : unlocked + 1;
    return {
      allowed: false,
      reason: `กรุณาทำขั้นตอนที่ ${seqLabel} ให้เสร็จก่อน (ห้ามข้ามขั้นตอน)`,
    };
  }

  return { allowed: true };
}

/**
 * Returns required items that remain unanswered or incomplete.
 */
export function unansweredRequiredItems(
  items: readonly InspectionItem[],
  answers: Record<number, ItemAnswer | undefined>,
): InspectionItem[] {
  return items.filter((item) => item.isRequired && !isItemDone(item, answers[item.id]));
}

/**
 * BR-18: Standardized serial normalization.
 * Strips whitespace, uppercase, removes leading zero noise.
 */
export function normalizeSerial(serial: string): string {
  return serial.normalize("NFKC").trim().replace(/\s+/g, "").toUpperCase();
}

export type SerialValidationResult =
  | { ok: true; serial: string }
  | { ok: false; serial: string; message: string };

/**
 * BR-18: Validate pump serial before starting an inspection.
 * Checks for minimum length and uniqueness within the current inspection plan.
 */
export function validateSerial(
  rawSerial: string,
  options: { existingSerials: readonly string[]; minLength?: number },
): SerialValidationResult {
  const serial = normalizeSerial(rawSerial);
  const minLength = options.minLength ?? MIN_SERIAL_LENGTH;

  if (!serial) {
    return { ok: false, serial, message: "กรุณาระบุ Serial ปั๊ม" };
  }

  if (serial.length < minLength) {
    return {
      ok: false,
      serial,
      message: `Serial สั้นเกินไป (ต้องมีอย่างน้อย ${minLength} ตัวอักษร)`,
    };
  }

  const normalizedExisting = new Set(options.existingSerials.map((s) => normalizeSerial(s)));
  if (normalizedExisting.has(serial)) {
    return {
      ok: false,
      serial,
      message: `Serial ${serial} ได้รับการตรวจแล้วในแผนนี้ — บันทึกซ้ำไม่ได้`,
    };
  }

  return { ok: true, serial };
}

/**
 * Extract serial number from either a raw text barcode or a domestic pump QR code sticker.
 */
export function extractSerial(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (trimmed.includes("|")) {
    const qrResult = parsePumpQr(trimmed);
    if (qrResult.ok) {
      return normalizeSerial(qrResult.data.serial);
    }
  }
  return normalizeSerial(trimmed);
}

/**
 * Roles where whole-unit 4-side walkaround photos are mandatory when the unit passes (PASS / CONCESSION).
 * Easily configurable if QA later requires mandatory photos as well.
 */
export const UNIT_PHOTO_REQUIRED_ROLES: readonly InspectionRole[] = ["QC"];

export const MAX_EXTRA_UNIT_PHOTOS = 3;

export const UNIT_PHOTO_SLOT_LABELS: Record<UnitPhotoSlot, string> = {
  FRONT: "ด้านหน้า",
  BACK: "ด้านหลัง",
  LEFT: "ด้านซ้าย",
  RIGHT: "ด้านขวา",
  EXTRA_1: "เพิ่มเติม 1",
  EXTRA_2: "เพิ่มเติม 2",
  EXTRA_3: "เพิ่มเติม 3",
};

export const UNIT_PHOTO_SLOT_HINTS: Record<RequiredUnitPhotoSlot, string> = {
  FRONT: "เห็นหัวปั๊ม มอเตอร์ และภาพรวมด้านหน้าตัวเครื่อง",
  BACK: "เห็นด้านหลังถังลม การ์ดสายพาน หรือจุดต่อท่อ",
  LEFT: "เห็นด้านข้างซ้าย ตาแมวน้ำมัน วาล์วเดรนน้ำ และขาตั้ง",
  RIGHT: "เห็นด้านข้างขวา เกจวัดแรงดัน และสวิตช์ควบคุม",
};

export const EXTRA_UNIT_PHOTO_PRESETS = [
  "เนมเพลท / Serial ปั๊ม & มอเตอร์",
  "เกจแรงดัน / Pressure Switch",
  "ด้านบน / ชุดหัวปั๊ม & มู่เล่ย์",
  "อุปกรณ์แถม / คู่มือ / ก่อนแพ็ก",
] as const;

/**
 * Returns true when the unit walkaround photo step should be offered
 * (PASS or CONCESSION; skipped when NOT_PASSED).
 */
export function shouldOfferUnitPhotos(result: UnitResult): boolean {
  return result === "PASS" || result === "CONCESSION";
}

/**
 * Returns true when the 4 mandatory walkaround angles must be completed before submitting.
 */
export function requiresUnitPhotos(
  result: UnitResult,
  role: InspectionRole = "QC",
): boolean {
  return shouldOfferUnitPhotos(result) && UNIT_PHOTO_REQUIRED_ROLES.includes(role);
}

const VALID_UNIT_SLOT_SET = new Set<string>(UNIT_PHOTO_SLOTS);

/**
 * Sanitizes and deduplicates raw unit walkaround photo input (latest photo per slot wins).
 */
export function normalizeUnitPhotos(raw: unknown): UnitWalkaroundPhoto[] {
  if (!Array.isArray(raw)) return [];

  const bySlot = new Map<UnitPhotoSlot, UnitWalkaroundPhoto>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<UnitWalkaroundPhoto>;
    if (typeof item.slot !== "string" || !VALID_UNIT_SLOT_SET.has(item.slot)) continue;
    if (typeof item.uri !== "string" || !item.uri.trim()) continue;

    const slot = item.slot as UnitPhotoSlot;
    const rawLabel = typeof item.label === "string" ? item.label.trim() : "";
    const label = (rawLabel || UNIT_PHOTO_SLOT_LABELS[slot]).slice(0, 200);
    const timestamp =
      typeof item.timestamp === "string" && !Number.isNaN(Date.parse(item.timestamp))
        ? item.timestamp
        : new Date().toISOString();
    const bytes =
      typeof item.bytes === "number" && Number.isFinite(item.bytes) && item.bytes >= 0
        ? Math.round(item.bytes)
        : estimateDataUrlBytes(item.uri);

    bySlot.set(slot, {
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : undefined,
      slot,
      label,
      uri: item.uri,
      timestamp,
      bytes,
    });
  }

  return UNIT_PHOTO_SLOTS.flatMap((slot) => {
    const found = bySlot.get(slot);
    return found ? [found] : [];
  });
}

/**
 * Returns missing required 4-side walkaround photo slots for the given result and role.
 */
export function missingUnitPhotoSlots(
  result: UnitResult,
  photos: readonly UnitWalkaroundPhoto[] | undefined,
  role: InspectionRole = "QC",
): RequiredUnitPhotoSlot[] {
  if (!requiresUnitPhotos(result, role)) return [];
  const present = new Set((photos ?? []).filter((p) => Boolean(p.uri?.trim())).map((p) => p.slot));
  return REQUIRED_UNIT_PHOTO_SLOTS.filter((slot) => !present.has(slot));
}

/**
 * Builds a concise Thai validation blocker message for missing required unit walkaround photos.
 */
export function formatMissingUnitPhotosMessage(
  missingSlots: readonly RequiredUnitPhotoSlot[],
): string | null {
  if (missingSlots.length === 0) return null;
  const labels = missingSlots.map((slot) => UNIT_PHOTO_SLOT_LABELS[slot]).join(", ");
  return `กรุณาถ่ายรูปรอบตัวเครื่องให้ครบ 4 ด้าน (ยังขาด: ${labels})`;
}
