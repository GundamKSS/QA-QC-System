import { parseOverviewRules } from "@/lib/inspections/overview-rules";
import type { OverviewEvidenceRules } from "@/lib/inspections/types";
import {
  ANIMATION_TYPES,
  BRAND_SEVERITIES,
  INPUT_TYPES,
  PHOTO_RULES,
  TEMPLATE_ROLES,
  VIDEO_RULES,
  type AnimationType,
  type BrandSeverity,
  type Disposition,
  type InputType,
  type InspectionItem,
  type InspectionRole,
  type PhotoRule,
  type TemplateRole,
  type VideoRule,
} from "@/lib/inspections/types";
import { isChecklistReferenceImage, REFERENCE_CAPTION_MAX_LENGTH } from "@/lib/inspections/reference-image";

export const TEMPLATE_ROLE_LABELS: Record<TemplateRole, string> = {
  QC: "ฝั่ง QC",
  QA: "ฝั่ง QA",
  BOTH: "ทั้ง 2 ฝั่ง (QC + QA)",
};

export const BRAND_SEVERITY_LABELS: Record<BrandSeverity, string> = {
  MINOR: "Minor",
  MAJOR: "Major",
  CRITICAL: "Critical",
  NA: "N/A",
};

/** Normalize a raw DB/query string into a valid TemplateRole. */
export function normalizeTemplateRole(raw: unknown, fallback: TemplateRole = "QC"): TemplateRole {
  if (raw === "QA" || raw === "QC" || raw === "BOTH") return raw;
  return fallback;
}

/** True when a template of `templateRole` can be used for `inspectionRole` (QC or QA). */
export function templateSupportsRole(templateRole: TemplateRole, inspectionRole: InspectionRole): boolean {
  return templateRole === "BOTH" || templateRole === inspectionRole;
}

/** Map brand-specific severity + concession flag to default inspection disposition. */
export function defaultDispositionForDefect(
  severity: BrandSeverity,
  isConcession: boolean,
): Disposition {
  if (isConcession) return "CONCESSION";
  if (severity === "CRITICAL") return "REJECT";
  return "REWORK";
}

/** Active master defect item (from dbo.defects) used in Template Builder & two-way sync. */
export type MasterDefectCatalogItem = {
  defectId: number;
  code: string;
  nameTh: string;
  category: string | null;
  severityPuma: BrandSeverity;
  severityOther: BrandSeverity;
  isConcession: boolean;
  requiresValue: boolean;
  valueHint: string | null;
  requiresVideo: boolean;
};

/** Defect binding submitted per checklist step when saving a template version. */
export type ChecklistItemDefectInput = {
  photoRule?: PhotoRule;
  videoRule?: VideoRule;
  defectId: number;
  part?: string | null;
};

/** Hydrated defect bound to a checklist step, enriched with live Master Defect properties. */
export type ChecklistItemDefectDetail = MasterDefectCatalogItem & {
  photoRule?: PhotoRule;
  videoRule?: VideoRule;
  itemDefectId?: number | null;
  part: string | null;
  seq: number;
};

export type ModelChecklistItemInput = {
  topicCode: string | null;
  title: string;
  inputType: InputType;
  isRequired: boolean;
  photoRule: PhotoRule;
  videoRule: VideoRule;
  animationType: AnimationType;
  helpText: string | null;
  referenceImage?: string | null;
  referenceCaption?: string | null;
  /** Explicitly configured defects for this step. Undefined preserves legacy auto-copy behavior. */
  defects?: ChecklistItemDefectInput[];
};

export type ChecklistTemplateLinkedModel = {
  modelId: number;
  modelCode: string;
  modelDescription: string | null;
  brandName: string;
  /** Which side(s) of this model point to this template (QC, QA, or both). */
  roles?: InspectionRole[];
};

export type ChecklistTemplateSummary = {
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  scope: string | null;
  versionId: number;
  versionNo: number;
  itemCount: number;
  updatedAt: string | null;
  linkedModels: ChecklistTemplateLinkedModel[];
};

