import { parseOverviewRules } from "@/lib/inspections/overview-rules";
import type { OverviewEvidenceRules } from "@/lib/inspections/types";
import "server-only";
import { dbConfigured } from "@/lib/db/config";
import { templateUpdateDraftGuard } from "@/lib/db/inspection-drafts";
import { getPool, sql } from "@/lib/db/pool";
import { inferItemAnimationType } from "@/lib/inspections/rules";
import { DEMO_INSPECTION_ITEMS } from "@/lib/inspections/store";
import { COMPRESSOR_CHECK_ANIMATION_TYPES, DETAILED_ANIMATION_TYPES } from "@/lib/inspections/types";
import type {
  AnimationType,
  BrandSeverity,
  InputType,
  InspectionItem,
  InspectionRole,
  TemplateRole,
} from "@/lib/inspections/types";
import { ACTIVE_PLAN_STATUSES_SQL, deriveDefectSeverity } from "@/lib/master/sql";
import {
  MASTER_CHECKLIST_POOL,
  defaultDispositionForDefect,
  normalizeTemplateRole,
  templateSupportsRole,
  type ChecklistItemDefectDetail,
  type ChecklistItemDefectInput,
  type ChecklistTemplateLinkedModel,
  type ChecklistTemplateSummary,
  type ChecklistVersionHistoryDefect,
  type ChecklistVersionHistoryEntry,
  type ChecklistVersionHistoryItem,
  type MasterDefectCatalogItem,
  type ModelChecklistAuditEntry,
  type ModelChecklistHistoryPayload,
  type ModelChecklistPayload,
  type ModelChecklistSummary,
  type SaveChecklistData,
  type UpdateMasterDefectData,
} from "@/lib/master/model-checklist-types";

type MemoryTemplateRecord = {
  overviewRules?: OverviewEvidenceRules;
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  scope: string | null;
  versionId: number;
  versionNo: number;
  updatedAt: string;
  items: InspectionItem[];
  /** Defect bindings keyed by item.id */
  itemDefectRefs: Record<number, ChecklistItemDefectInput[]>;
  history?: ChecklistVersionHistoryEntry[];
  auditLogs?: ModelChecklistAuditEntry[];
};

type MemoryModelLink = {
  modelId: number;
  modelCode: string;
  modelDescription: string | null;
  brandName: string;
  pumpTypeName: string | null;
  templates: Record<InspectionRole, number | null>;
};

const INITIAL_MEMORY_DEFECT_CATALOG: MasterDefectCatalogItem[] = [
  {
    defectId: 3,
    code: "DEF00001",
    nameTh: "ชิ้นส่วนชำรุด แตกหัก หรือผิดสเปก",
    category: "Assembly Issue",
    severityPuma: "CRITICAL",
    severityOther: "CRITICAL",
    isConcession: false,
    requiresValue: false,
    valueHint: null,
    requiresVideo: false,
  },
  {
    defectId: 5,
    code: "DEF00003",
    nameTh: "สีถลอก / รอยขีดข่วนภายนอก",
    category: "Cosmetic",
    severityPuma: "MINOR",
    severityOther: "MINOR",
    isConcession: true,
    requiresValue: false,
    valueHint: null,
    requiresVideo: false,
  },
  {
    defectId: 8,
    code: "DEF00006",
    nameTh: "พบการรั่วซึม (ลม / น้ำมัน)",
    category: "Leakage",
    severityPuma: "MAJOR",
    severityOther: "MAJOR",
    isConcession: false,
    requiresValue: false,
    valueHint: null,
    requiresVideo: true,
  },
  {
    defectId: 10,
    code: "DEF00008",
    nameTh: "น็อตยึดหรือชิ้นส่วนประกอบหลวม",
    category: "Assembly Issue",
    severityPuma: "MAJOR",
    severityOther: "MAJOR",
    isConcession: false,
    requiresValue: false,
    valueHint: null,
    requiresVideo: false,
  },
  {
    defectId: 11,
    code: "DEF00011",
    nameTh: "ไม่ติดสติ๊กเกอร์เกรด A สีทอง",
    category: "Labeling",
    severityPuma: "CRITICAL",
    severityOther: "NA",
    isConcession: false,
    requiresValue: false,
    valueHint: null,
    requiresVideo: false,
  },
  {
    defectId: 120,
    code: "DEF00118",
    nameTh: "เสียงดังผิดปกติ / สั่นสะเทือนเกินเกณฑ์",
    category: "Performance",
    severityPuma: "MAJOR",
    severityOther: "MAJOR",
    isConcession: false,
    requiresValue: false,
    valueHint: null,
    requiresVideo: true,
  },
  {
    defectId: 121,
    code: "DEF00121",
    nameTh: "กระแสสูงเกินเกณฑ์ที่ยอมรับได้",
    category: "Electrical",
    severityPuma: "CRITICAL",
    severityOther: "CRITICAL",
    isConcession: false,
    requiresValue: true,
    valueHint: "ใส่ค่ากระแสเกินเนมเพลท 10% (Amp)",
    requiresVideo: false,
  },
  {
    defectId: 122,
    code: "DEF00122",
    nameTh: "แรงดันลมที่ตัดสูงกว่าสเปคเครื่อง",
    category: "Performance",
    severityPuma: "MAJOR",
    severityOther: "MAJOR",
    isConcession: false,
    requiresValue: true,
    valueHint: "ใส่ค่าแรงดันตัดที่วัดได้ (Bar)",
    requiresVideo: false,
  },
];

function hydrateItemDefects(
  items: readonly InspectionItem[],
  refsByItem: Record<number, ChecklistItemDefectInput[]>,
  catalog: readonly MasterDefectCatalogItem[],
): Record<number, ChecklistItemDefectDetail[]> {
  const byId = new Map(catalog.map((d) => [d.defectId, d]));
  const result: Record<number, ChecklistItemDefectDetail[]> = {};
  for (const item of items) {
    const refs = refsByItem[item.id] ?? [];
    const hydrated: ChecklistItemDefectDetail[] = [];
    refs.forEach((ref, idx) => {
      const master = byId.get(ref.defectId);
      if (!master) return;
      hydrated.push({
        ...master,
        itemDefectId: item.id * 100 + idx + 1,
        part: ref.part ?? null,
        photoRule: ref.photoRule ?? "ON_FAIL",
        videoRule: ref.videoRule,
        seq: idx + 1,
      });
    });
    result[item.id] = hydrated;
  }
  return result;
}

function toHistoryDefects(
  refs: readonly ChecklistItemDefectInput[] | undefined,
  catalog: readonly MasterDefectCatalogItem[],
): ChecklistVersionHistoryDefect[] {
  if (!refs || refs.length === 0) return [];
  const byId = new Map(catalog.map((d) => [d.defectId, d]));
  const out: ChecklistVersionHistoryDefect[] = [];
  for (const ref of refs) {
    const d = byId.get(ref.defectId);
    if (!d) continue;
    out.push({
      defectId: d.defectId,
      code: d.code,
      nameTh: d.nameTh,
      part: ref.part ?? null,
      photoRule: ref.photoRule ?? "ON_FAIL",
      videoRule: ref.videoRule,
    });
  }
  return out;
}

function toChecklistVersionHistoryItem(it: {
  seq: number;
  topicCode?: string | null;
  title: string;
  inputType: InputType;
  isRequired?: boolean;
  photoRule?: string | null;
  videoRule?: string | null;
  animationType?: AnimationType | null;
  helpText?: string | null;
  referenceImage?: string | null;
  referenceCaption?: string | null;
  defects?: ChecklistVersionHistoryDefect[];
}): ChecklistVersionHistoryItem {
  return {
    seq: it.seq,
    topicCode: it.topicCode ?? null,
    title: it.title,
    inputType: it.inputType,
    isRequired: it.isRequired !== false,
    photoRule: it.photoRule === "ALWAYS" || it.photoRule === "NONE" ? it.photoRule : "ON_FAIL",
    videoRule: it.videoRule === "ALWAYS" || it.videoRule === "ON_FAIL" ? it.videoRule : "NONE",
    animationType: it.animationType ?? null,
    helpText: it.helpText ?? null,
    referenceImage: it.referenceImage ?? null,
    referenceCaption: it.referenceCaption ?? null,
    ...(it.defects ? { defects: it.defects } : {}),
  };
}

