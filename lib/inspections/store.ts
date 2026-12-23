import type { PlanStore } from "@/lib/plans/store";
import { acceptsInspections, canClaimQc } from "@/lib/plans/job-progress";
import type { InspectionVideo } from "@/lib/inspections/types";
import type { StoredInspectionDraft } from "./draft";
import type { TemplateVersionSummary } from "./template-sync";
import type {
  EntryMode,
  FailedItemFinding,
  InspectionItem,
  InspectionRole,
  InspectionTemplateData,
  InspectorMonthlyStats,
  InspectorProgress,
  ItemAnswer,
  PendingReworkItem,
  PlanInspectionSummary,
  PlanUnitInspectionItem,
  ReworkDetails,
  SelectedDefect,
  SerialEntryMode,
  StoredInspection,
  SubmitReworkInput,
  UnitAction,
  UnitResult,
  UnitWalkaroundPhoto,
} from "./types";

export type { InspectionTemplateData, StoredInspection };

export type ActiveClaim = {
  inspectionId: string;
  serialPump: string;
  inspectorId: string;
  inspectorName: string;
  startedAt: Date;
};

export type InspectionQuota = {
  qtyNeed: number;
  qtyDone: number;
  inProgress: number;
  remaining: number;
  activeClaims: ActiveClaim[];
  workOrderType?: InspectionRole;
};

export type NewClaimInput = {
  id?: string;
  planId: number;
  workOrderId: string;
  role: InspectionRole;
  serialPump: string;
  serialMotor?: string | null;
  serialSupplier?: string | null;
  serialEntryMode: SerialEntryMode;
  entryMode: EntryMode;
  inspectorId: string;
  inspectorName: string;
};

export type ClaimOutcome =
  | { kind: "claimed"; inspection: StoredInspection; quota: InspectionQuota }
  | { kind: "resumed"; inspection: StoredInspection; quota: InspectionQuota }
  | { kind: "already_completed"; message: string }
  | { kind: "claimed_by_other"; message: string; inspectorName: string; quota: InspectionQuota }
  | { kind: "quota_full"; message: string; quota: InspectionQuota }
  | { kind: "not_found"; message: string };

export type CompletedInspectionInput = {
  inspectionId: string;
  workOrderId: string;
  planId: number;
  role: InspectionRole;
  answers: Record<number, ItemAnswer>;
  result: UnitResult;
  action: UnitAction | null;
  suggestedAction: UnitAction | null;
  inspectorId: string;
  unitPhotos?: UnitWalkaroundPhoto[];
  overviewVideo?: InspectionVideo | null;
};

export type SubmitInspectionOutcome =
  | { kind: "saved"; inspection: StoredInspection; qtyDone: number; qtyNeed: number }
  | { kind: "not_found"; message: string }
  | { kind: "not_in_progress"; message: string };

export type SyncInspectionTemplateInput = {
  inspectionId: string;
  inspectorId: string;
  targetVersionId: number;
  draft: StoredInspectionDraft | null;
  clearDraft?: boolean;
};

export interface InspectionStore {
  getTemplate(planId: number, role: InspectionRole, versionId?: number): Promise<InspectionTemplateData | null>;
  getLatestTemplateVersion?(planId: number, role: InspectionRole): Promise<TemplateVersionSummary | null>;
  syncInspectionTemplate?(input: SyncInspectionTemplateInput): Promise<boolean>;
  getActiveClaims(workOrderId: string): Promise<ActiveClaim[]>;
  getQuota(workOrderId: string): Promise<InspectionQuota | null>;
  findInspection(id: string): Promise<StoredInspection | null>;
  claimUnit(input: NewClaimInput): Promise<ClaimOutcome>;
  cancelClaim(inspectionId: string, inspectorId: string): Promise<boolean>;
  saveDraft?(inspectionId: string, inspectorId: string, payload: StoredInspectionDraft): Promise<boolean>;
  getDraft?(inspectionId: string, inspectorId: string): Promise<StoredInspectionDraft | null>;
  submitResult(input: CompletedInspectionInput): Promise<SubmitInspectionOutcome>;
  getPendingReworks(inspectorId?: string | null): Promise<PendingReworkItem[]>;
  getReworkDetails(inspectionId: string): Promise<ReworkDetails | null>;
  submitRework(input: SubmitReworkInput, inspectorId: string): Promise<SubmitInspectionOutcome>;
  getPlanInspectionSummary(planId: number): Promise<PlanInspectionSummary>;
  getPlanInspections(planId: number): Promise<PlanUnitInspectionItem[]>;
  getInspectorDoneCounts?(workOrderIds: string[]): Promise<Map<string, number>>;
  /** Key = `<workOrderId>:<inspectorId>`. */
  getInspectorProgress?(workOrderIds: string[]): Promise<Map<string, InspectorProgress>>;
  getInspectorMonthlyStats?(inspectorId: string, yearMonth: string): Promise<InspectorMonthlyStats>;
}