export type ModelChecklistSummary = {
  modelId: number;
  modelCode: string;
  modelDescription: string | null;
  brandName: string;
  pumpTypeName: string | null;
  role: TemplateRole;
  templateId: number | null;
  qcTemplateId?: number | null;
  qaTemplateId?: number | null;
  templateCode: string;
  templateName?: string;
  versionId: number;
  versionNo: number;
  itemCount: number;
  updatedAt: string | null;
};

export type ModelChecklistPayload = {
  overviewRules?: OverviewEvidenceRules;
  templates: ChecklistTemplateSummary[];
  selectedTemplateId: number;
  models: ModelChecklistSummary[];
  selectedModelId: number;
  role: TemplateRole;
  activeVersionNo: number;
  items: InspectionItem[];
  /** Active defects bound to each item in `items` (keyed by item.id). */
  itemDefects: Record<number, ChecklistItemDefectDetail[]>;
  /** All active Master Defects available for the "+ Defect" picker. */
  defectCatalog: MasterDefectCatalogItem[];
  masterPool: readonly ModelChecklistItemInput[];
};

export type ChecklistVersionHistoryDefect = {
  photoRule?: PhotoRule;
  videoRule?: VideoRule;
  defectId: number;
  code: string;
  nameTh: string;
  part: string | null;
};

export type ChecklistVersionHistoryItem = {
  seq: number;
  topicCode: string | null;
  title: string;
  inputType: InputType;
  isRequired: boolean;
  photoRule: PhotoRule;
  videoRule: VideoRule;
  animationType: AnimationType | null;
  helpText: string | null;
  referenceImage?: string | null;
  referenceCaption?: string | null;
  defects?: ChecklistVersionHistoryDefect[];
};

export type ChecklistVersionHistoryEntry = {
  overviewRules?: OverviewEvidenceRules;
  versionId: number;
  versionNo: number;
  status: string;
  source: string;
  publishedAt: string | null;
  publishedByCode: string | null;
  publishedByName: string | null;
  itemCount: number;
  items: ChecklistVersionHistoryItem[];
};

export type ModelChecklistAuditEntry = {
  id: number;
  at: string;
  action: string;
  actorCode: string | null;
  actorName?: string | null;
  description?: string | null;
  versionNo?: number;
  itemCount?: number;
  ip: string | null;
};

export type ModelChecklistHistoryPayload = {
  templateId?: number;
  templateCode?: string;
  templateName?: string;
  modelId: number;
  modelCode: string;
  modelDescription: string | null;
  role: TemplateRole;
  currentVersionNo: number;
  versions: ChecklistVersionHistoryEntry[];
  auditLogs: ModelChecklistAuditEntry[];
};

/**
 * Common Master Checklist Library Pool (คลังหัวข้อตรวจกลางมาตรฐาน)
 * Admin can 1-click pick from this common pool to add to any template, or create custom items.
 */