const INITIAL_MEMORY_TEMPLATES: MemoryTemplateRecord[] = [
  {
    templateId: 101,
    templateCode: "TPL-QC-01",
    templateName: "Template 1 — ปั๊มลมลูกสูบมาตรฐาน (Piston)",
    role: "QC",
    scope: "Piston (ลูกสูบ)",
    versionId: 1001,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: DEMO_INSPECTION_ITEMS.slice(0, 6).map((item, idx) => ({
      ...item,
      id: 1000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {
      1001: [{ defectId: 5, part: "ถัง" }, { defectId: 11, part: null }],
      1002: [{ defectId: 10, part: "ฐาน" }, { defectId: 3, part: null }],
      1005: [{ defectId: 8, part: "ข้อต่อ/วาล์ว" }],
      1006: [{ defectId: 122, part: null }],
    },
  },
  {
    templateId: 201,
    templateCode: "TPL-QC-02",
    templateName: "Template 2 — ปั๊มลมลูกสูบอุตสาหกรรม (Full Check)",
    role: "QC",
    scope: "Piston 2-Stage",
    versionId: 2001,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: DEMO_INSPECTION_ITEMS.map((item, idx) => ({
      ...item,
      id: 3000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {
      3001: [{ defectId: 5, part: "ถัง" }],
      3004: [{ defectId: 120, part: "หัวปั๊ม" }, { defectId: 121, part: null }],
    },
  },
  {
    templateId: 301,
    templateCode: "TPL-QC-03",
    templateName: "Template 3 — ปั๊มลม Oil-Free ไร้น้ำมัน",
    role: "QC",
    scope: "Oil-Free (ไร้น้ำมัน)",
    versionId: 3001,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: [
      DEMO_INSPECTION_ITEMS[0],
      DEMO_INSPECTION_ITEMS[1],
      DEMO_INSPECTION_ITEMS[4],
      DEMO_INSPECTION_ITEMS[5],
    ].map((item, idx) => ({
      ...item,
      id: 5000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {
      5001: [{ defectId: 5, part: "ถัง" }],
      5003: [{ defectId: 8, part: "ข้อต่อ/วาล์ว" }],
    },
  },
  {
    templateId: 102,
    templateCode: "TPL-QA-01",
    templateName: "Template 1 (QA) — สุ่มตรวจปั๊มลมลูกสูบ",
    role: "QA",
    scope: "Piston (ลูกสูบ)",
    versionId: 1002,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: DEMO_INSPECTION_ITEMS.slice(0, 5).map((item, idx) => ({
      ...item,
      id: 2000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {
      2001: [{ defectId: 5, part: "ถัง" }, { defectId: 11, part: null }],
    },
  },
  {
    templateId: 202,
    templateCode: "TPL-QA-02",
    templateName: "Template 2 (QA) — สุ่มตรวจปั๊มลมอุตสาหกรรม",
    role: "QA",
    scope: "Piston 2-Stage",
    versionId: 2002,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: DEMO_INSPECTION_ITEMS.slice(0, 5).map((item, idx) => ({
      ...item,
      id: 4000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {},
  },
  {
    templateId: 302,
    templateCode: "TPL-QA-03",
    templateName: "Template 3 (QA) — สุ่มตรวจปั๊มลม Oil-Free",
    role: "QA",
    scope: "Oil-Free (ไร้น้ำมัน)",
    versionId: 3002,
    versionNo: 1,
    updatedAt: "2026-11-10T06:00:00.000Z",
    items: [
      DEMO_INSPECTION_ITEMS[0],
      DEMO_INSPECTION_ITEMS[4],
      DEMO_INSPECTION_ITEMS[5],
    ].map((item, idx) => ({
      ...item,
      id: 6000 + idx + 1,
      seq: idx + 1,
    })),
    itemDefectRefs: {},
  },
];

const INITIAL_MEMORY_MODELS: MemoryModelLink[] = [
  {
    modelId: 1,
    modelCode: "PP-21",
    modelDescription: "ปั๊มลมลูกสูบสายพาน PUMA 1 HP ถัง 64 ลิตร",
    brandName: "PUMA",
    pumpTypeName: "Piston (ลูกสูบ)",
    templates: { QC: 101, QA: 102 },
  },
  {
    modelId: 2,
    modelCode: "PP-22",
    modelDescription: "ปั๊มลมลูกสูบสายพาน PUMA 2 HP ถัง 95 ลิตร",
    brandName: "PUMA",
    pumpTypeName: "Piston (ลูกสูบ)",
    templates: { QC: 201, QA: 202 },
  },
  {
    modelId: 3,
    modelCode: "OS-25",
    modelDescription: "ปั๊มลม Oil-Free เสียงเงียบ 25 ลิตร",
    brandName: "PUMA",
    pumpTypeName: "Oil-Free (ไร้น้ำมัน)",
    templates: { QC: 301, QA: 302 },
  },
];

export class DuplicateTemplateCode extends Error {}
export class ChecklistStepMediaMigrationRequired extends Error {
  constructor(readonly migration: "037" | "038" | "039" | "040" | "041") {
    super(`Checklist configuration requires migration ${migration}`);
  }
}

function initialChecklists() {
  return {
    templates: structuredClone(INITIAL_MEMORY_TEMPLATES),
    models: structuredClone(INITIAL_MEMORY_MODELS),
    defects: structuredClone(INITIAL_MEMORY_DEFECT_CATALOG),
    disabled: new Map<number, MemoryTemplateRecord>(),
    nextTemplateId: 500, nextItemId: 9000, nextVersionId: 8000,
  };
}
const runtime = globalThis as typeof globalThis & { __qcheckChecklists?: ReturnType<typeof initialChecklists> };
export const checklistMemory = runtime.__qcheckChecklists ??= initialChecklists();

export function resetMemoryModelChecklists(): void {
  Object.assign(checklistMemory, initialChecklists());
}

async function demoCatalog() {
  if (process.env.QCHECK_AUTH !== "mock") return null;
  const catalog = await import("./memory");
  catalog.tables();
  return catalog;
}

function linkedModelsForTemplate(
  templateId: number,
  templateRole: TemplateRole,
  models: readonly {
    modelId: number;
    modelCode: string;
    modelDescription: string | null;
    brandName: string;
    qcTemplateId: number | null;
    qaTemplateId: number | null;
  }[],
): ChecklistTemplateLinkedModel[] {
  const linked: ChecklistTemplateLinkedModel[] = [];
  for (const m of models) {
    const roles: InspectionRole[] = [];
    if ((templateRole === "QC" || templateRole === "BOTH") && m.qcTemplateId === templateId) {
      roles.push("QC");
    }
    if ((templateRole === "QA" || templateRole === "BOTH") && m.qaTemplateId === templateId) {
      roles.push("QA");
    }
    if (roles.length > 0) {
      linked.push({
        modelId: m.modelId,
        modelCode: m.modelCode,
        modelDescription: m.modelDescription,
        brandName: m.brandName,
        roles,
      });
    }
  }
  return linked;
}

function loadMemoryModelChecklistPayload(query: {
  templateId?: number;
  modelId?: number;
  role?: TemplateRole;
}): ModelChecklistPayload {
  const matchedById = query.templateId
    ? checklistMemory.templates.find((t) => t.templateId === query.templateId)
    : undefined;
  const role: TemplateRole = matchedById
    ? matchedById.role
    : normalizeTemplateRole(query.role, "QC");

  const matchingTemplates =
    role === "BOTH"
      ? checklistMemory.templates.filter((t) => t.role === "BOTH" || t.templateId === query.templateId)
      : checklistMemory.templates.filter(
          (t) => templateSupportsRole(t.role, role) || t.templateId === query.templateId,
        );
  const roleTemplates = matchingTemplates.length > 0 ? matchingTemplates : checklistMemory.templates;

  const flatModels = checklistMemory.models.map((m) => ({
    modelId: m.modelId,
    modelCode: m.modelCode,
    modelDescription: m.modelDescription,
    brandName: m.brandName,
    qcTemplateId: m.templates.QC,
    qaTemplateId: m.templates.QA,
  }));

  const templateSummaries: ChecklistTemplateSummary[] = roleTemplates.map((t) => ({
    templateId: t.templateId,
    templateCode: t.templateCode,
    templateName: t.templateName,
    role: t.role,
    scope: t.scope,
    versionId: t.versionId,
    versionNo: t.versionNo,
    itemCount: t.items.length,
    updatedAt: t.updatedAt,
    linkedModels: linkedModelsForTemplate(t.templateId, t.role, flatModels),
  }));

  const inspectionRole: InspectionRole = role === "QA" ? "QA" : "QC";
  const modelSummaries: ModelChecklistSummary[] = checklistMemory.models.map((m) => {
    const tplId = m.templates[inspectionRole];
    const tpl = checklistMemory.templates.find((t) => t.templateId === tplId);
    return {
      modelId: m.modelId,
      modelCode: m.modelCode,
      modelDescription: m.modelDescription,
      brandName: m.brandName,
      pumpTypeName: m.pumpTypeName,
      role,
      templateId: tplId ?? null,
      qcTemplateId: m.templates.QC,
      qaTemplateId: m.templates.QA,
      templateCode: tpl?.templateCode ?? "",
      templateName: tpl?.templateName ?? "",
      versionId: tpl?.versionId ?? 1,
      versionNo: tpl?.versionNo ?? 1,
      itemCount: tpl?.items.length ?? 0,
      updatedAt: tpl?.updatedAt ?? null,
    };
  });

  const selectedModel =
    checklistMemory.models.find((m) => m.modelId === query.modelId) ?? checklistMemory.models[0];

  let selectedTemplate = roleTemplates.find((t) => t.templateId === query.templateId);
  if (!selectedTemplate && query.modelId) {
    const linkedTplId = selectedModel?.templates[inspectionRole];
    selectedTemplate = roleTemplates.find((t) => t.templateId === linkedTplId);
  }
  if (!selectedTemplate) {
    selectedTemplate = roleTemplates[0];
  }

  return {
    templates: templateSummaries,
    selectedTemplateId: selectedTemplate?.templateId ?? 0,
    models: modelSummaries,
    selectedModelId: selectedModel?.modelId ?? 0,
    role: selectedTemplate?.role ?? role,
    activeVersionNo: selectedTemplate?.versionNo ?? 0,
    items: selectedTemplate?.items ?? [],
    overviewRules: selectedTemplate?.overviewRules,
    itemDefects: hydrateItemDefects(
      selectedTemplate?.items ?? [],
      selectedTemplate?.itemDefectRefs ?? {},
      checklistMemory.defects,
    ),
    defectCatalog: structuredClone(checklistMemory.defects),
    masterPool: MASTER_CHECKLIST_POOL,
  };
}

function saveMemoryModelChecklist(
  input: SaveChecklistData,
  userMeta?: { employeeCode?: string; fullName?: string },
): {
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  versionId: number;
  versionNo: number;
  itemCount: number;
  modelCode: string;
} | null {
  const newItems: InspectionItem[] = [];
  const newItemDefectRefs: Record<number, ChecklistItemDefectInput[]> = {};

  for (let idx = 0; idx < input.items.length; idx++) {
    const item = input.items[idx];
    const id = ++checklistMemory.nextItemId;
    newItems.push({
      id,
      seq: idx + 1,
      topicCode: item.topicCode,
      title: item.title,
      inputType: item.inputType,
      isRequired: item.isRequired,
      photoRule: item.photoRule,
      videoRule: item.videoRule,
      animationType: item.animationType,
      helpText: item.helpText,
      referenceImage: item.referenceImage ?? null,
      referenceCaption: item.referenceCaption ?? null,
    });
    if (item.defects !== undefined) {
      newItemDefectRefs[id] = item.defects;
    }
  }

  const actorCode = userMeta?.employeeCode ?? "04712";
  const actorName = userMeta?.fullName ?? "สมศักดิ์ สดใส (QC Head)";

  if (input.templateCode && checklistMemory.templates.some((t) =>
    (input.isNewTemplate || t.templateId !== input.templateId) &&
    t.templateCode.toLowerCase() === input.templateCode?.toLowerCase()
  )) throw new DuplicateTemplateCode();

  if (input.isNewTemplate) {
    const newTplId = ++checklistMemory.nextTemplateId;
    const newVersionId = ++checklistMemory.nextVersionId;
    const now = new Date().toISOString();
    const code = input.templateCode || `TPL-${input.role}-${newTplId}`;
    const name = input.templateName || code;

    const newTpl: MemoryTemplateRecord = {
      overviewRules: input.overviewRules,
      templateId: newTplId,
      templateCode: code,
      templateName: name,
      role: input.role,
      scope: input.scope ?? null,
      versionId: newVersionId,
      versionNo: 1,
      updatedAt: now,
      items: newItems,
      itemDefectRefs: newItemDefectRefs,
      history: [
        {
          versionId: newVersionId,
          overviewRules: input.overviewRules,
          versionNo: 1,
          status: "PUBLISHED",
          source: "BUILDER",
          publishedAt: now,
          publishedByCode: actorCode,
          publishedByName: actorName,
          itemCount: newItems.length,
          items: newItems.map((it) =>
            toChecklistVersionHistoryItem({
              ...it,
              defects: toHistoryDefects(newItemDefectRefs[it.id], checklistMemory.defects),
            }),
          ),
        },
      ],
      auditLogs: [
        {
          id: Date.now(),
          at: now,
          action: "master.create",
          actorCode,
          actorName,
          description: `สร้างเทมเพลตใหม่ ${code} และเผยแพร่เวอร์ชันแรก v1 (${newItems.length} ขั้นตอน)`,
          versionNo: 1,
          itemCount: newItems.length,
          ip: "127.0.0.1",
        },
      ],
    };
    checklistMemory.templates.push(newTpl);

    return {
      templateId: newTplId,
      templateCode: code,
      templateName: name,
      role: input.role,
      versionId: newVersionId,
      versionNo: 1,
      itemCount: newItems.length,
      modelCode: code,
    };
  }

  let targetTpl = checklistMemory.templates.find((t) => t.templateId === input.templateId);
  let targetModelCode = targetTpl?.templateCode ?? "";

  if (!targetTpl && input.modelId) {
    const model = checklistMemory.models.find((m) => m.modelId === input.modelId);
    if (!model) return null;
    targetModelCode = model.modelCode;
    const side: InspectionRole = input.role === "QA" ? "QA" : "QC";
    const tplId = model.templates[side];
    targetTpl = checklistMemory.templates.find((t) => t.templateId === tplId);
  }

  if (!targetTpl) return null;
  if (!targetModelCode) targetModelCode = targetTpl.templateCode;

  // Preserve previous defects for items where caller omitted `defects`
  for (let idx = 0; idx < input.items.length; idx++) {
    const rawIt = input.items[idx];
    const createdIt = newItems[idx];
    if (rawIt.defects === undefined) {
      const prevMatch =
        targetTpl.items.find((p) => p.title === createdIt.title) ??
        targetTpl.items.find((p) => p.seq === createdIt.seq);
      if (prevMatch && targetTpl.itemDefectRefs[prevMatch.id]) {
        newItemDefectRefs[createdIt.id] = structuredClone(targetTpl.itemDefectRefs[prevMatch.id]);
      }
    }
  }

  if (!targetTpl.history || targetTpl.history.length === 0) {
    targetTpl.history = [
      {
        versionId: targetTpl.versionId,
        versionNo: targetTpl.versionNo,
        status: "PUBLISHED",
        source: "BUILDER",
        publishedAt: targetTpl.updatedAt,
        publishedByCode: "04712",
        publishedByName: "สมศักดิ์ สดใส (QC Head)",
        itemCount: targetTpl.items.length,
        items: targetTpl.items.map((it) =>
          toChecklistVersionHistoryItem({
            ...it,
            defects: toHistoryDefects(targetTpl!.itemDefectRefs[it.id], checklistMemory.defects),
          }),
        ),
      },
    ];
  }

  const newVersionNo = targetTpl.versionNo + 1;
  const newVersionId = ++checklistMemory.nextVersionId;
  const now = new Date().toISOString();

  if (input.templateName) targetTpl.templateName = input.templateName;
  if (input.templateCode) targetTpl.templateCode = input.templateCode;
  if (input.scope !== undefined) targetTpl.scope = input.scope;
  targetTpl.role = input.role;
  targetTpl.overviewRules = input.overviewRules;
  targetTpl.versionId = newVersionId;
  targetTpl.versionNo = newVersionNo;
  targetTpl.updatedAt = now;
  targetTpl.items = newItems;
  targetTpl.itemDefectRefs = newItemDefectRefs;

  targetTpl.history.unshift({
    overviewRules: input.overviewRules,
    versionId: newVersionId,
    versionNo: newVersionNo,
    status: "PUBLISHED",
    source: "BUILDER",
    publishedAt: now,
    publishedByCode: actorCode,
    publishedByName: actorName,
    itemCount: newItems.length,
    items: newItems.map((it) =>
      toChecklistVersionHistoryItem({
        ...it,
        defects: toHistoryDefects(newItemDefectRefs[it.id], checklistMemory.defects),
      }),
    ),
  });

  if (!targetTpl.auditLogs) targetTpl.auditLogs = [];
  targetTpl.auditLogs.unshift({
    id: Date.now(),
    at: now,
    action: "master.update",
    actorCode,
    actorName,
    description: `บันทึกและเผยแพร่เวอร์ชันใหม่ v${newVersionNo} (${newItems.length} ขั้นตอน)`,
    versionNo: newVersionNo,
    itemCount: newItems.length,
    ip: "127.0.0.1",
  });

  return {
    templateId: targetTpl.templateId,
    templateCode: targetTpl.templateCode,
    templateName: targetTpl.templateName,
    role: targetTpl.role,
    versionId: newVersionId,
    versionNo: newVersionNo,
    itemCount: newItems.length,
    modelCode: targetModelCode,
  };
}

function switchMemoryChecklistTemplateVersion(
  input: { templateId: number; versionId: number },
  userMeta?: { employeeCode?: string; fullName?: string },
): {
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  versionId: number;
  versionNo: number;
  itemCount: number;
} | null {
  const targetTpl = checklistMemory.templates.find((t) => t.templateId === input.templateId);
  if (!targetTpl) return null;

  if (!targetTpl.history || targetTpl.history.length === 0) {
    targetTpl.history = [
      {
        versionId: targetTpl.versionId,
        versionNo: targetTpl.versionNo,
        status: "PUBLISHED",
        source: "BUILDER",
        publishedAt: targetTpl.updatedAt,
        publishedByCode: "04712",
        publishedByName: "สมศักดิ์ สดใส (QC Head)",
        itemCount: targetTpl.items.length,
        items: targetTpl.items.map((it) =>
          toChecklistVersionHistoryItem({
            ...it,
            defects: toHistoryDefects(targetTpl.itemDefectRefs[it.id], checklistMemory.defects),
          }),
        ),
      },
    ];
  }

  const ver = targetTpl.history.find((v) => v.versionId === input.versionId);
  if (!ver) return null;

  targetTpl.overviewRules = ver.overviewRules;
  targetTpl.versionId = ver.versionId;
  targetTpl.versionNo = ver.versionNo;
  const restoredRefs: Record<number, ChecklistItemDefectInput[]> = {};
  targetTpl.items = ver.items.map((it, idx) => {
    const id = ++checklistMemory.nextItemId;
    if (it.defects) {
      restoredRefs[id] = it.defects.map((d) => ({ defectId: d.defectId, part: d.part, photoRule: d.photoRule, videoRule: d.videoRule }));
    }
    return {
      id,
      seq: it.seq || idx + 1,
      topicCode: it.topicCode,
      title: it.title,
      inputType: it.inputType,
      isRequired: it.isRequired,
      photoRule: it.photoRule,
      videoRule: it.videoRule,
      animationType: it.animationType ?? "GENERAL_CHECK",
      helpText: it.helpText,
      referenceImage: it.referenceImage ?? null,
      referenceCaption: it.referenceCaption ?? null,
    };
  });
  targetTpl.itemDefectRefs = restoredRefs;
  targetTpl.updatedAt = new Date().toISOString();

  const actorCode = userMeta?.employeeCode ?? "04712";
  const actorName = userMeta?.fullName ?? "สมศักดิ์ สดใส (QC Head)";

  if (!targetTpl.auditLogs) targetTpl.auditLogs = [];
  targetTpl.auditLogs.unshift({
    id: Date.now(),
    at: targetTpl.updatedAt,
    action: "master.update",
    actorCode,
    actorName,
    description: `สลับกลับมาใช้เวอร์ชัน v${ver.versionNo} (${ver.items.length} ขั้นตอน) เป็นเวอร์ชันปัจจุบัน`,
    versionNo: ver.versionNo,
    itemCount: targetTpl.items.length,
    ip: "127.0.0.1",
  });

  return {
    templateId: targetTpl.templateId,
    templateCode: targetTpl.templateCode,
    templateName: targetTpl.templateName,
    role: targetTpl.role,
    versionId: ver.versionId,
    versionNo: ver.versionNo,
    itemCount: targetTpl.items.length,
  };
}

/**
 * Update Master Defect fields (severity_puma, severity_other, is_concession, requires_value, value_hint, name_th)
 * directly from Template Builder and sync active item_defects / item_defect_dispositions (two-way sync).
 */
export async function updateMasterDefectFromChecklist(
  userId: string,
  input: UpdateMasterDefectData,
): Promise<{
  before: MasterDefectCatalogItem;
  after: MasterDefectCatalogItem;
} | null> {
  if (!dbConfigured()) {
    const catalog = await demoCatalog();
    const idx = checklistMemory.defects.findIndex((d) => d.defectId === input.defectId);
    if (idx < 0) return null;
    const before = structuredClone(checklistMemory.defects[idx]);
    const after: MasterDefectCatalogItem = {
      ...before,
      nameTh: input.nameTh ?? before.nameTh,
      severityPuma: input.severityPuma,
      severityOther: input.severityOther,
      isConcession: input.isConcession,
      requiresValue: input.requiresValue,
      valueHint: input.valueHint,
    };
    checklistMemory.defects[idx] = after;
    catalog?.fromBuilder(userId);
    return { before, after };
  }

  const pool = await getPool();
  const numericUserId = /^\d+$/.test(userId) ? Number(userId) : null;

  const colCheck = await pool.request().query(`
    SELECT COL_LENGTH(N'dbo.defects', N'severity_puma') AS has_excel_cols
  `);
  const hasExcelCols = colCheck.recordset[0]?.has_excel_cols != null;

  const currentRes = await pool
    .request()
    .input("defectId", sql.Int, input.defectId)
    .query(
      hasExcelCols
        ? `
          SELECT id, code, name_th, category, severity, severity_puma, severity_other,
                 is_concession, requires_value, value_hint, requires_video
            FROM dbo.defects
           WHERE id = @defectId
        `
        : `
          SELECT id, code, name_th, category, severity, requires_video
            FROM dbo.defects
           WHERE id = @defectId
        `,
    );
  if (currentRes.recordset.length === 0) return null;
  const row = currentRes.recordset[0];

  const before: MasterDefectCatalogItem = {
    defectId: Number(row.id),
    code: String(row.code),
    nameTh: String(row.name_th),
    category: row.category ? String(row.category) : null,
    severityPuma: (hasExcelCols ? row.severity_puma : row.severity) as BrandSeverity,
    severityOther: (hasExcelCols ? row.severity_other : row.severity) as BrandSeverity,
    isConcession: hasExcelCols ? Boolean(row.is_concession) : false,
    requiresValue: hasExcelCols ? Boolean(row.requires_value) : false,
    valueHint: hasExcelCols && row.value_hint ? String(row.value_hint) : null,
    requiresVideo: Boolean(row.requires_video),
  };

  const nextNameTh = input.nameTh ?? before.nameTh;
  const overallSeverity = deriveDefectSeverity(input.severityPuma, input.severityOther);
  const pumaActive = input.severityPuma !== "NA";
  const otherActive = input.severityOther !== "NA";
  const pumaDisposition = defaultDispositionForDefect(input.severityPuma, input.isConcession);
  const otherDisposition = defaultDispositionForDefect(input.severityOther, input.isConcession);

  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    if (hasExcelCols) {
      await new sql.Request(tx)
        .input("defectId", sql.Int, input.defectId)
        .input("nameTh", sql.NVarChar(200), nextNameTh)
        .input("severity", sql.VarChar(8), overallSeverity)
        .input("sevPuma", sql.VarChar(8), input.severityPuma)
        .input("sevOther", sql.VarChar(8), input.severityOther)
        .input("isConcession", sql.Bit, input.isConcession ? 1 : 0)
        .input("requiresValue", sql.Bit, input.requiresValue ? 1 : 0)
        .input("valueHint", sql.NVarChar(200), input.valueHint)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          UPDATE dbo.defects
             SET name_th = @nameTh,
                 severity = @severity,
                 severity_puma = @sevPuma,
                 severity_other = @sevOther,
                 is_concession = @isConcession,
                 requires_value = @requiresValue,
                 value_hint = @valueHint,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @userId
           WHERE id = @defectId
        `);
    } else {
      await new sql.Request(tx)
        .input("defectId", sql.Int, input.defectId)
        .input("nameTh", sql.NVarChar(200), nextNameTh)
        .input("severity", sql.VarChar(8), overallSeverity)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          UPDATE dbo.defects
             SET name_th = @nameTh,
                 severity = @severity,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @userId
           WHERE id = @defectId
        `);
    }

    // Keep linked item_defects and brand dispositions in sync with Master Defect
    await new sql.Request(tx)
      .input("defectId", sql.Int, input.defectId)
      .input("severity", sql.VarChar(8), overallSeverity)
      .input("userId", sql.BigInt, numericUserId)
      .query(`
        UPDATE dbo.item_defects
           SET severity = @severity,
               updated_at = SYSUTCDATETIME(),
               updated_by = @userId
         WHERE defect_id = @defectId AND is_active = 1
      `);

    const syncBrand = async (brandGroup: "PUMA" | "OTHER", active: boolean, disp: string) => {
      await new sql.Request(tx)
        .input("defectId", sql.Int, input.defectId)
        .input("brandGroup", sql.VarChar(8), brandGroup)
        .input("disp", sql.VarChar(10), disp)
        .input("active", sql.Bit, active ? 1 : 0)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          UPDATE idd
             SET idd.disposition = @disp,
                 idd.is_active = @active,
                 idd.updated_at = SYSUTCDATETIME(),
                 idd.updated_by = @userId
            FROM dbo.item_defect_dispositions idd
            JOIN dbo.item_defects idf ON idf.id = idd.item_defect_id
           WHERE idf.defect_id = @defectId
             AND idd.brand_group = @brandGroup;

          INSERT INTO dbo.item_defect_dispositions (item_defect_id, brand_group, disposition, is_active, created_by, updated_by)
          SELECT idf.id, @brandGroup, @disp, @active, @userId, @userId
            FROM dbo.item_defects idf
           WHERE idf.defect_id = @defectId
             AND idf.is_active = 1
             AND NOT EXISTS (
               SELECT 1
                 FROM dbo.item_defect_dispositions x
                WHERE x.item_defect_id = idf.id
                  AND x.brand_group = @brandGroup
             );
        `);
    };

    await syncBrand("PUMA", pumaActive, pumaDisposition);
    await syncBrand("OTHER", otherActive, otherDisposition);

    await tx.commit();

    const after: MasterDefectCatalogItem = {
      ...before,
      nameTh: nextNameTh,
      severityPuma: input.severityPuma,
      severityOther: input.severityOther,
      isConcession: input.isConcession,
      requiresValue: input.requiresValue,
      valueHint: input.valueHint,
    };

    return { before, after };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

/**
 * Assign a Checklist Template to a Master Model for QC, QA, or BOTH sides (or unassign if templateId is null).
 */
export async function assignModelChecklistTemplate(
  userId: string,
  input: {
    modelId: number;
    role: TemplateRole;
    templateId: number | null;
  },
): Promise<{ modelId: number; modelCode: string; templateId: number | null; templateName: string | null } | null> {
  if (!dbConfigured()) {
    const catalog = await demoCatalog();
    const model = checklistMemory.models.find((m) => m.modelId === input.modelId);
    if (!model) return null;
    if (input.templateId !== null) {
      const tpl = checklistMemory.templates.find((t) => t.templateId === input.templateId);
      if (!tpl) return null;
      if (input.role === "BOTH" && tpl.role !== "BOTH") return null;
      if (input.role === "QC" && !templateSupportsRole(tpl.role, "QC")) return null;
      if (input.role === "QA" && !templateSupportsRole(tpl.role, "QA")) return null;
      if (input.role === "BOTH" || input.role === "QC") model.templates.QC = tpl.templateId;
      if (input.role === "BOTH" || input.role === "QA") model.templates.QA = tpl.templateId;
      catalog?.fromBuilder(userId);
      return {
        modelId: model.modelId,
        modelCode: model.modelCode,
        templateId: tpl.templateId,
        templateName: tpl.templateName,
      };
    }
    if (input.role === "BOTH" || input.role === "QC") model.templates.QC = null;
    if (input.role === "BOTH" || input.role === "QA") model.templates.QA = null;
    catalog?.fromBuilder(userId);
    return {
      modelId: model.modelId,
      modelCode: model.modelCode,
      templateId: null,
      templateName: null,
    };
  }

  const pool = await getPool();
  const numericUserId = /^\d+$/.test(userId) ? Number(userId) : null;

  const modelRes = await pool
    .request()
    .input("modelId", sql.Int, input.modelId)
    .query(`SELECT id, code FROM dbo.models WHERE id = @modelId`);
  if (modelRes.recordset.length === 0) return null;
  const modelCode = String(modelRes.recordset[0].code);

  let templateName: string | null = null;
  let currentVersionId: number | null = null;
  if (input.templateId !== null) {
    const tplRes = await pool
      .request()
      .input("templateId", sql.Int, input.templateId)
      .query(`SELECT id, name, role, current_version_id FROM dbo.checklist_templates WHERE id = @templateId`);
    if (tplRes.recordset.length === 0) return null;
    const tplRole = normalizeTemplateRole(tplRes.recordset[0].role);
    if (input.role === "BOTH" && tplRole !== "BOTH") return null;
    if (input.role === "QC" && !templateSupportsRole(tplRole, "QC")) return null;
    if (input.role === "QA" && !templateSupportsRole(tplRole, "QA")) return null;
    templateName = String(tplRes.recordset[0].name);
    currentVersionId = tplRes.recordset[0].current_version_id
      ? Number(tplRes.recordset[0].current_version_id)
      : null;
  }

  const sides: InspectionRole[] =
    input.role === "BOTH" ? ["QC", "QA"] : [input.role === "QA" ? "QA" : "QC"];
  const draftGuard = currentVersionId ? await templateUpdateDraftGuard(pool) : "";

  for (const side of sides) {
    const modelTemplateCol = side === "QA" ? "qa_template_id" : "qc_template_id";
    await pool
      .request()
      .input("modelId", sql.Int, input.modelId)
      .input("templateId", sql.Int, input.templateId)
      .input("userId", sql.BigInt, numericUserId)
      .query(`
        UPDATE dbo.models
           SET ${modelTemplateCol} = @templateId,
               updated_at = SYSUTCDATETIME(),
               updated_by = @userId
         WHERE id = @modelId
      `);

    const planVersionCol = side === "QA" ? "qa_template_version_id" : "qc_template_version_id";
    await pool
      .request()
      .input("modelId", sql.Int, input.modelId)
      .input("versionId", sql.Int, currentVersionId)
      .query(`
        UPDATE dbo.plans
           SET ${planVersionCol} = @versionId,
               updated_at = SYSUTCDATETIME()
         WHERE model_id = @modelId
           AND status IN ${ACTIVE_PLAN_STATUSES_SQL}
           AND ISNULL(${planVersionCol}, -1) <> ISNULL(@versionId, -1)
      `);

    if (currentVersionId) {
      await pool
        .request()
        .input("modelId", sql.Int, input.modelId)
        .input("role", sql.VarChar(8), side)
        .input("versionId", sql.Int, currentVersionId)
        .query(`
          UPDATE ui
             SET ui.template_version_id = @versionId,
                 ui.updated_at = SYSUTCDATETIME()
            FROM dbo.unit_inspections ui
            JOIN dbo.plans p ON p.id = ui.plan_id
           WHERE p.model_id = @modelId
             AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
             AND ui.role = @role
             AND ui.status = 'IN_PROGRESS'
             AND NOT EXISTS (SELECT 1 FROM dbo.item_results ir WHERE ir.unit_inspection_id = ui.id)
             ${draftGuard}
             AND ui.template_version_id <> @versionId
        `);
    }
  }

  return {
    modelId: input.modelId,
    modelCode,
    templateId: input.templateId,
    templateName,
  };
}

/**
 * Switch the currently active version of a Checklist Template (Option 2: Switch Active Version).
 * Updates current_version_id on checklist_templates and updates open plans using this template.
 */
export async function switchChecklistTemplateVersion(
  userId: string,
  input: {
    templateId: number;
    versionId: number;
  },
  userMeta?: { employeeCode?: string; fullName?: string },
): Promise<{
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  versionId: number;
  versionNo: number;
  itemCount: number;
} | null> {
  if (!dbConfigured()) {
    await demoCatalog();
    return switchMemoryChecklistTemplateVersion(input, userMeta);
  }

  const pool = await getPool();
  const numericUserId = /^\d+$/.test(userId) ? Number(userId) : null;

  // 1. Verify template exists
  const tplRes = await pool
    .request()
    .input("templateId", sql.Int, input.templateId)
    .query(`SELECT id, code, name, role FROM dbo.checklist_templates WHERE id = @templateId`);
  if (tplRes.recordset.length === 0) return null;
  const tpl = tplRes.recordset[0];
  const role: TemplateRole = normalizeTemplateRole(tpl.role);

  // 2. Verify version exists and belongs to this template
  const verRes = await pool
    .request()
    .input("templateId", sql.Int, input.templateId)
    .input("versionId", sql.Int, input.versionId)
    .query(`
      SELECT v.id, v.version_no, ISNULL(COUNT(ci.id), 0) AS item_count
        FROM dbo.template_versions v
        LEFT JOIN dbo.checklist_items ci ON ci.version_id = v.id AND ci.is_active = 1
       WHERE v.id = @versionId AND v.template_id = @templateId
       GROUP BY v.id, v.version_no
    `);
  if (verRes.recordset.length === 0) return null;
  const ver = verRes.recordset[0];
  const versionNo = Number(ver.version_no);
  const itemCount = Number(ver.item_count);

  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    // 3. Update current_version_id on template
    await new sql.Request(tx)
      .input("templateId", sql.Int, input.templateId)
      .input("versionId", sql.Int, input.versionId)
      .input("userId", sql.BigInt, numericUserId)
      .query(`
        UPDATE dbo.checklist_templates
           SET current_version_id = @versionId,
               updated_at = SYSUTCDATETIME(),
               updated_by = @userId
         WHERE id = @templateId
      `);

    // 4. Update active plans and unstarted IN_PROGRESS inspections (for QC, QA, or both when role = BOTH)
    const draftGuard = await templateUpdateDraftGuard(tx);
    const sides: InspectionRole[] = role === "BOTH" ? ["QC", "QA"] : [role];
    for (const side of sides) {
      const modelTemplateCol = side === "QA" ? "qa_template_id" : "qc_template_id";
      const planVersionCol = side === "QA" ? "qa_template_version_id" : "qc_template_version_id";
      await new sql.Request(tx)
        .input("templateId", sql.Int, input.templateId)
        .input("versionId", sql.Int, input.versionId)
        .query(`
          UPDATE p
             SET p.${planVersionCol} = @versionId,
                 p.updated_at = SYSUTCDATETIME()
            FROM dbo.plans p
            JOIN dbo.models m ON m.id = p.model_id
           WHERE m.${modelTemplateCol} = @templateId
             AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
        `);
      await new sql.Request(tx)
        .input("templateId", sql.Int, input.templateId)
        .input("role", sql.VarChar(8), side)
        .input("versionId", sql.Int, input.versionId)
        .query(`
          UPDATE ui
             SET ui.template_version_id = @versionId,
                 ui.updated_at = SYSUTCDATETIME()
            FROM dbo.unit_inspections ui
            JOIN dbo.plans p ON p.id = ui.plan_id
            JOIN dbo.models m ON m.id = p.model_id
           WHERE m.${modelTemplateCol} = @templateId
             AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
             AND ui.role = @role
             AND ui.status = 'IN_PROGRESS'
             AND NOT EXISTS (SELECT 1 FROM dbo.item_results ir WHERE ir.unit_inspection_id = ui.id)
             ${draftGuard}
             AND ui.template_version_id <> @versionId
        `);
    }

    await tx.commit();

    return {
      templateId: Number(tpl.id),
      templateCode: String(tpl.code),
      templateName: String(tpl.name),
      role,
      versionId: input.versionId,
      versionNo,
      itemCount,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

async function loadSqlDefectCatalog(
  pool: Awaited<ReturnType<typeof getPool>>,
): Promise<MasterDefectCatalogItem[]> {
  const colCheck = await pool.request().query(`
    SELECT COL_LENGTH(N'dbo.defects', N'severity_puma') AS has_excel_cols
  `);
  const hasExcelCols = colCheck.recordset[0]?.has_excel_cols != null;

  const res = await pool.request().query(
    hasExcelCols
      ? `
        SELECT id, code, name_th, category, severity, severity_puma, severity_other,
               is_concession, requires_value, value_hint, requires_video
          FROM dbo.defects
         WHERE is_active = 1
         ORDER BY code ASC
      `
      : `
        SELECT id, code, name_th, category, severity, requires_video
          FROM dbo.defects
         WHERE is_active = 1
         ORDER BY code ASC
      `,
  );

  return res.recordset.map((r) => ({
    defectId: Number(r.id),
    code: String(r.code),
    nameTh: String(r.name_th),
    category: r.category ? String(r.category) : null,
    severityPuma: (hasExcelCols ? r.severity_puma : r.severity) as BrandSeverity,
    severityOther: (hasExcelCols ? r.severity_other : r.severity) as BrandSeverity,
    isConcession: hasExcelCols ? Boolean(r.is_concession) : false,
    requiresValue: hasExcelCols ? Boolean(r.requires_value) : false,
    valueHint: hasExcelCols && r.value_hint ? String(r.value_hint) : null,
    requiresVideo: Boolean(r.requires_video),
  }));
}

/**
 * Load all active Checklist Templates (Template 1, 2, 3...), models, active steps,
 * per-step bound defects, and the active Master Defect catalog.
 */
export async function loadModelChecklistPayload(query: {
  templateId?: number;
  modelId?: number;
  role?: TemplateRole;
}): Promise<ModelChecklistPayload> {
  if (!dbConfigured()) {
    await demoCatalog();
    return loadMemoryModelChecklistPayload(query);
  }

  let role: TemplateRole = normalizeTemplateRole(query.role, "QC");
  const pool = await getPool();

  if (query.templateId) {
    const targetTplRes = await pool
      .request()
      .input("targetTplId", sql.Int, query.templateId)
      .query(`SELECT role FROM dbo.checklist_templates WHERE id = @targetTplId`);
    if (targetTplRes.recordset.length > 0) {
      role = normalizeTemplateRole(targetTplRes.recordset[0].role);
    }
  }

  // 1. Load active templates matching this role (or shared BOTH templates)
  const templatesRes = await pool
    .request()
    .input("role", sql.VarChar(8), role)
    .input("targetTemplateId", sql.Int, query.templateId ?? 0)
    .query(`
      SELECT t.id AS template_id,
             t.code AS template_code,
             t.name AS template_name,
             t.role,
             t.scope,
             ISNULL(tv.version_id, 0) AS version_id,
             ISNULL(tv.version_no, 0) AS version_no,
             COALESCE(tv.updated_at, t.updated_at) AS updated_at,
             ISNULL(ic.item_count, 0) AS item_count
        FROM dbo.checklist_templates t
        OUTER APPLY (
          SELECT TOP (1)
                 v.id AS version_id,
                 v.version_no,
                 v.updated_at
            FROM dbo.template_versions v
           WHERE v.template_id = t.id
           ORDER BY
             CASE WHEN v.id = t.current_version_id THEN 0 ELSE 1 END,
             v.version_no DESC,
             v.id DESC
        ) tv
        OUTER APPLY (
          SELECT COUNT(1) AS item_count
            FROM dbo.checklist_items ci
           WHERE ci.version_id = tv.version_id AND ci.is_active = 1
        ) ic
       WHERE (t.is_active = 1 OR t.id = @targetTemplateId)
         AND (
           t.id = @targetTemplateId
           OR (@role = 'BOTH' AND t.role = 'BOTH')
           OR (@role IN ('QC', 'QA') AND t.role IN (@role, 'BOTH'))
         )
       ORDER BY
         CASE WHEN t.code LIKE 'MDL-%' THEN 1 ELSE 0 END,
         t.id ASC
    `);

  // 2. Load all active models with BOTH QC & QA template bindings
  const modelsRes = await pool.request().query(`
    SELECT m.id AS model_id,
           m.code AS model_code,
           m.description AS model_desc,
           b.name AS brand_name,
           pt.name AS pump_type_name,
           m.qc_template_id,
           m.qa_template_id
      FROM dbo.models m
      JOIN dbo.brands b ON b.id = m.brand_id
      LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
     WHERE m.is_active = 1
     ORDER BY m.code ASC
  `);

  if (templatesRes.recordset.length === 0 && modelsRes.recordset.length === 0) {
    await demoCatalog();
    return loadMemoryModelChecklistPayload(query);
  }

  const rawModels = modelsRes.recordset.map((r) => ({
    modelId: Number(r.model_id),
    modelCode: String(r.model_code),
    modelDescription: r.model_desc ? String(r.model_desc) : null,
    brandName: String(r.brand_name),
    pumpTypeName: r.pump_type_name ? String(r.pump_type_name) : null,
    qcTemplateId: r.qc_template_id ? Number(r.qc_template_id) : null,
    qaTemplateId: r.qa_template_id ? Number(r.qa_template_id) : null,
  }));

  const templates: ChecklistTemplateSummary[] = templatesRes.recordset.map((r) => {
    const tplId = Number(r.template_id);
    const tplRole = normalizeTemplateRole(r.role);
    return {
      templateId: tplId,
      templateCode: String(r.template_code),
      templateName: String(r.template_name),
      role: tplRole,
      scope: r.scope ? String(r.scope) : null,
      versionId: Number(r.version_id),
      versionNo: Number(r.version_no),
      itemCount: Number(r.item_count),
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : null,
      linkedModels: linkedModelsForTemplate(tplId, tplRole, rawModels),
    };
  });



  const inspectionRole: InspectionRole = role === "QA" ? "QA" : "QC";
  const summaries: ModelChecklistSummary[] = rawModels.map((m) => {
    const assignedId = inspectionRole === "QA" ? m.qaTemplateId : m.qcTemplateId;
    const tpl = templates.find((t) => t.templateId === assignedId);
    return {
      modelId: m.modelId,
      modelCode: m.modelCode,
      modelDescription: m.modelDescription,
      brandName: m.brandName,
      pumpTypeName: m.pumpTypeName,
      role,
      templateId: assignedId,
      qcTemplateId: m.qcTemplateId,
      qaTemplateId: m.qaTemplateId,
      templateCode: tpl?.templateCode ?? "— ยังไม่เลือก Template —",
      templateName: tpl?.templateName ?? "ยังไม่เลือก Template",
      versionId: tpl?.versionId ?? 1,
      versionNo: tpl?.versionNo ?? 1,
      itemCount: tpl?.itemCount ?? 0,
      updatedAt: tpl?.updatedAt ?? null,
    };
  });

  const selectedModel =
    summaries.find((m) => m.modelId === query.modelId) ?? summaries[0] ?? { modelId: 1 };

  let selectedTemplate = templates.find((t) => t.templateId === query.templateId);
  if (!selectedTemplate && query.modelId) {
    const modelSummary = summaries.find((m) => m.modelId === query.modelId);
    if (modelSummary?.templateId) {
      selectedTemplate = templates.find((t) => t.templateId === modelSummary.templateId);
    }
  }
  if (!selectedTemplate) {
    selectedTemplate = templates[0];
  }

  const defectCatalog = await loadSqlDefectCatalog(pool);
  const catalogById = new Map(defectCatalog.map((d) => [d.defectId, d]));

  let items: InspectionItem[] = [];
  const itemDefects: Record<number, ChecklistItemDefectDetail[]> = {};

  if (selectedTemplate?.versionId) {
    const itemsRes = await pool
      .request()
      .input("versionId", sql.Int, selectedTemplate.versionId)
      .query(`
        SELECT *
          FROM dbo.checklist_items
         WHERE version_id = @versionId AND is_active = 1
         ORDER BY seq ASC
      `);

    if (itemsRes.recordset.length > 0) {
      items = itemsRes.recordset.map((r) => {
        const base: InspectionItem = {
          id: Number(r.id),
          seq: Number(r.seq),
          topicCode: r.topic_code ?? null,
          title: String(r.title),
          inputType: r.input_type,
          isRequired: Boolean(r.is_required),
          photoRule: r.photo_rule ?? "ON_FAIL",
          videoRule: r.video_rule ?? "NONE",
          animationType: r.animation_type ?? null,
          helpText: r.help_text ?? null,
          exampleImage: r.example_image ?? null,
          referenceImage: r.reference_image ?? null,
          referenceCaption: r.reference_caption ?? null,
        };
        itemDefects[base.id] = [];
        return {
          ...base,
          animationType: inferItemAnimationType(base),
        };
      });

      const linkedRes = await pool
        .request()
        .input("versionId", sql.Int, selectedTemplate.versionId)
        .query(`
          SELECT idf.*
            FROM dbo.item_defects idf
            JOIN dbo.checklist_items ci ON ci.id = idf.item_id
           WHERE ci.version_id = @versionId
             AND ci.is_active = 1
             AND idf.is_active = 1
           ORDER BY idf.item_id ASC, ISNULL(idf.seq, idf.id) ASC, idf.id ASC
        `);

      for (const row of linkedRes.recordset) {
        const itemId = Number(row.item_id);
        const defectId = Number(row.defect_id);
        const master = catalogById.get(defectId);
        if (!master) continue;
        if (!itemDefects[itemId]) itemDefects[itemId] = [];
        itemDefects[itemId].push({
          ...master,
          itemDefectId: Number(row.id),
          photoRule: row.photo_rule ?? "ON_FAIL",
          videoRule: row.video_rule ?? undefined,
          part: row.part ? String(row.part) : null,
          seq: Number(row.seq ?? row.id),
        });
      }
    }
  }

  const overviewRow = selectedTemplate?.versionId
    ? (await pool.request().input("versionId", sql.Int, selectedTemplate.versionId)
      .query("SELECT * FROM dbo.template_versions WHERE id = @versionId")).recordset[0]
    : undefined;
  return {
    templates,
    selectedTemplateId: selectedTemplate?.templateId ?? 0,
    models: summaries,
    selectedModelId: selectedModel?.modelId ?? 0,
    role: selectedTemplate?.role ?? role,
    activeVersionNo: selectedTemplate?.versionNo ?? 0,
    overviewRules: parseOverviewRules({
      photoRule: overviewRow?.overview_photo_rule, videoRule: overviewRow?.overview_video_rule,
    }),
    items,
    itemDefects,
    defectCatalog,
    masterPool: MASTER_CHECKLIST_POOL,
  };
}

/**
 * Create a new Checklist Template OR save & publish a new version of an existing Checklist Template.
 * Preserves all historical versions so past unit_inspections remain 100% intact.
 */
export async function saveModelChecklist(
  userId: string,
  input: SaveChecklistData,
  userMeta?: { employeeCode?: string; fullName?: string },
): Promise<{
  templateId: number;
  templateCode: string;
  templateName: string;
  role: TemplateRole;
  versionId: number;
  versionNo: number;
  itemCount: number;
  modelCode: string;
} | null> {
  if (!dbConfigured()) {
    const catalog = await demoCatalog();
    const result = saveMemoryModelChecklist(input, userMeta);
    if (result) catalog?.fromBuilder(userId);
    return result;
  }

  const pool = await getPool();
  const numericUserId = /^\d+$/.test(userId) ? Number(userId) : null;

  let templateId: number | null = input.templateId ?? null;
  let templateCode = input.templateCode ?? "";
  let templateName = input.templateName ?? "";
  let effectiveRole: TemplateRole = input.role;
  let modelCodeForReturn = templateCode;

  if (!input.isNewTemplate) {
    if (templateId) {
      const tplRes = await pool
        .request()
        .input("tplId", sql.Int, templateId)
        .query(`SELECT id, code, name, role, scope FROM dbo.checklist_templates WHERE id = @tplId`);
      if (tplRes.recordset.length === 0) return null;
      const row = tplRes.recordset[0];
      templateCode = input.templateCode || String(row.code);
      templateName = input.templateName || String(row.name);
      effectiveRole = input.role ?? normalizeTemplateRole(row.role);
      modelCodeForReturn = templateCode;
    } else if (input.modelId) {
      const modelRes = await pool
        .request()
        .input("modelId", sql.Int, input.modelId)
        .query(`
          SELECT id, code, qc_template_id, qa_template_id
            FROM dbo.models
           WHERE id = @modelId
        `);
      if (modelRes.recordset.length === 0) return null;
      const modelRow = modelRes.recordset[0];
      modelCodeForReturn = String(modelRow.code);
      const linkedTplId = input.role === "QA" ? modelRow.qa_template_id : modelRow.qc_template_id;
      if (linkedTplId) {
        templateId = Number(linkedTplId);
        const tplRes = await pool
          .request()
          .input("tplId", sql.Int, templateId)
          .query(`SELECT id, code, name, role FROM dbo.checklist_templates WHERE id = @tplId`);
        if (tplRes.recordset.length > 0) {
          templateCode = String(tplRes.recordset[0].code);
          templateName = String(tplRes.recordset[0].name);
          effectiveRole = normalizeTemplateRole(tplRes.recordset[0].role);
        }
      }
      if (!templateCode) {
        templateCode = `MDL-${modelCodeForReturn}-${input.role}`.slice(0, 64);
        templateName = `แบบตรวจ ${modelCodeForReturn} (${input.role})`;
      }
    } else {
      return null;
    }
  }

  const catalog = await loadSqlDefectCatalog(pool);
  const catalogById = new Map(catalog.map((d) => [d.defectId, d]));

  const tx = new sql.Transaction(pool);
  await tx.begin();

  try {
    // 1. Create or update dbo.checklist_templates
    if (input.isNewTemplate) {
      const tplInsert = await new sql.Request(tx)
        .input("code", sql.NVarChar(64), templateCode)
        .input("name", sql.NVarChar(200), templateName)
        .input("role", sql.VarChar(8), effectiveRole)
        .input("scope", sql.NVarChar(100), input.scope ?? null)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          INSERT INTO dbo.checklist_templates (code, name, role, scope, created_by, updated_by)
          OUTPUT INSERTED.id
          VALUES (@code, @name, @role, @scope, @userId, @userId)
        `);
      templateId = Number(tplInsert.recordset[0].id);
    } else if (templateId) {
      await new sql.Request(tx)
        .input("id", sql.Int, templateId)
        .input("code", sql.NVarChar(64), templateCode)
        .input("name", sql.NVarChar(200), templateName)
        .input("role", sql.VarChar(8), effectiveRole)
        .input("scope", sql.NVarChar(100), input.scope ?? null)
        .input("hasScope", sql.Bit, input.scope !== undefined ? 1 : 0)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          UPDATE dbo.checklist_templates
             SET code = @code, name = @name,
                 role = @role,
                 scope = CASE WHEN @hasScope = 1 THEN @scope ELSE scope END,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @userId
           WHERE id = @id
        `);
    } else {
      const tplLookup = await new sql.Request(tx)
        .input("code", sql.NVarChar(64), templateCode)
        .query(`SELECT id FROM dbo.checklist_templates WHERE code = @code`);
      if (tplLookup.recordset.length > 0) {
        templateId = Number(tplLookup.recordset[0].id);
      } else {
        const tplInsert = await new sql.Request(tx)
          .input("code", sql.NVarChar(64), templateCode)
          .input("name", sql.NVarChar(200), templateName)
          .input("role", sql.VarChar(8), effectiveRole)
          .input("scope", sql.NVarChar(100), input.scope ?? modelCodeForReturn)
          .input("userId", sql.BigInt, numericUserId)
          .query(`
            INSERT INTO dbo.checklist_templates (code, name, role, scope, created_by, updated_by)
            OUTPUT INSERTED.id
            VALUES (@code, @name, @role, @scope, @userId, @userId)
          `);
        templateId = Number(tplInsert.recordset[0].id);
      }
    }

    // 2. Determine next version_no for this template
    const verMaxRes = await new sql.Request(tx)
      .input("templateId", sql.Int, templateId)
      .query(`
        SELECT ISNULL(MAX(version_no), 0) AS max_ver
          FROM dbo.template_versions
         WHERE template_id = @templateId
      `);
    const nextVersionNo = Number(verMaxRes.recordset[0].max_ver) + 1;

    // 3. Create new PUBLISHED version
    const verInsert = await new sql.Request(tx)
      .input("templateId", sql.Int, templateId)
      .input("versionNo", sql.Int, nextVersionNo)
      .input("userId", sql.BigInt, numericUserId)
      .query(`
        INSERT INTO dbo.template_versions
          (template_id, version_no, status, published_at, published_by, source, created_by, updated_by)
        OUTPUT INSERTED.id
        VALUES
          (@templateId, @versionNo, 'PUBLISHED', SYSUTCDATETIME(), @userId, 'BUILDER', @userId, @userId)
      `);
    const versionId = Number(verInsert.recordset[0].id);

    // 4. Keep legacy saves possible while the additive migration is being rolled out.
    const colCheck = await new sql.Request(tx).query(`
      SELECT COL_LENGTH(N'dbo.checklist_items', N'animation_type') AS has_anim,
             COL_LENGTH(N'dbo.item_defects', N'photo_rule') AS has_defect_photo_rule,
             COL_LENGTH(N'dbo.item_defects', N'video_rule') AS has_defect_video_rule,
             OBJECT_ID(N'dbo.CK_checklist_items_animation_v2', N'C') AS has_step_media,
             OBJECT_ID(N'dbo.CK_checklist_items_animation_v3', N'C') AS has_compressor_animations
    `);
    const hasDefectVideoRule = colCheck.recordset[0]?.has_defect_video_rule != null;
    if (!hasDefectVideoRule && input.items.some((item) =>
      item.defects?.some((row) => row.videoRule !== undefined),
    )) {
      throw new ChecklistStepMediaMigrationRequired("040");
    }
    const hasDefectRule = colCheck.recordset[0]?.has_defect_photo_rule != null;
    if (!hasDefectRule && input.items.some((item) =>
      item.defects?.some((row) => row.photoRule && row.photoRule !== "ON_FAIL"),
    )) {
      throw new ChecklistStepMediaMigrationRequired("039");
    }
    const hasAnimColumn = colCheck.recordset[0]?.has_anim != null;
    const hasCompressorAnimations = colCheck.recordset[0]?.has_compressor_animations != null;
    const hasStepMedia = hasCompressorAnimations || colCheck.recordset[0]?.has_step_media != null;
    if (!hasCompressorAnimations && input.items.some((item) =>
      (COMPRESSOR_CHECK_ANIMATION_TYPES as readonly AnimationType[]).includes(item.animationType),
    )) {
      throw new ChecklistStepMediaMigrationRequired("038");
    }
    if (!hasStepMedia && input.items.some((item) =>
      item.referenceImage || (DETAILED_ANIMATION_TYPES as readonly AnimationType[]).includes(item.animationType),
    )) {
      throw new ChecklistStepMediaMigrationRequired("037");
    }

    if (input.overviewRules?.photoRule || input.overviewRules?.videoRule) {
      const configCheck = await new sql.Request(tx).query(
        "SELECT COL_LENGTH(N'dbo.template_versions', N'overview_video_rule') AS has_overview",
      );
      if (configCheck.recordset[0]?.has_overview == null) {
        throw new ChecklistStepMediaMigrationRequired("041");
      }
      await new sql.Request(tx)
        .input("versionId", sql.Int, versionId)
        .input("photoRule", sql.VarChar(10), input.overviewRules.photoRule ?? null)
        .input("videoRule", sql.VarChar(10), input.overviewRules.videoRule ?? null)
        .query(`UPDATE dbo.template_versions SET overview_photo_rule = @photoRule,
          overview_video_rule = @videoRule WHERE id = @versionId`);
    }

    // 5. Insert checklist_items in sequence 1..N and bind explicit item_defects
    const legacyCopyItemIds: number[] = [];

    for (let i = 0; i < input.items.length; i++) {
      const it = input.items[i];
      const req = new sql.Request(tx)
        .input("versionId", sql.Int, versionId)
        .input("seq", sql.Int, i + 1)
        .input("topicCode", sql.NVarChar(32), it.topicCode)
        .input("title", sql.NVarChar(400), it.title)
        .input("inputType", sql.VarChar(10), it.inputType)
        .input("isRequired", sql.Bit, it.isRequired ? 1 : 0)
        .input("photoRule", sql.VarChar(10), it.photoRule)
        .input("videoRule", sql.VarChar(10), it.videoRule)
        .input("helpText", sql.NVarChar(1000), it.helpText)
        .input("userId", sql.BigInt, numericUserId);

      const columns = ["version_id", "seq", "topic_code", "title", "input_type", "is_required", "photo_rule", "video_rule", "help_text", "created_by", "updated_by"];
      const values = ["@versionId", "@seq", "@topicCode", "@title", "@inputType", "@isRequired", "@photoRule", "@videoRule", "@helpText", "@userId", "@userId"];
      if (hasAnimColumn) {
        req.input("animationType", sql.VarChar(24), it.animationType);
        columns.push("animation_type");
        values.push("@animationType");
      }
      if (hasStepMedia) {
        req.input("referenceImage", sql.VarChar(sql.MAX), it.referenceImage ?? null)
          .input("referenceCaption", sql.NVarChar(240), it.referenceCaption ?? null);
        columns.push("reference_image", "reference_caption");
        values.push("@referenceImage", "@referenceCaption");
      }
      const insertedItem = await req.query(`
        INSERT INTO dbo.checklist_items (${columns.join(", ")})
        OUTPUT INSERTED.id
        VALUES (${values.join(", ")})
      `);

      const newItemId = Number(insertedItem.recordset[0].id);

      if (it.defects === undefined) {
        legacyCopyItemIds.push(newItemId);
      } else {
        for (let j = 0; j < it.defects.length; j++) {
          const bound = it.defects[j];
          const master = catalogById.get(bound.defectId);
          if (!master) continue;
          const overallSeverity = deriveDefectSeverity(master.severityPuma, master.severityOther);

          const idfRes = await new sql.Request(tx)
            .input("itemId", sql.Int, newItemId)
            .input("defectId", sql.Int, bound.defectId)
            .input("defectPhotoRule", sql.VarChar(10), bound.photoRule ?? "ON_FAIL")
            .input("defectVideoRule", sql.VarChar(10), bound.videoRule ?? null)
            .input("part", sql.NVarChar(100), bound.part ?? null)
            .input("severity", sql.VarChar(8), overallSeverity)
            .input("seq", sql.Int, j + 1)
            .input("userId", sql.BigInt, numericUserId)
            .query(`
              INSERT INTO dbo.item_defects (item_id, defect_id, part, ${hasDefectRule ? "photo_rule," : ""} ${hasDefectVideoRule ? "video_rule," : ""} severity, seq, is_active, created_by, updated_by)
              OUTPUT INSERTED.id
              VALUES (@itemId, @defectId, @part, ${hasDefectRule ? "@defectPhotoRule," : ""} ${hasDefectVideoRule ? "@defectVideoRule," : ""} @severity, @seq, 1, @userId, @userId)
            `);
          const itemDefectId = Number(idfRes.recordset[0].id);

          const pumaDisp = defaultDispositionForDefect(master.severityPuma, master.isConcession);
          const otherDisp = defaultDispositionForDefect(master.severityOther, master.isConcession);

          await new sql.Request(tx)
            .input("itemDefectId", sql.Int, itemDefectId)
            .input("pumaDisp", sql.VarChar(10), pumaDisp)
            .input("pumaActive", sql.Bit, master.severityPuma === "NA" ? 0 : 1)
            .input("otherDisp", sql.VarChar(10), otherDisp)
            .input("otherActive", sql.Bit, master.severityOther === "NA" ? 0 : 1)
            .input("userId", sql.BigInt, numericUserId)
            .query(`
              INSERT INTO dbo.item_defect_dispositions (item_defect_id, brand_group, disposition, is_active, created_by, updated_by)
              VALUES (@itemDefectId, 'PUMA', @pumaDisp, @pumaActive, @userId, @userId),
                     (@itemDefectId, 'OTHER', @otherDisp, @otherActive, @userId, @userId)
            `);
        }
      }
    }

    // 5.5 Legacy fallback ONLY for steps where the caller did not send an explicit `defects` array
    if (legacyCopyItemIds.length > 0) {
      const idList = legacyCopyItemIds.join(",");
      await new sql.Request(tx)
        .input("newVersionId", sql.Int, versionId)
        .input("userId", sql.BigInt, numericUserId)
        .query(`
          INSERT INTO dbo.item_defects (item_id, defect_id, part, ${hasDefectRule ? "photo_rule," : ""} ${hasDefectVideoRule ? "video_rule," : ""} severity, seq, is_active, created_by, updated_by)
          SELECT target_ci.id AS item_id,
                 src_idf.defect_id,
                 src_idf.part,
                 ${hasDefectRule ? "src_idf.photo_rule," : ""}
                 ${hasDefectVideoRule ? "src_idf.video_rule," : ""}
                 src_idf.severity,
                 src_idf.seq,
                 1,
                 @userId,
                 @userId
            FROM dbo.checklist_items target_ci
            CROSS APPLY (
              SELECT TOP (1) prev_ci.id AS prev_item_id
                FROM dbo.checklist_items prev_ci
               WHERE prev_ci.version_id <> @newVersionId
                 AND (prev_ci.title = target_ci.title OR prev_ci.seq = target_ci.seq)
                 AND EXISTS (SELECT 1 FROM dbo.item_defects x WHERE x.item_id = prev_ci.id)
               ORDER BY CASE WHEN prev_ci.title = target_ci.title THEN 0 ELSE 1 END, prev_ci.version_id DESC
            ) matched
            JOIN dbo.item_defects src_idf ON src_idf.item_id = matched.prev_item_id
           WHERE target_ci.id IN (${idList})
             AND NOT EXISTS (
               SELECT 1 FROM dbo.item_defects existing
                WHERE existing.item_id = target_ci.id
                  AND existing.defect_id = src_idf.defect_id
                  AND ISNULL(existing.part, N'') = ISNULL(src_idf.part, N'')
             );

          INSERT INTO dbo.item_defect_dispositions (item_defect_id, brand_group, disposition, is_active)
          SELECT target_idf.id AS item_defect_id,
                 src_idd.brand_group,
                 src_idd.disposition,
                 1
            FROM dbo.checklist_items target_ci
            JOIN dbo.item_defects target_idf ON target_idf.item_id = target_ci.id
            CROSS APPLY (
              SELECT TOP (1) prev_ci.id AS prev_item_id
                FROM dbo.checklist_items prev_ci
               WHERE prev_ci.version_id <> @newVersionId
                 AND (prev_ci.title = target_ci.title OR prev_ci.seq = target_ci.seq)
                 AND EXISTS (SELECT 1 FROM dbo.item_defects x WHERE x.item_id = prev_ci.id)
               ORDER BY CASE WHEN prev_ci.title = target_ci.title THEN 0 ELSE 1 END, prev_ci.version_id DESC
            ) matched
            JOIN dbo.item_defects src_idf ON src_idf.item_id = matched.prev_item_id
                                         AND src_idf.defect_id = target_idf.defect_id
                                         AND ISNULL(src_idf.part, N'') = ISNULL(target_idf.part, N'')
            JOIN dbo.item_defect_dispositions src_idd ON src_idd.item_defect_id = src_idf.id
           WHERE target_ci.id IN (${idList})
             AND NOT EXISTS (
               SELECT 1 FROM dbo.item_defect_dispositions existing
                WHERE existing.item_defect_id = target_idf.id
                  AND existing.brand_group = src_idd.brand_group
             );
        `);
    }

    // 6. Link current_version_id on template
    await new sql.Request(tx)
      .input("templateId", sql.Int, templateId)
      .input("versionId", sql.Int, versionId)
      .input("userId", sql.BigInt, numericUserId)
      .query(`
        UPDATE dbo.checklist_templates
           SET current_version_id = @versionId,
               updated_at = SYSUTCDATETIME(),
               updated_by = @userId
         WHERE id = @templateId
      `);

    const sides: InspectionRole[] =
      effectiveRole === "BOTH" ? ["QC", "QA"] : [effectiveRole];

    if (input.modelId && !input.templateId && !input.isNewTemplate) {
      for (const side of sides) {
        const modelTemplateCol = side === "QA" ? "qa_template_id" : "qc_template_id";
        await new sql.Request(tx)
          .input("modelId", sql.Int, input.modelId)
          .input("templateId", sql.Int, templateId)
          .input("userId", sql.BigInt, numericUserId)
          .query(`
            UPDATE dbo.models
               SET ${modelTemplateCol} = @templateId,
                   updated_at = SYSUTCDATETIME(),
                   updated_by = @userId
             WHERE id = @modelId
          `);
      }
    }

    // 7. Update active plans and unstarted IN_PROGRESS inspections of all models using this template
    const draftGuard = await templateUpdateDraftGuard(tx);
    for (const side of sides) {
      const modelTemplateCol = side === "QA" ? "qa_template_id" : "qc_template_id";
      const planVersionCol = side === "QA" ? "qa_template_version_id" : "qc_template_version_id";
      await new sql.Request(tx)
        .input("templateId", sql.Int, templateId)
        .input("versionId", sql.Int, versionId)
        .query(`
          UPDATE p
             SET p.${planVersionCol} = @versionId,
                 p.updated_at = SYSUTCDATETIME()
            FROM dbo.plans p
            JOIN dbo.models m ON m.id = p.model_id
           WHERE m.${modelTemplateCol} = @templateId
             AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
        `);
      await new sql.Request(tx)
        .input("templateId", sql.Int, templateId)
        .input("role", sql.VarChar(8), side)
        .input("versionId", sql.Int, versionId)
        .query(`
          UPDATE ui
             SET ui.template_version_id = @versionId,
                 ui.updated_at = SYSUTCDATETIME()
            FROM dbo.unit_inspections ui
            JOIN dbo.plans p ON p.id = ui.plan_id
            JOIN dbo.models m ON m.id = p.model_id
           WHERE m.${modelTemplateCol} = @templateId
             AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
             AND ui.role = @role
             AND ui.status = 'IN_PROGRESS'
             AND NOT EXISTS (SELECT 1 FROM dbo.item_results ir WHERE ir.unit_inspection_id = ui.id)
             ${draftGuard}
             AND ui.template_version_id <> @versionId
        `);
    }

    await tx.commit();

    return {
      templateId: templateId!,
      templateCode,
      templateName,
      role: effectiveRole,
      versionId,
      versionNo: nextVersionNo,
      itemCount: input.items.length,
      modelCode: modelCodeForReturn || templateCode,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

function loadMemoryModelChecklistHistory(query: {
  templateId?: number;
  modelId?: number;
  role: TemplateRole;
}): ModelChecklistHistoryPayload | null {
  let targetTpl = query.templateId
    ? checklistMemory.templates.find((t) => t.templateId === query.templateId)
    : undefined;
  const role: TemplateRole = targetTpl ? targetTpl.role : normalizeTemplateRole(query.role, "QC");
  let modelId = query.modelId ?? 0;
  let modelCode = "";
  let modelDescription: string | null = null;

  if (query.modelId) {
    const model = checklistMemory.models.find((m) => m.modelId === query.modelId);
    if (!model && !targetTpl) return null;
    if (model) {
      modelId = model.modelId;
      modelCode = model.modelCode;
      modelDescription = model.modelDescription;
      if (!targetTpl) {
        const side: InspectionRole = role === "QA" ? "QA" : "QC";
        targetTpl = checklistMemory.templates.find((t) => t.templateId === model.templates[side]);
      }
    }
  }

  if (!targetTpl) return null;
  if (!modelCode) {
    modelCode = targetTpl.templateCode;
    modelDescription = targetTpl.templateName;
  }

  if (!targetTpl.history || targetTpl.history.length === 0) {
    targetTpl.history = [
      {
        versionId: targetTpl.versionId,
        versionNo: targetTpl.versionNo,
        status: "PUBLISHED",
        source: "BUILDER",
        publishedAt: targetTpl.updatedAt,
        publishedByCode: "04712",
        publishedByName: "สมศักดิ์ สดใส (QC Head)",
        itemCount: targetTpl.items.length,
        items: targetTpl.items.map((it) =>
          toChecklistVersionHistoryItem({
            ...it,
            defects: toHistoryDefects(targetTpl!.itemDefectRefs[it.id], checklistMemory.defects),
          }),
        ),
      },
    ];
  }

  if (!targetTpl.auditLogs || targetTpl.auditLogs.length === 0) {
    targetTpl.auditLogs = [
      {
        id: 1,
        at: targetTpl.updatedAt,
        action: "master.update",
        actorCode: "04712",
        actorName: "สมศักดิ์ สดใส (QC Head)",
        description: `บันทึกและเผยแพร่เวอร์ชัน v${targetTpl.versionNo} (${targetTpl.items.length} ขั้นตอน)`,
        versionNo: targetTpl.versionNo,
        itemCount: targetTpl.items.length,
        ip: "192.168.1.105",
      },
    ];
  }

  return {
    templateId: targetTpl.templateId,
    templateCode: targetTpl.templateCode,
    templateName: targetTpl.templateName,
    modelId: modelId || targetTpl.templateId,
    modelCode,
    modelDescription,
    role: targetTpl.role,
    currentVersionNo: targetTpl.versionNo,
    versions: targetTpl.history.map((version) => ({
      ...version,
      items: version.items.map((item) => ({ ...item, referenceImage: undefined, referenceCaption: undefined })),
    })),
    auditLogs: targetTpl.auditLogs,
  };
}

/**
 * Load full version history and audit log for a specific Checklist Template (or Model + Role).
 */
export async function loadModelChecklistHistory(query: {
  templateId?: number;
  modelId?: number;
  role: TemplateRole;
}): Promise<ModelChecklistHistoryPayload | null> {
  if (!dbConfigured()) {
    await demoCatalog();
    return loadMemoryModelChecklistHistory(query);
  }

  const pool = await getPool();
  let role: TemplateRole = normalizeTemplateRole(query.role, "QC");

  let templateId: number | null = query.templateId ?? null;
  let templateCode = "";
  let templateName = "";
  let modelId = query.modelId ?? 0;
  let modelCode = "";
  let modelDescription: string | null = null;

  if (query.modelId && !templateId) {
    const modelRes = await pool
      .request()
      .input("modelId", sql.Int, query.modelId)
      .query(`
        SELECT m.id, m.code, m.description, m.qc_template_id, m.qa_template_id
          FROM dbo.models m
         WHERE m.id = @modelId
      `);
    if (modelRes.recordset.length === 0) return null;
    const modelRow = modelRes.recordset[0];
    modelId = Number(modelRow.id);
    modelCode = String(modelRow.code);
    modelDescription = modelRow.description ? String(modelRow.description) : null;
    templateId = (role === "QA" ? modelRow.qa_template_id : modelRow.qc_template_id) ?? null;
  }

  if (templateId) {
    const tplRes = await pool
      .request()
      .input("tplId", sql.Int, templateId)
      .query(`
        SELECT id, code, name, role, scope
          FROM dbo.checklist_templates
         WHERE id = @tplId
      `);
    if (tplRes.recordset.length === 0) return null;
    const tplRow = tplRes.recordset[0];
    templateCode = String(tplRow.code);
    templateName = String(tplRow.name);
    role = normalizeTemplateRole(tplRow.role, role);
    if (!modelCode) {
      modelCode = templateCode;
      modelDescription = templateName;
    }
  } else {
    return {
      modelId,
      modelCode,
      modelDescription,
      role,
      currentVersionNo: 0,
      versions: [],
      auditLogs: [],
    };
  }

  // 3. Query versions
  const versionsRes = await pool
    .request()
    .input("templateId", sql.Int, templateId)
    .query(`
      SELECT v.id AS version_id,
             v.version_no,
             v.status,
             v.source,
             v.published_at,
             v.created_at,
             u.employee_code AS published_by_code,
             u.full_name AS published_by_name
        FROM dbo.template_versions v
        LEFT JOIN dbo.users u ON u.id = ISNULL(v.published_by, v.created_by)
       WHERE v.template_id = @templateId
       ORDER BY v.version_no DESC
    `);

  const versionIds = versionsRes.recordset.map((r: { version_id: number }) => Number(r.version_id));

  const itemsByVersion: Record<number, ChecklistVersionHistoryItem[]> = {};
  if (versionIds.length > 0) {
    const itemsRes = await pool.request().query(`
      SELECT ci.id, ci.version_id, ci.seq, ci.topic_code, ci.title, ci.input_type,
             ci.is_required, ci.photo_rule, ci.video_rule, ci.animation_type, ci.help_text
        FROM dbo.checklist_items ci
       WHERE ci.version_id IN (${versionIds.join(",")}) AND ci.is_active = 1
       ORDER BY ci.version_id, ci.seq ASC
    `);

    const defectsByItemId: Record<number, ChecklistVersionHistoryDefect[]> = {};
    const defRes = await pool.request().query(`
      SELECT idf.*, d.code, d.name_th
        FROM dbo.item_defects idf
        JOIN dbo.checklist_items ci ON ci.id = idf.item_id
        JOIN dbo.defects d ON d.id = idf.defect_id
       WHERE ci.version_id IN (${versionIds.join(",")})
         AND ci.is_active = 1
         AND idf.is_active = 1
       ORDER BY idf.item_id, ISNULL(idf.seq, idf.id) ASC
    `);
    for (const d of defRes.recordset) {
      const iid = Number(d.item_id);
      if (!defectsByItemId[iid]) defectsByItemId[iid] = [];
      defectsByItemId[iid].push({
        defectId: Number(d.defect_id),
        code: String(d.code),
        nameTh: String(d.name_th),
        part: d.part ? String(d.part) : null,
        photoRule: d.photo_rule ?? "ON_FAIL",
        videoRule: d.video_rule ?? undefined,
      });
    }

    for (const row of itemsRes.recordset) {
      const vid = Number(row.version_id);
      const iid = Number(row.id);
      if (!itemsByVersion[vid]) itemsByVersion[vid] = [];
      const base: InspectionItem = {
        id: iid,
        seq: Number(row.seq),
        topicCode: row.topic_code ?? null,
        title: String(row.title),
        inputType: row.input_type,
        isRequired: Boolean(row.is_required),
        photoRule: row.photo_rule ?? "ON_FAIL",
        videoRule: row.video_rule ?? "NONE",
        animationType: row.animation_type ?? null,
        helpText: row.help_text ?? null,
      };
      itemsByVersion[vid].push(
        toChecklistVersionHistoryItem({
          ...base,
          animationType: inferItemAnimationType(base),
          defects: defectsByItemId[iid] ?? [],
        }),
      );
    }
  }

  const versions: ChecklistVersionHistoryEntry[] = versionsRes.recordset.map((r: Record<string, unknown>) => {
    const vid = Number(r.version_id);
    const verItems = itemsByVersion[vid] ?? [];
    return {
      versionId: vid,
      versionNo: Number(r.version_no),
      status: String(r.status),
      source: String(r.source),
      publishedAt: r.published_at
        ? new Date(String(r.published_at)).toISOString()
        : r.created_at
        ? new Date(String(r.created_at)).toISOString()
        : null,
      publishedByCode: r.published_by_code ? String(r.published_by_code) : null,
      publishedByName: r.published_by_name ? String(r.published_by_name) : null,
      itemCount: verItems.length,
      items: verItems,
    };
  });

  // 4. Query audit logs
  const tplEntityId = `tpl:${templateId}`;
  const mdlEntityId = modelId ? `${modelId}:${role}` : tplEntityId;
  const auditRes = await pool
    .request()
    .input("tplEntityId", sql.NVarChar(64), tplEntityId)
    .input("mdlEntityId", sql.NVarChar(64), mdlEntityId)
    .input("rawTplId", sql.NVarChar(64), String(templateId))
    .query(`
      SELECT TOP 30 a.id, a.[at], a.[action], a.actor_code, a.after_json, a.ip,
             u.full_name AS actor_name
        FROM dbo.audit_logs a
        LEFT JOIN dbo.users u ON (u.id = a.actor_id OR u.employee_code = a.actor_code)
       WHERE (a.entity_type = 'model_checklist' AND a.entity_id IN (@tplEntityId, @mdlEntityId))
          OR (a.entity_type = 'checklist_templates' AND a.entity_id = @rawTplId)
       ORDER BY a.[at] DESC
    `);

  const auditLogs: ModelChecklistAuditEntry[] = auditRes.recordset.map((r: Record<string, unknown>) => {
    let versionNo: number | undefined;
    let itemCount: number | undefined;
    let actorName: string | null = r.actor_name ? String(r.actor_name) : null;
    let description: string | null = null;

    if (r.after_json && typeof r.after_json === "string") {
      try {
        const parsed = JSON.parse(r.after_json);
        if (parsed.versionNo) versionNo = Number(parsed.versionNo);
        if (parsed.itemCount) itemCount = Number(parsed.itemCount);
        if (parsed.actorName && !actorName) actorName = String(parsed.actorName);
        if (parsed.description) {
          description = String(parsed.description);
        } else if (parsed.action === "switch_version") {
          description = `สลับกลับมาใช้เวอร์ชัน v${versionNo ?? ""} (${itemCount ?? ""} ขั้นตอน) เป็นเวอร์ชันปัจจุบัน`;
        } else if (parsed.modelCode && parsed.templateName) {
          description = `ผูกรุ่น ${parsed.modelCode} เข้ากับ ${parsed.templateName}`;
        } else if (versionNo) {
          description = `บันทึกและเผยแพร่เวอร์ชันใหม่ v${versionNo} (${itemCount ?? ""} ขั้นตอน)`;
        }
      } catch {
        // ignore
      }
    }
    return {
      id: Number(r.id),
      at: new Date(String(r.at)).toISOString(),
      action: String(r.action),
      actorCode: r.actor_code ? String(r.actor_code) : null,
      actorName,
      description,
      versionNo,
      itemCount,
      ip: r.ip ? String(r.ip) : null,
    };
  });

  return {
    templateId,
    templateCode,
    templateName,
    modelId: modelId || templateId,
    modelCode,
    modelDescription,
    role,
    currentVersionNo: versions[0]?.versionNo ?? 1,
    versions,
    auditLogs,
  };
}