/** Demo template items for in-memory and test stores (reflecting standard Piston checklist). */
export const DEMO_INSPECTION_ITEMS: InspectionItem[] = [
  {
    id: 1,
    seq: 1,
    topicCode: "CHK-01",
    title: "ตรวจสอบสภาพภายนอก ถังลม และสีเคลือบผิว",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "SCAN_PUMP",
    helpText: "ตรวจดูรอยถลอก รอยบุบ หรือรอยเชื่อมที่มีตำหนิ",
  },
  {
    id: 2,
    seq: 2,
    topicCode: "CHK-02",
    title: "ตรวจสอบความแน่นของน็อตยึดและชิ้นส่วนประกอบ",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "PISTON_HEAD",
    helpText: "ขันแน่นตามมาตรฐาน ไม่หลวมคลอน",
  },
  {
    id: 3,
    seq: 3,
    topicCode: "CHK-03",
    title: "ตรวจสอบระดับและคุณภาพน้ำมันหล่อลื่น",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "NONE",
    animationType: "AIR_TANK",
    helpText: "ระดับน้ำมันอยู่กึ่งกลางตาแมว สีใส ไม่ขุ่น",
  },
  {
    id: 4,
    seq: 4,
    topicCode: "CHK-04",
    title: "ทดสอบการเดินเครื่อง มู่เล่ย์ และสายพาน",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "ON_FAIL",
    animationType: "MOTOR_BELT",
    helpText: "ตรวจสอบความเรียบร้อยขณะสายพานและมู่เล่ย์หมุนทำงาน",
  },
  {
    id: 5,
    seq: 5,
    topicCode: "CHK-05",
    title: "ตรวจสอบการรั่วซึมของลมตามข้อต่อและเช็ควาล์ว",
    inputType: "PASS_FAIL",
    isRequired: true,
    photoRule: "ON_FAIL",
    videoRule: "ON_FAIL",
    animationType: "VALVE_LEAK",
    helpText: "ใช้น้ำสบู่ตรวจเช็ครอยรั่วรอบจุดต่อ",
  },
  {
    id: 6,
    seq: 6,
    topicCode: "CHK-06",
    title: "วัดแรงดันตัดอัตโนมัติ (Cut-out Pressure) (Bar)",
    inputType: "NUMBER",
    isRequired: true,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "PRESSURE_GAUGE",
    helpText: "บันทึกค่าแรงดันเมื่อ Pressure Switch สั่งตัดการทำงาน",
  },
  {
    id: 7,
    seq: 7,
    topicCode: "CHK-07",
    title: "หมายเหตุและข้อสังเกตเพิ่มเติม",
    inputType: "TEXT",
    isRequired: false,
    photoRule: "NONE",
    videoRule: "NONE",
    animationType: "GENERAL_CHECK",
  },
];

export const DEMO_DEFECTS_BY_ITEM: Record<number, SelectedDefect[]> = {
  1: [
    {
      defectId: 101,
      code: "DEF00101",
      nameTh: "สีถลอก/มีรอยขีดข่วน",
      part: "ขาถัง",
      severity: "MINOR",
      disposition: "CONCESSION",
    },
    {
      defectId: 102,
      code: "DEF00102",
      nameTh: "ถังลมบุบ/ผิดรูป",
      part: "ถังลม",
      severity: "CRITICAL",
      disposition: "REJECT",
      requiresVideo: true,
    },
  ],
  2: [
    {
      defectId: 201,
      code: "DEF00201",
      nameTh: "น็อตยึดแท่นมอเตอร์หลวม",
      part: "แท่นมอเตอร์",
      severity: "MAJOR",
      disposition: "REWORK",
    },
  ],
  3: [
    {
      defectId: 301,
      code: "DEF00301",
      nameTh: "น้ำมันต่ำกว่าระดับเกจ",
      part: "ห้องข้อเหวี่ยง",
      severity: "MINOR",
      disposition: "REWORK",
    },
  ],
  4: [
    {
      defectId: 401,
      code: "DEF00401",
      nameTh: "สายพานหย่อน/ไม่ได้ศูนย์",
      part: "สายพาน",
      severity: "MAJOR",
      disposition: "CHOOSE",
      requiresVideo: true,
    },
  ],
  5: [
    {
      defectId: 501,
      code: "DEF00501",
      nameTh: "ลมรั่วซึมที่เช็ควาล์ว",
      part: "เช็ควาล์ว",
      severity: "MAJOR",
      disposition: "REWORK",
      requiresVideo: true,
    },
    {
      defectId: 502,
      code: "DEF00502",
      nameTh: "ถังลมรั่วที่แนวรอยเชื่อม",
      part: "แนวเชื่อมถัง",
      severity: "CRITICAL",
      disposition: "REJECT",
      requiresVideo: true,
    },
  ],
};

type QcAssignee = { userId: string; targetQty?: number | null };