export const MASTER_CHECKLIST_POOL: readonly ModelChecklistItemInput[] = [
  {
    topicCode: "CHK-01",
    title: "ตรวจสอบสภาพภายนอก ถังลม และสีเคลือบผิว",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "SCAN_PUMP",
    helpText: "สแกนตรวจดูรอยถลอก รอยบุบ สติกเกอร์รุ่น และความเรียบร้อยของสีตัวถัง",
  },
  {
    topicCode: "CHK-02",
    title: "ตรวจสอบความแน่นของน็อตยึด ฝาสูบ และชิ้นส่วนประกอบ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "PISTON_HEAD",
    helpText: "ตรวจสอบแรงขันน็อตยึดหัวปั๊ม แท่นมอเตอร์ และการ์ดครอบสายพาน",
  },
  {
    topicCode: "CHK-03",
    title: "ตรวจสอบระดับและคุณภาพน้ำมันหล่อลื่นในตาแมว",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "AIR_TANK",
    helpText: "ระดับน้ำมันต้องอยู่กึ่งกลางตาแมว สีใส ไม่ขุ่นหรือมีฟองอากาศ",
  },
  {
    topicCode: "CHK-04",
    title: "ทดสอบการเดินเครื่อง มู่เล่ย์ สายพาน และเสียงรบกวน",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "ALWAYS",
    animationType: "MOTOR_BELT",
    helpText: "เดินเครื่องทดสอบความตึงสายพาน ศูนย์มู่เล่ย์ และบันทึกวิดีโอขณะหมุน",
  },
  {
    topicCode: "CHK-05",
    title: "ตรวจสอบการรั่วซึมของลมตามข้อต่อและเช็ควาล์ว",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "ON_FAIL",
    animationType: "VALVE_LEAK",
    helpText: "ใช้น้ำสบู่ตรวจเช็ครอยรั่วซึมรอบจุดต่อท่อส่งลมและเช็ควาล์ว",
  },
  {
    topicCode: "CHK-06",
    title: "วัดแรงดันตัดอัตโนมัติ (Cut-out Pressure) (Bar)",
    inputType: "NUMBER",
    isRequired: true,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "PRESSURE_GAUGE",
    helpText: "บันทึกค่าแรงดัน (Bar) เมื่อ Pressure Switch ตัดการทำงานอัตโนมัติ",
  },
  {
    topicCode: "CHK-07",
    title: "วัดแรงดันต่อการทำงานอัตโนมัติ (Cut-in Pressure) (Bar)",
    inputType: "NUMBER",
    isRequired: true,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "PRESSURE_GAUGE",
    helpText: "ปล่อยลมออกและบันทึกค่าแรงดัน (Bar) เมื่อมอเตอร์เริ่มทำงานอีกครั้ง",
  },
  {
    topicCode: "CHK-08",
    title: "ตรวจสอบแนวรอยเชื่อมถังลมและวาล์วนิรภัย (Safety Valve)",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "AIR_TANK",
    helpText: "ดึงทดสอบ Safety Valve และตรวจรอยเชื่อมรอบถังลม",
  },
  {
    topicCode: "CHK-09",
    title: "ตรวจวัดกระแสไฟฟ้าขณะเดินเครื่องเต็มพิกัด (Amp)",
    inputType: "NUMBER",
    isRequired: true,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "MOTOR_BELT",
    helpText: "ใช้ Clamp Meter วัดกระแสไฟฟ้า (A) ไม่ให้เกินพิกัดบนเนมเพลทมอเตอร์",
  },
  {
    topicCode: "CHK-10",
    title: "ถ่ายรูปเนมเพลทและสภาพเครื่องสมบูรณ์ก่อนส่งมอบ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ALWAYS",
    videoRule: "NONE",
    animationType: "SCAN_PUMP",
    helpText: "บังคับถ่ายรูปคู่เนมเพลทและตัวเครื่องที่ตรวจผ่านแล้วทุกครั้ง",
  },
  {
    topicCode: "CHK-11",
    title: "ตรวจป้ายรุ่นและหมายเลข Serial",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "SERIAL_PLATE",
    helpText: "อ่านรหัสรุ่นและหมายเลข Serial บนป้าย แล้วเทียบกับข้อมูลในใบงาน",
  },
  {
    topicCode: "CHK-12",
    title: "ตรวจระดับน้ำมันที่ช่องมองระดับ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "OIL_LEVEL",
    helpText: "ดูระดับน้ำมันที่ช่องมอง แล้วเทียบกับช่วงที่ระบุในคู่มือของรุ่น",
  },
  {
    topicCode: "CHK-13",
    title: "ตรวจการตัด-ต่อแรงดัน (Start / Stop) (bar)",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "PRESSURE_CYCLE",
    helpText: "บันทึกค่า Start และ Stop จากเกจ แล้วเทียบกับค่ามาตรฐานของรุ่น",
  },
  {
    topicCode: "CHK-14",
    title: "ตรวจรอยรั่วตามข้อต่อ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "FITTING_BUBBLES",
    helpText: "สังเกตฟองที่เกิดขึ้นซ้ำบริเวณข้อต่อตามวิธีตรวจของรุ่น",
  },
  {
    topicCode: "CHK-15",
    title: "ตรวจแนวรอยเชื่อมถังลม",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "TANK_WELD",
    helpText: "ตรวจแนวรอยเชื่อมรอบถังตามจุดที่ระบุในคู่มือของรุ่น",
  },
  {
    topicCode: "CHK-16",
    title: "ตรวจเกจแรงดันถังและเกจแรงดันจ่าย",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "DUAL_PRESSURE_GAUGES",
    helpText: "ระบุว่าเกจใดแสดงแรงดันถังและเกจใดแสดงแรงดันจ่าย แล้วตรวจตามเกณฑ์ของรุ่น",
  },
  {
    topicCode: "CHK-17",
    title: "ตรวจวาล์วระบายน้ำใต้ถัง",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "TANK_DRAIN",
    helpText: "ตรวจตำแหน่ง ความเรียบร้อย และรอยรั่วรอบวาล์วระบายน้ำตามเกณฑ์ของรุ่น",
  },
  {
    topicCode: "CHK-18",
    title: "ตรวจสภาพวาล์วนิรภัย",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "SAFETY_VALVE",
    helpText: "ตรวจสภาพตัววาล์ว ห่วง และตำแหน่งติดตั้งตามคู่มือของรุ่น",
  },
  {
    topicCode: "CHK-19",
    title: "ตรวจกรองอากาศเข้า",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "INTAKE_FILTER",
    helpText: "ดูความเรียบร้อยของฝาครอบและไส้กรองตามตำแหน่งที่ระบุในคู่มือของรุ่น",
  },
  {
    topicCode: "CHK-20",
    title: "ตรวจล้อ ขาตั้ง และหูจับ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "WHEELS_AND_HANDLE",
    helpText: "ตรวจสภาพและความแน่นของจุดยึดล้อ ขาตั้ง และหูจับ",
  },
  {
    topicCode: "CHK-21",
    title: "ตรวจเสียงผิดปกติและแรงสั่นขณะเดินเครื่อง",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "ON_FAIL",
    animationType: "SOUND_VIBRATION",
    helpText: "สังเกตเสียงบริเวณหัวปั๊มและแรงสั่นที่ฐานตามเกณฑ์ของรุ่น",
  },
];

export type SaveChecklistData = {
  overviewRules?: OverviewEvidenceRules;
  templateId?: number;
  isNewTemplate?: boolean;
  templateCode?: string;
  templateName?: string;
  scope?: string | null;
  modelId?: number;
  role: TemplateRole;
  items: ModelChecklistItemInput[];
};

export type AssignModelTemplateData = {
  action: "assign_model_template";
  modelId: number;
  role: TemplateRole;
  templateId: number | null;
};

export type UpdateMasterDefectData = {
  defectId: number;
  nameTh?: string;
  severityPuma: BrandSeverity;
  severityOther: BrandSeverity;
  isConcession: boolean;
  requiresValue: boolean;
  valueHint: string | null;
};

export type ParsedSaveChecklist =
  | { ok: true; data: SaveChecklistData }
  | { ok: false; message: string };

export type ParsedUpdateMasterDefect =
  | { ok: true; data: UpdateMasterDefectData }
  | { ok: false; message: string };

function parseItemDefects(rawDefects: unknown): ChecklistItemDefectInput[] | undefined {
  if (rawDefects === undefined) return undefined;
  if (!Array.isArray(rawDefects)) return [];
  const seen = new Set<string>();
  const parsed: ChecklistItemDefectInput[] = [];
  for (const entry of rawDefects) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const defectId = Number(obj.defectId);
    if (!Number.isInteger(defectId) || defectId <= 0) continue;
    const partRaw = typeof obj.part === "string" ? obj.part.trim().slice(0, 100) : "";
    const part = partRaw || null;
    const dedupKey = `${defectId}:${part ?? ""}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const photoRule = obj.photoRule === "NONE" || obj.photoRule === "ALWAYS" ? obj.photoRule : "ON_FAIL";
    const videoRule = obj.videoRule === "NONE" || obj.videoRule === "ON_FAIL" || obj.videoRule === "ALWAYS"
      ? obj.videoRule : undefined;
    parsed.push({ defectId, part, photoRule, ...(videoRule !== undefined ? { videoRule } : {}) });
  }
  return parsed;
}

/**
 * Validate payload when Admin saves/publishes a checklist template (or creates a new template).
 */
export function parseSaveModelChecklistInput(raw: {
  overviewRules?: unknown;
  templateId?: unknown;
  isNewTemplate?: unknown;
  templateCode?: unknown;
  templateName?: unknown;
  scope?: unknown;
  modelId?: unknown;
  role?: unknown;
  items?: unknown;
}): ParsedSaveChecklist {
  if (raw.role !== undefined && raw.role !== null && raw.role !== "" && !(TEMPLATE_ROLES as readonly string[]).includes(String(raw.role))) {
    return { ok: false, message: "ฝั่งตรวจไม่ถูกต้อง (ต้องเป็น QC, QA หรือ BOTH)" };
  }
  const role: TemplateRole = normalizeTemplateRole(raw.role, "QC");
  const isNewTemplate = raw.isNewTemplate === true || raw.isNewTemplate === "true" || raw.isNewTemplate === "1";

  const rawTemplateId = raw.templateId !== undefined && raw.templateId !== null && raw.templateId !== "" ? Number(raw.templateId) : undefined;
  const rawModelId = raw.modelId !== undefined && raw.modelId !== null && raw.modelId !== "" ? Number(raw.modelId) : undefined;

  const templateId = rawTemplateId && Number.isInteger(rawTemplateId) && rawTemplateId > 0 ? rawTemplateId : undefined;
  const modelId = rawModelId && Number.isInteger(rawModelId) && rawModelId > 0 ? rawModelId : undefined;

  if (!isNewTemplate && !templateId && !modelId) {
    return { ok: false, message: "กรุณาเลือกเทมเพลตเช็คลิสต์หรือโมเดลที่ต้องการบันทึก" };
  }

  const templateCode = typeof raw.templateCode === "string" ? raw.templateCode.trim().slice(0, 64) : undefined;
  const templateName = typeof raw.templateName === "string" ? raw.templateName.trim().slice(0, 200) : undefined;
  const scopeRaw = typeof raw.scope === "string" ? raw.scope.trim().slice(0, 100) : "";
  const scope = scopeRaw ? scopeRaw : null;

  if (isNewTemplate) {
    if (!templateCode) {
      return { ok: false, message: "กรุณาระบุรหัส Template (เช่น TPL-QC-01)" };
    }
    if (!templateName) {
      return { ok: false, message: "กรุณาระบุชื่อ Template (เช่น Template 1 — ปั๊มลูกสูบ)" };
    }
  }

  let parsedItemsRaw: unknown[] = [];
  if (typeof raw.items === "string") {
    try {
      const json = JSON.parse(raw.items);
      if (Array.isArray(json)) parsedItemsRaw = json;
    } catch {
      return { ok: false, message: "รูปแบบรายการเช็คลิสต์ไม่ถูกต้อง" };
    }
  } else if (Array.isArray(raw.items)) {
    parsedItemsRaw = raw.items;
  }

  if (parsedItemsRaw.length === 0) {
    return { ok: false, message: "ต้องมีหัวข้อเช็คลิสต์อย่างน้อย 1 ขั้นตอน" };
  }
  if (parsedItemsRaw.length > 30) {
    return { ok: false, message: "กำหนดหัวข้อเช็คลิสต์ได้สูงสุดไม่เกิน 30 ขั้นตอนต่อเทมเพลต" };
  }

  const items: ModelChecklistItemInput[] = [];
  for (let i = 0; i < parsedItemsRaw.length; i++) {
    const row = parsedItemsRaw[i] as Record<string, unknown> | null;
    if (!row || typeof row !== "object") {
      return { ok: false, message: `ข้อมูลขั้นตอนที่ ${i + 1} ไม่ถูกต้อง` };
    }

    const title = typeof row.title === "string" ? row.title.trim() : "";
    if (!title) {
      return { ok: false, message: `กรุณาระบุชื่อหัวข้อตรวจในขั้นตอนที่ ${i + 1}` };
    }
    if (title.length > 400) {
      return { ok: false, message: `ชื่อหัวข้อตรวจในขั้นตอนที่ ${i + 1} ยาวเกิน 400 ตัวอักษร` };
    }

    const topicCodeRaw = typeof row.topicCode === "string" ? row.topicCode.trim() : "";
    const topicCode = topicCodeRaw ? topicCodeRaw.slice(0, 32) : `CHK-${String(i + 1).padStart(2, "0")}`;

    const inputType = (INPUT_TYPES as readonly string[]).includes(String(row.inputType))
      ? (String(row.inputType) as InputType)
      : "PASS_FAIL";

    const photoRule = (PHOTO_RULES as readonly string[]).includes(String(row.photoRule))
      ? (String(row.photoRule) as PhotoRule)
      : "ON_FAIL";

    const videoRule = (VIDEO_RULES as readonly string[]).includes(String(row.videoRule))
      ? (String(row.videoRule) as VideoRule)
      : "NONE";

    const animationType = (ANIMATION_TYPES as readonly string[]).includes(String(row.animationType))
      ? (String(row.animationType) as AnimationType)
      : "GENERAL_CHECK";

    const helpTextRaw = typeof row.helpText === "string" ? row.helpText.trim() : "";
    const helpText = helpTextRaw ? helpTextRaw.slice(0, 1000) : null;

    const referenceImage = row.referenceImage ?? null;
    if (referenceImage !== null && !isChecklistReferenceImage(referenceImage)) {
      return { ok: false, message: `รูปอ้างอิงขั้นตอนที่ ${i + 1} ต้องเป็นภาพ JPEG ที่ระบบเตรียมไว้ ขนาดไม่เกิน 96 KB` };
    }
    const referenceCaption = referenceImage && typeof row.referenceCaption === "string"
      ? row.referenceCaption.trim().slice(0, REFERENCE_CAPTION_MAX_LENGTH) || null
      : null;

    const defects = parseItemDefects(row.defects);

    items.push({
      topicCode,
      title,
      inputType,
      isRequired: row.isRequired !== false,
      photoRule,
      videoRule,
      animationType,
      helpText,
      ...(row.referenceImage !== undefined ? { referenceImage, referenceCaption } : {}),
      ...(defects !== undefined ? { defects } : {}),
    });
  }

  return {
    ok: true,
    data: {
      templateId,
      isNewTemplate,
      templateCode,
      templateName,
      scope,
      modelId,
      role,
      items,
      overviewRules: parseOverviewRules(raw.overviewRules),
    },
  };
}

/** Validate payload for inline Master Defect edits triggered from Template Builder (two-way sync). */
export function parseUpdateMasterDefectInput(raw: Record<string, unknown>): ParsedUpdateMasterDefect {
  const defectId = Number(raw.defectId);
  if (!Number.isInteger(defectId) || defectId <= 0) {
    return { ok: false, message: "รหัส Defect ไม่ถูกต้อง" };
  }

  let nameTh: string | undefined;
  if (raw.nameTh !== undefined) {
    const trimmed = typeof raw.nameTh === "string" ? raw.nameTh.trim() : "";
    if (!trimmed) return { ok: false, message: "กรุณาระบุชื่ออาการ (Defect)" };
    if (trimmed.length > 200) return { ok: false, message: "ชื่ออาการยาวเกิน 200 ตัวอักษร" };
    nameTh = trimmed;
  }

  const sevPuma = String(raw.severityPuma ?? "");
  if (!(BRAND_SEVERITIES as readonly string[]).includes(sevPuma)) {
    return { ok: false, message: "ระดับความรุนแรง (PUMA) ไม่ถูกต้อง" };
  }
  const sevOther = String(raw.severityOther ?? "");
  if (!(BRAND_SEVERITIES as readonly string[]).includes(sevOther)) {
    return { ok: false, message: "ระดับความรุนแรง (Other) ไม่ถูกต้อง" };
  }

  const isConcession = raw.isConcession === true || raw.isConcession === "true" || raw.isConcession === "1";
  const requiresValue = raw.requiresValue === true || raw.requiresValue === "true" || raw.requiresValue === "1";
  const hintRaw = typeof raw.valueHint === "string" ? raw.valueHint.trim() : "";
  if (hintRaw.length > 200) {
    return { ok: false, message: "คำแนะนำค่าที่ต้องใส่ยาวเกิน 200 ตัวอักษร" };
  }

  return {
    ok: true,
    data: {
      defectId,
      ...(nameTh !== undefined ? { nameTh } : {}),
      severityPuma: sevPuma as BrandSeverity,
      severityOther: sevOther as BrandSeverity,
      isConcession,
      requiresValue,
      valueHint: requiresValue ? (hintRaw || null) : (hintRaw || null),
    },
  };
}