export type MemoryInspectionStore = InspectionStore & {
  inspections: Map<string, StoredInspection>;
  reworkAssignments: Map<string, { id: string; name: string }>;
  seedTemplate(
    planId: number,
    role: InspectionRole,
    data: Partial<InspectionTemplateData> | InspectionItem[],
  ): void;
  seedWorkOrder(wo: {
    id: string;
    qtyNeed: number;
    qtyDone?: number;
    calledQty?: number;
    qcAssignees?: QcAssignee[];
    planId?: number;
    woNo?: string;
  }): void;
};

/** In-memory inspection store for development, demonstration, and tests. */
export function createMemoryInspectionStore(plans?: Pick<PlanStore, "getWorkOrder" | "recordQcDone"> & {
  getPlan?: PlanStore["getPlan"];
  recordQaDone?: (id: string) => void;
  templateFor?: (modelId: number, data: InspectionTemplateData) => Promise<InspectionTemplateData>;
}): MemoryInspectionStore {
  const inspections = new Map<string, StoredInspection>();
  const reworkAssignments: MemoryInspectionStore["reworkAssignments"] = new Map();
  const drafts = new Map<string, StoredInspectionDraft>();
  // Work order status: id -> { qtyNeed, qtyDone }
  const workOrders = new Map<string, { qtyNeed: number; qtyDone: number; calledQty?: number; qcAssignees?: QcAssignee[] }>();

  function hasReworkChild(id: string) {
    return [...inspections.values()].some(u => u.parentInspectionId === id && u.status !== "CANCELLED");
  }

  async function refreshOrder(id: string) {
    const order = await plans?.getWorkOrder(id);
    if (!order || order.type === "CALLIN_FIX") return;
    workOrders.set(id, {
      qtyNeed: order.qtyNeed,
      qtyDone: Math.max(order.qtyDone, workOrders.get(id)?.qtyDone ?? 0),
      calledQty: acceptsInspections(order) ? (order.type === "QA" ? order.qtyNeed : order.calledQty) : 0,
      qcAssignees: order.assignees,
    });
    return order;
  }

  const versions = new Map<string, InspectionTemplateData>();
  const customTemplates = new Map<string, InspectionTemplateData>();

  function activeClaimsFor(workOrderId: string) {
    const active: ActiveClaim[] = [];
    for (const item of inspections.values()) {
      if (item.workOrderId === workOrderId && item.status === "IN_PROGRESS") {
        active.push({
          inspectionId: item.id,
          serialPump: item.serialPump,
          inspectorId: item.inspectorId,
          inspectorName: item.inspectorName ?? item.inspectorId,
          startedAt: item.startedAt,
        });
      }
    }
    return active;
  }
  function quotaFor(workOrderId: string) {
    const wo = workOrders.get(workOrderId) ?? { qtyNeed: 10, qtyDone: 0 };
    const activeClaims = activeClaimsFor(workOrderId);
    const claimed = wo.qtyDone + activeClaims.length;
    const remaining = Math.max(0, (wo.calledQty ?? wo.qtyNeed) - claimed);
    return {
      qtyNeed: wo.qtyNeed,
      qtyDone: wo.qtyDone,
      inProgress: activeClaims.length,
      remaining,
      activeClaims,
    };
  }

  // Initialize demo work order
  workOrders.set("wo-demo-1", { qtyNeed: 10, qtyDone: 0 });

  return {
    inspections,
    reworkAssignments,
    seedTemplate(
      planId: number,
      role: InspectionRole,
      data: Partial<InspectionTemplateData> | InspectionItem[],
    ) {
      const items = Array.isArray(data) ? data : data.items ?? DEMO_INSPECTION_ITEMS;
      const tplData: InspectionTemplateData = {
        template: (!Array.isArray(data) && data.template) || {
          id: 1,
          code: "TPL-CUSTOM",
          name: "แบบตรวจกำหนดเอง",
          role,
          versionId: 1,
          versionNo: 1,
        },
        items,
        itemDefects: (!Array.isArray(data) && data.itemDefects) || DEMO_DEFECTS_BY_ITEM,
        brandGroup: (!Array.isArray(data) && data.brandGroup) || "PUMA",
        modelCode: (!Array.isArray(data) && data.modelCode) || "PP-23P",
        modelDescription: (!Array.isArray(data) && data.modelDescription) || "ปั๊มลมลูกสูบ",
        planNo: (!Array.isArray(data) && data.planNo) || `QP-2610-${String(planId).padStart(4, "0")}`,
        docNo: (!Array.isArray(data) && data.docNo) || "INV-001",
        pressureStartBar: !Array.isArray(data) && data.pressureStartBar !== undefined ? data.pressureStartBar : 8.0,
        pressureStopBar: !Array.isArray(data) && data.pressureStopBar !== undefined ? data.pressureStopBar : 10.0,
        isPressureConcession: !Array.isArray(data) && data.isPressureConcession !== undefined ? Boolean(data.isPressureConcession) : false,
      };
      versions.set(`${planId}:${role}:${tplData.template.versionId}`, tplData);
      customTemplates.set(`${planId}:${role}`, tplData);
    },

    seedWorkOrder(wo) {
      workOrders.set(wo.id, { ...wo, qtyDone: wo.qtyDone ?? 0 });
    },

    async getTemplate(planId: number, role: InspectionRole, versionId?: number): Promise<InspectionTemplateData | null> {
      if (versionId != null) {
        const pinned = versions.get(`${planId}:${role}:${versionId}`);
        if (pinned) return pinned;
      }
      const custom = customTemplates.get(`${planId}:${role}`);
      if (custom) return custom;
      const plan = await plans?.getPlan?.(planId);

      const data: InspectionTemplateData = {
        template: {
          id: 1,
          code: (role === "QA" ? plan?.model.qaChecklist : plan?.model.qcChecklist) ?? `TPL-PISTON-${role}`,
          name: plan ? `แบบตรวจ ${role} · ${plan.model.code}` : "แบบตรวจรับปั๊มลมลูกสูบ (Piston)",
          role,
          versionId: 1,
          versionNo: 1,
        },
        items: DEMO_INSPECTION_ITEMS,
        itemDefects: DEMO_DEFECTS_BY_ITEM,
        brandGroup: plan && plan.model.brandName !== "PUMA" ? "OTHER" : "PUMA",
        modelCode: plan?.model.code ?? "PP-23P",
        modelDescription: plan?.model.description ?? "ปั๊มลมลูกสูบ 3HP ถัง 260L",
        planNo: plan?.planNo ?? `QP-2610-${String(planId).padStart(4, "0")}`,
        docNo: plan?.doc.docNo ?? "INV-2610-001",
        pressureStartBar: 8.0,
        pressureStopBar: 10.0,
        isPressureConcession: false,
      };
      const result = plan && plans?.templateFor ? await plans.templateFor(plan.model.id, data) : data;
      if (plan) versions.set(`${planId}:${role}:${result.template.versionId}`, result);
      return result;
    },

    async getActiveClaims(workOrderId) { return activeClaimsFor(workOrderId); },
    async getQuota(workOrderId) {
      const linked = plans ? await refreshOrder(workOrderId) : null;
      const quota = quotaFor(workOrderId);
      return linked ? { ...quota, workOrderType: linked.type === "QA" ? "QA" : "QC" } : quota;
    },

    async findInspection(id: string): Promise<StoredInspection | null> {
      return inspections.get(id) ?? null;
    },

    async claimUnit(input: NewClaimInput): Promise<ClaimOutcome> {
      const template = plans?.templateFor ? await this.getTemplate(input.planId, input.role) : null;
      const linked = await refreshOrder(input.workOrderId);
      if ((linked && (linked.planId !== input.planId || linked.type !== input.role)) ||
          (plans && input.role === "QA" && (!linked || !linked.assignees.some(a => a.userId === input.inspectorId)))) {
        return { kind: "not_found", message: "ไม่พบใบงานที่ได้รับมอบหมายสำหรับแผนและฝั่งนี้" };
      }
      const quota = quotaFor(input.workOrderId);
      if (!quota) return { kind: "not_found", message: "ไม่พบใบงานที่ระบุ" };

      // 1. Check if serial is already completed in this plan for this role
      for (const item of inspections.values()) {
        if (
          item.planId === input.planId &&
          item.serialPump === input.serialPump &&
          item.role === input.role &&
          item.status === "COMPLETED"
        ) {
          return {
            kind: "already_completed",
            message: `Serial ${input.serialPump} ได้รับการตรวจ (${input.role}) แล้วในแผนนี้ — บันทึกซ้ำไม่ได้`,
          };
        }
      }

      // 2. Check if serial is currently in progress for this role
      for (const item of inspections.values()) {
        if (
          item.planId === input.planId &&
          item.serialPump === input.serialPump &&
          item.role === input.role &&
          item.status === "IN_PROGRESS"
        ) {
          if (item.inspectorId === input.inspectorId) {
            return { kind: "resumed", inspection: item, quota };
          }
          return {
            kind: "claimed_by_other", quota,
            message: `เครื่องนี้กำลังตรวจโดย ${item.inspectorName ?? item.inspectorId} — ไม่สามารถตรวจซ้ำได้`,
            inspectorName: item.inspectorName ?? item.inspectorId,
          };
        }
      }

      const target = linked?.assignees.find(a => a.userId === input.inspectorId)?.targetQty;
      if (input.role === "QA" && target != null && [...inspections.values()].filter(i =>
        i.workOrderId === input.workOrderId && i.inspectorId === input.inspectorId &&
        i.status !== "CANCELLED" && !i.parentInspectionId).length >= target) {
        return { kind: "quota_full", message: "ครบยอดสุ่มตรวจที่ได้รับมอบหมายแล้ว", quota };
      }
      if (quota.remaining <= 0) {
        return {
          kind: "quota_full",
          message: `ยอดตรวจครบจำนวนแล้ว (ต้องตรวจ ${quota.qtyNeed} · เสร็จแล้ว ${quota.qtyDone} · กำลังตรวจ ${quota.inProgress})`,
          quota,
        };
      }

      const order = workOrders.get(input.workOrderId);
      if (input.role === "QC" && order?.qcAssignees?.length) {
        if (!order.qcAssignees.some((person) => person.userId === input.inspectorId)) {
          return { kind: "not_found", message: "ไม่ได้รับมอบหมายใบงานนี้" };
        }
        const counts = new Map<string, number>();
        for (const item of inspections.values()) {
          if (item.workOrderId === input.workOrderId && item.status !== "CANCELLED" && !item.parentInspectionId) {
            counts.set(item.inspectorId, (counts.get(item.inspectorId) ?? 0) + 1);
          }
        }
        const canClaim = canClaimQc({
          type: "QC",
          calledQty: order.calledQty ?? order.qtyNeed,
          qtyDone: quota.qtyDone + quota.inProgress,
          assignees: order.qcAssignees.map((person) => ({ ...person, doneQty: counts.get(person.userId) })),
        }, input.inspectorId);
        if (!canClaim) {
          return { kind: "quota_full", message: "เครื่องที่เหลือเป็นยอดมอบหมายของผู้ตรวจคนอื่น", quota };
        }
      }

      // 4. Create new in-progress claim
      const id = input.id ?? crypto.randomUUID();
      const stored: StoredInspection = {
        templateVersionId: template?.template.versionId ?? customTemplates.get(`${input.planId}:${input.role}`)?.template.versionId ?? 1,
        id,
        planId: input.planId,
        workOrderId: input.workOrderId,
        role: input.role,
        cycleNo: 1,
        roundNo: 1,
        inspectionNo: quota.qtyDone + quota.inProgress + 1,
        serialPump: input.serialPump,
        serialMotor: input.serialMotor ?? null,
        serialSupplier: input.serialSupplier ?? null,
        serialEntryMode: input.serialEntryMode,
        entryMode: input.entryMode,
        inspectorId: input.inspectorId,
        inspectorName: input.inspectorName,
        startedAt: new Date(),
        submittedAt: null,
        result: null,
        action: null,
        suggestedAction: null,
        status: "IN_PROGRESS",
        answers: {},
      };

      inspections.set(id, stored);
      const updatedQuota = await this.getQuota(input.workOrderId);

      return {
        kind: "claimed",
        inspection: stored,
        quota: updatedQuota!,
      };
    },

    async cancelClaim(inspectionId: string, inspectorId: string): Promise<boolean> {
      const item = inspections.get(inspectionId);
      if (!item || item.submittedAt || item.status !== "IN_PROGRESS") return false;
      if (item.inspectorId !== inspectorId) return false;

      item.status = "CANCELLED";
      drafts.delete(inspectionId);
      return true;
    },

    async saveDraft(
      inspectionId: string,
      inspectorId: string,
      payload: StoredInspectionDraft,
    ): Promise<boolean> {
      const item = inspections.get(inspectionId);
      if (!item || item.status !== "IN_PROGRESS") return false;
      if (item.inspectorId !== inspectorId) return false;
      drafts.set(inspectionId, payload);
      return true;
    },

    async getDraft(
      inspectionId: string,
      inspectorId: string,
    ): Promise<StoredInspectionDraft | null> {
      const item = inspections.get(inspectionId);
      if (!item || item.status !== "IN_PROGRESS") return null;
      if (item.inspectorId !== inspectorId) return null;
      return drafts.get(inspectionId) ?? null;
    },

    async getLatestTemplateVersion(
      planId: number,
      role: InspectionRole,
    ): Promise<TemplateVersionSummary | null> {
      const tpl = await this.getTemplate(planId, role);
      if (!tpl) return null;
      return {
        templateId: tpl.template.id,
        templateCode: tpl.template.code,
        templateName: tpl.template.name,
        versionId: tpl.template.versionId,
        versionNo: tpl.template.versionNo,
        publishedAt: null,
        publishedByName: null,
      };
    },

    async syncInspectionTemplate(input: SyncInspectionTemplateInput): Promise<boolean> {
      const item = inspections.get(input.inspectionId);
      if (!item || item.status !== "IN_PROGRESS") return false;
      if (item.inspectorId !== input.inspectorId) return false;
      item.templateVersionId = input.targetVersionId;
      if (input.clearDraft) {
        drafts.delete(input.inspectionId);
      } else if (input.draft) {
        drafts.set(input.inspectionId, input.draft);
      }
      return true;
    },

    async submitResult(input: CompletedInspectionInput): Promise<SubmitInspectionOutcome> {
      const item = inspections.get(input.inspectionId);
      if (!item || item.inspectorId !== input.inspectorId || item.workOrderId !== input.workOrderId ||
          item.planId !== input.planId || item.role !== input.role) {
        return { kind: "not_found", message: "ไม่พบรายการตรวจที่ตรงกับผู้จองและใบงานนี้" };
      }
      if (item.status !== "IN_PROGRESS") {
        return { kind: "not_in_progress", message: "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ" };
      }

      const revision = !!item.submittedAt;
      item.status = "COMPLETED";
      item.submittedAt = new Date();
      item.result = input.result;
      item.action = input.action;
      item.suggestedAction = input.suggestedAction;
      item.answers = input.answers;
      item.unitPhotos = input.unitPhotos ?? [];
      item.overviewVideo = input.overviewVideo;
      drafts.delete(input.inspectionId);

      const wo = workOrders.get(input.workOrderId) ?? { qtyNeed: 10, qtyDone: 0 };
      if (!revision) {
        const recorded = input.role === "QC" ? plans?.recordQcDone?.(input.workOrderId, [item.serialPump]) : undefined;
        if (input.role === "QA") plans?.recordQaDone?.(input.workOrderId);
        wo.qtyDone += recorded ?? 1;
      }
      workOrders.set(input.workOrderId, wo);

      return {
        kind: "saved",
        inspection: item,
        qtyDone: wo.qtyDone,
        qtyNeed: wo.qtyNeed,
      };
    },

    async getPendingReworks(inspectorId?: string | null): Promise<PendingReworkItem[]> {
      const results: PendingReworkItem[] = [];
      const allInspections = Array.from(inspections.values());

      for (const item of allInspections) {
        if (item.status !== "COMPLETED" || item.result !== "NOT_PASSED" || item.action !== "REWORK") {
          continue;
        }
        const assigned = reworkAssignments.get(item.id);
        if (inspectorId && (assigned?.id ?? item.inspectorId) !== inspectorId) {
          continue;
        }
        const hasChild = allInspections.some(
          (other) => other.parentInspectionId === item.id && other.status !== "CANCELLED",
        );
        if (hasChild) continue;

        let failedItemCount = 0;
        const defectNamesList: string[] = [];
        if (item.answers) {
          for (const ans of Object.values(item.answers)) {
            if (ans.status === "FAIL") {
              failedItemCount += 1;
              if (ans.defects) {
                for (const d of ans.defects) {
                  if (d.nameTh && !defectNamesList.includes(d.nameTh)) {
                    defectNamesList.push(d.nameTh);
                  }
                }
              }
            }
          }
        }

        const plan = await plans?.getPlan?.(item.planId);
        const order = item.workOrderId ? await plans?.getWorkOrder(item.workOrderId) : null;
        results.push({
          id: item.id,
          workOrderId: item.workOrderId ?? "wo-demo-1",
          woNo: order?.woNo ?? `WO-${item.planId}-1`,
          planId: item.planId,
          planNo: plan?.planNo ?? `QP-2610-${String(item.planId).padStart(4, "0")}`,
          modelCode: plan?.model.code ?? "PP-23P",
          description: plan?.model.description ?? "ปั๊มลมลูกสูบ",
          serialPump: item.serialPump,
          roundNo: item.roundNo,
          failedItemCount: failedItemCount || 1,
          defectNames: defectNamesList.length > 0 ? defectNamesList.join(", ") : null,
          role: item.role,
          reworkSide: assigned ? "QC" : item.role,
          submittedAt: item.submittedAt ? item.submittedAt.toISOString() : null,
          inspectorId: assigned?.id ?? item.inspectorId,
          inspectorName: assigned?.name ?? item.inspectorName ?? "ผู้ตรวจ",
        });
      }

      return results.sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""));
    },

    async getReworkDetails(inspectionId: string): Promise<ReworkDetails | null> {
      const item = inspections.get(inspectionId);
      if (!item || item.status !== "COMPLETED" || item.action !== "REWORK") {
        return null;
      }

      if (hasReworkChild(item.id)) return null;
      const failedItems: FailedItemFinding[] = [];
      if (item.answers) {
        for (const [itemIdStr, ans] of Object.entries(item.answers)) {
          if (ans.status === "FAIL") {
            const itemId = Number(itemIdStr);
            const tmplItem = DEMO_INSPECTION_ITEMS.find((it) => it.id === itemId) ?? {
              id: itemId,
              seq: itemId,
              topicCode: `CHK-${String(itemId).padStart(2, "0")}`,
              title: `หัวข้อการตรวจที่ ${itemId}`,
              videoRule: "NONE" as const,
              inputType: "PASS_FAIL" as const,
              isRequired: true,
            };
            failedItems.push({
              itemId,
              seq: tmplItem.seq,
              topicCode: tmplItem.topicCode ?? null,
              title: tmplItem.title,
              videoRule: tmplItem.videoRule,
              defects: ans.defects ?? [],
              photos: ans.photos ?? [],
              video: ans.video ?? null,
              remark: ans.remark ?? null,
            });
          }
        }
      }

      if (failedItems.length === 0) {
        failedItems.push({
          itemId: 1,
          seq: 1,
          topicCode: "CHK-01",
          title: DEMO_INSPECTION_ITEMS[0].title,
          videoRule: "NONE",
          defects: [
            {
              defectId: 1,
              code: "DEF00101",
              nameTh: "สีไม่ผ่าน (ย้อย / ไม่เรียบ)",
              severity: "MAJOR",
              disposition: "REWORK",
            },
          ],
          photos: [],
          video: null,
          remark: "พบสีไม่สม่ำเสมอ",
        });
      }

      const template = await this.getTemplate(item.planId, item.role);

      return {
        inspection: item,
        planNo: template?.planNo ?? "",
        modelCode: template?.modelCode ?? "",
        description: template?.modelDescription ?? "",
        failedItems,
        template,
        previousAnswers: item.answers ?? {},
      };
    },

    async submitRework(input: SubmitReworkInput, inspectorId: string): Promise<SubmitInspectionOutcome> {
      const parent = inspections.get(input.parentInspectionId);
      if (!parent || parent.status !== "COMPLETED" || parent.action !== "REWORK" || hasReworkChild(parent.id)) {
        return { kind: "not_found", message: "ไม่พบงานที่รอแก้ไข" };
      }
      const assigned = reworkAssignments.get(parent.id);
      if (assigned && assigned.id !== inspectorId) return { kind: "not_found", message: "ไม่ได้รับมอบหมายงานนี้" };

      const allPassed = Object.values(input.answers).every((a) => a.status === "NORMAL" || a.status === "NA");
      const result = allPassed ? "PASS" : "NOT_PASSED";
      const action = allPassed ? null : (input.decision ?? "REWORK");

      const childId = crypto.randomUUID();
      const childInspection: StoredInspection = {
        id: childId,
        planId: parent.planId,
        workOrderId: parent.workOrderId,
        role: parent.role,
        cycleNo: parent.cycleNo,
        roundNo: parent.roundNo + 1,
        inspectionNo: parent.inspectionNo,
        serialPump: parent.serialPump,
        serialMotor: parent.serialMotor,
        serialSupplier: parent.serialSupplier,
        serialEntryMode: parent.serialEntryMode,
        entryMode: parent.entryMode,
        inspectorId,
        inspectorName: assigned?.name ?? parent.inspectorName,
        startedAt: new Date(),
        submittedAt: new Date(),
        result,
        action,
        suggestedAction: action,
        parentInspectionId: parent.id,
        status: "COMPLETED",
        unitPhotos: allPassed ? (input.unitPhotos ?? []) : [],
        answers: Object.fromEntries(
          Object.entries(input.answers).map(([k, v]) => [
            Number(k),
            {
              status: v.status,
              remark: v.remark,
              photos: v.photos,
              video: v.video,
              defects: [
                ...(v.fixes ?? []).map((f): SelectedDefect => ({
                  defectId: f.defectId,
                  code: `DEF-${f.defectId}`,
                  nameTh: f.fixMethod,
                  severity: "MAJOR",
                  disposition: "REWORK",
                })),
                ...(v.defects ?? []),
              ],
            },
          ]),
        ),
      };

      inspections.set(childId, childInspection);
      if (assigned && action === "REWORK") reworkAssignments.set(childId, assigned);

      const wo = workOrders.get(parent.workOrderId ?? "") ?? { qtyNeed: 10, qtyDone: 1 };

      return {
        kind: "saved",
        inspection: childInspection,
        qtyDone: wo.qtyDone,
        qtyNeed: wo.qtyNeed,
      };
    },

    async getPlanInspectionSummary(planId: number): Promise<PlanInspectionSummary> {
      const all = Array.from(inspections.values()).filter(
        (i) => i.planId === planId && i.status !== "CANCELLED",
      );
      let passCount = 0;
      let reworkCount = 0;
      let rejectCount = 0;
      let inProgressCount = 0;

      for (const item of all) {
        if (item.status === "IN_PROGRESS") {
          inProgressCount += 1;
        } else if (item.status === "COMPLETED") {
          if (item.result === "PASS") {
            passCount += 1;
          } else if (item.result === "NOT_PASSED") {
            if (item.action === "REWORK") {
              const hasChild = all.some((other) => other.parentInspectionId === item.id);
              if (!hasChild) reworkCount += 1;
            } else if (item.action === "REJECT") {
              rejectCount += 1;
            }
          }
        }
      }

      return { passCount, reworkCount, rejectCount, inProgressCount };
    },

    async getPlanInspections(planId: number): Promise<PlanUnitInspectionItem[]> {
      const all = Array.from(inspections.values()).filter(
        (i) => i.planId === planId && i.status !== "CANCELLED",
      );
      const parentIds = new Set(all.map((item) => item.parentInspectionId));
      const items: PlanUnitInspectionItem[] = [];

      for (const item of all) {
        let failedItemCount = 0;
        const defectNamesList: string[] = [];
        if (item.answers) {
          for (const ans of Object.values(item.answers)) {
            if (ans.status === "FAIL") {
              failedItemCount += 1;
              if (ans.defects) {
                for (const d of ans.defects) {
                  if (d.nameTh && !defectNamesList.includes(d.nameTh)) {
                    defectNamesList.push(d.nameTh);
                  }
                }
              }
            }
          }
        }

        items.push({
          id: item.id,
          workOrderId: item.workOrderId ?? `wo-${planId}-1`,
          woNo: `WO-${planId}-${item.roundNo ?? 1}`,
          role: item.role,
          cycleNo: item.cycleNo,
          roundNo: item.roundNo,
          inspectionNo: item.inspectionNo ?? 1,
          serialPump: item.serialPump,
          serialMotor: item.serialMotor ?? null,
          serialSupplier: item.serialSupplier ?? null,
          result: item.result,
          failureDecision: item.action,
          inspectorId: item.inspectorId,
          inspectorName: item.inspectorName ?? "ผู้ตรวจ",
          startedAt: item.startedAt.toISOString(),
          submittedAt: item.submittedAt ? item.submittedAt.toISOString() : null,
          status: item.status,
          hasChildInspection: parentIds.has(item.id),
          failedItemCount,
          defectNames: defectNamesList.length > 0 ? defectNamesList.join(", ") : null,
        });
      }

      return items.sort(
        (a, b) =>
          (b.submittedAt ?? b.startedAt).localeCompare(a.submittedAt ?? a.startedAt) ||
          b.id.localeCompare(a.id),
      );
    },

    async getInspectorDoneCounts(workOrderIds: string[]): Promise<Map<string, number>> {
      const counts = new Map<string, number>();
      const set = new Set(workOrderIds);
      for (const item of inspections.values()) {
        if (item.workOrderId && set.has(item.workOrderId) && !item.parentInspectionId && item.status === "COMPLETED") {
          const key = `${item.workOrderId}:${item.inspectorId}`;
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
      return counts;
    },

    async getInspectorProgress(workOrderIds: string[]): Promise<Map<string, InspectorProgress>> {
      const progress = new Map<string, InspectorProgress>();
      const set = new Set(workOrderIds);
      const all = Array.from(inspections.values());
      for (const item of all) {
        if (!item.workOrderId || !set.has(item.workOrderId)) continue;
        if (item.status === "IN_PROGRESS" && !item.parentInspectionId) {
          const key = `${item.workOrderId}:${item.inspectorId}`;
          const entry = progress.get(key) ?? { done: 0, passed: 0, reworkPending: 0, rejected: 0 };
          entry.drafts = [...(entry.drafts ?? []), { inspectionId: item.id, serialPump: item.serialPump }];
          progress.set(key, entry);
          continue;
        }
        if (item.status !== "COMPLETED") continue;
        const key = `${item.workOrderId}:${item.inspectorId}`;
        const entry = progress.get(key) ?? { done: 0, passed: 0, reworkPending: 0, rejected: 0 };
        if (!item.parentInspectionId) entry.done += 1;
        const isLeaf = !all.some((other) => other.parentInspectionId === item.id && other.status !== "CANCELLED");
        if (isLeaf) {
          if (item.result === "PASS") entry.passed += 1;
          else if (item.result === "NOT_PASSED" && item.action === "REWORK") entry.reworkPending += 1;
          else if (item.result === "NOT_PASSED") entry.rejected += 1;
        }
        progress.set(key, entry);
      }
      return progress;
    },

    async getInspectorMonthlyStats(inspectorId: string, yearMonth: string): Promise<InspectorMonthlyStats> {
      const all = Array.from(inspections.values());
      let totalInspected = 0;
      let passedCount = 0;
      let failedCount = 0;
      let reworkResolvedCount = 0;
      let round1Total = 0;
      let round1Passed = 0;
      const defectCounts = new Map<string, number>();

      for (const item of all) {
        if (item.inspectorId !== inspectorId || item.status !== "COMPLETED") continue;
        const dateStr = item.submittedAt instanceof Date
          ? item.submittedAt.toISOString()
          : String(item.submittedAt || item.startedAt || "");
        if (!dateStr.startsWith(yearMonth)) continue;

        totalInspected += 1;
        const isPass = item.result === "PASS" || item.result === "CONCESSION";
        if (isPass) {
          passedCount += 1;
        } else if (item.result === "NOT_PASSED") {
          failedCount += 1;
        }

        if (item.parentInspectionId && isPass) {
          reworkResolvedCount += 1;
        }

        if (!item.parentInspectionId) {
          round1Total += 1;
          if (isPass) round1Passed += 1;
        }

        if (item.answers) {
          for (const ans of Object.values(item.answers)) {
            if (ans.status === "FAIL" && ans.defects) {
              for (const d of ans.defects) {
                if (d.nameTh) {
                  defectCounts.set(d.nameTh, (defectCounts.get(d.nameTh) ?? 0) + 1);
                }
              }
            }
          }
        }
      }

      let topDefectName: string | null = null;
      let maxDefectCount = 0;
      for (const [name, count] of defectCounts.entries()) {
        if (count > maxDefectCount) {
          maxDefectCount = count;
          topDefectName = name;
        }
      }

      const firstTimePassRate = round1Total > 0
        ? Math.round((round1Passed / round1Total) * 1000) / 10
        : totalInspected > 0
          ? Math.round((passedCount / totalInspected) * 1000) / 10
          : 100;

      return {
        totalInspected,
        passedCount,
        failedCount,
        reworkResolvedCount,
        firstTimePassRate,
        topDefectName,
      };
    },
  };
}
