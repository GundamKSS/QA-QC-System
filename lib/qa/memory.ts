import "server-only";
import { authorize, checkAdmin } from "@/lib/delegations/memory";
import { DispatchError } from "@/lib/delegations/rules";
import { mockUsers } from "@/lib/auth/mock-users";
import { getLocalStore } from "@/lib/auth/local-runtime";
import { memoryInspections } from "@/lib/inspections/runtime";
import { demoPlan, type DemoPlan } from "@/lib/plans/demo";
import { memoryPlans } from "@/lib/plans/runtime";
import { thaiToday } from "@/lib/plans/rules";
import { AQL_LEVEL_LABELS, calculateAqlSample, type AqlCalculationResult } from "./aql";
import type {
  AcceptQaPlanOutcome, AssignQaInspectorsInput, AssignQaInspectorsOutcome, ConfirmQaPlanOutcome,
  QaQueueItem, QaQueuePayload, ReturnUnitToQcOutcome, UpdatePlanAndModelAqlInput, UpdatePlanAndModelAqlOutcome,
} from "./queue";

async function inspectors() {
  const { qaInspectors, workOrders } = memoryPlans().demo;
  const users = [...mockUsers, ...await getLocalStore().list()];
  const active = users.filter(u => u.isActive && u.roles.includes("QA_INSPECTOR")).map(u => ({
    id: u.id, name: u.fullName, code: u.employeeCode,
    openWorkOrders: workOrders.filter(o => o.type === "QA" && o.status === "IN_PROGRESS" && o.assigneeIds.includes(u.id)).length,
  }));
  for (const person of active) qaInspectors.set(person.id, person);
  return active;
}

function orderFor(d: DemoPlan, calc: AqlCalculationResult) {
  const { plan, demo, qa } = d;
  demo.levels.set(plan.id, calc.level);
  if (qa) {
    if (qa.qtyNeed !== calc.qaRequired) qa.assigneeTargets = [];
    qa.qtyNeed = calc.qaRequired;
    return qa;
  }
  const now = new Date();
  const order = {
    id: crypto.randomUUID(), planId: plan.id, seq: Math.max(0, ...d.orders.map(o => o.seq)) + 1,
    woNo: plan.planNo + "-QA", type: "QA" as const, calledQty: plan.lotQty, calledDate: thaiToday(now),
    qtyNeed: calc.qaRequired, qtyDone: 0, status: "IN_PROGRESS" as const, remarks: null,
    cancelReason: null, assigneeIds: [], createdAt: now,
  };
  demo.workOrders.push(order);
  return demo.workOrders[demo.workOrders.length - 1];
}

function queueItem(d: DemoPlan, me: string | null): QaQueueItem {
  const { plan, model, doc, qa, aql, samples, latest, units } = d;
  const qc = d.orders.filter(o => o.type === "QC");
  const final = latest.filter(u => u.role === "QA");
  return {
    id: plan.id, planNo: plan.planNo, status: plan.status, modelId: model.id, modelCode: model.code,
    modelDescription: plan.description ?? model.description, pumpType: model.pumpType, brandName: model.brandName,
    vendorName: d.vendorName, lotQty: plan.lotQty, lotCalledTotal: plan.lotCalledTotal, qcRequired: plan.qcRequired,
    qcDoneTotal: plan.qcDoneTotal, qcWorkOrderCount: qc.length, qcWorkOrderNos: qc.map(o => o.woNo),
    aqlLevel: aql?.level ?? null, aqlLevelLabel: aql ? AQL_LEVEL_LABELS[aql.level] : null,
    aqlCodeLetter: aql?.codeLetter ?? null, aqlSampleSize: aql?.sampleSize ?? null,
    aqlAc: aql?.ac ?? null, aqlRe: aql?.re ?? null, hasAql: !!aql,
    qaRequired: aql?.qaRequired ?? 0, qaDoneTotal: samples.length,
    qaPassedTotal: final.filter(u => u.result === "PASS").length,
    qaReworkPending: d.pending.length, qaRejectedTotal: final.filter(u => u.action === "REJECT").length,
    qaWorkOrderId: qa?.id ?? null, qaWorkOrderNo: qa?.woNo ?? null, qaWorkOrderStatus: qa?.status ?? null,
    delegated: !!qa?.delegatedBy,
    qaPending: plan.status === "QA_PENDING", qaAcceptedAt: d.accepted?.at.toISOString() ?? null,
    qaAcceptedByName: d.accepted?.by ?? null, qaConfirmedAt: d.confirmed?.at.toISOString() ?? null,
    qaConfirmedByName: d.confirmed?.by ?? null, docNo: doc.docNo, docType: doc.docType,
    qcCompletedAt: d.handover?.at.toISOString() ?? null, openedAt: plan.openedAt.toISOString(),
    assignees: qa ? d.demo.toWorkOrder(qa).assignees.map(person => {
      const mine = final.filter(u => u.inspectorId === person.userId);
      return {
        ...person, targetQty: person.targetQty ?? null,
        doneQty: samples.filter(u => u.inspectorId === person.userId).length,
        passedQty: mine.filter(u => u.result === "PASS").length, reworkPending: mine.filter(u => u.action === "REWORK").length,
        rejectedQty: mine.filter(u => u.action === "REJECT").length,
        drafts: person.userId === me ? units.filter(u => u.workOrderId === qa.id && u.inspectorId === me && u.status === "IN_PROGRESS")
          .map(u => ({ inspectionId: u.id, serialPump: u.serialPump })) : [],
      };
    }) : [],
    failedUnits: final.filter(u => u.result === "NOT_PASSED").map(u => {
      const failed = Object.values(u.answers ?? {}).filter(a => a.status === "FAIL");
      return {
        inspectionId: u.id, serialPump: u.serialPump, roundNo: u.roundNo, role: u.role, action: u.action,
        status: u.status, inspectorId: u.inspectorId, inspectorName: u.inspectorName ?? u.inspectorId,
        failedItemCount: failed.length, defectNames: failed.flatMap(a => a.defects?.map(f => f.nameTh) ?? []).join(", "),
        submittedAt: u.submittedAt?.toISOString() ?? null,
      };
    }),
  };
}

export async function queue({ me = null, isHead = true }: { me?: string | null; isHead?: boolean } = {}): Promise<QaQueuePayload> {
  const people = isHead ? await inspectors() : [];
  const today = thaiToday(new Date());
  const queue = memoryPlans().demo.plans.flatMap(p => {
    if (!["QA_PENDING", "QA_IN_PROGRESS", "COMPLETED"].includes(p.status)) return [];
    const d = demoPlan(p.id)!;
    if (!isHead && (!me || !d.qa?.assigneeIds.includes(me))) return [];
    if (d.confirmed && thaiToday(d.confirmed.at) !== today) return [];
    return [queueItem(d, me)];
  });
  return {
    queue, inspectors: people, me, isHead,
    pendingCount: queue.filter(p => p.qaPending).length,
    inProgressCount: queue.filter(p => p.status === "QA_IN_PROGRESS").length,
    readyToConfirmCount: queue.filter(p => p.status === "QA_IN_PROGRESS" && p.qaRequired > 0 && p.qaDoneTotal >= p.qaRequired && !p.qaReworkPending).length,
    reworkCount: queue.reduce((sum, p) => sum + p.failedUnits.length, 0),
    completedTodayCount: queue.filter(p => p.status === "COMPLETED").length,
    missingAqlCount: queue.filter(p => !p.hasAql && p.status !== "COMPLETED").length,
  };
}

type Actor = { planId: number; actorName: string };
const active = (d: DemoPlan) => ["QA_PENDING", "QA_IN_PROGRESS"].includes(d.plan.status);

export function accept(input: Actor): AcceptQaPlanOutcome {
  const d = demoPlan(input.planId);
  if (!d) return { kind: "not_found" };
  if (!active(d)) return { kind: "invalid_status", status: d.plan.status };
  const order = d.aql ? orderFor(d, d.aql) : null;
  d.transition("QA_IN_PROGRESS", input.actorName, "ฝ่าย QA รับงานแล้ว");
  return { kind: "accepted", planId: d.plan.id, planNo: d.plan.planNo, status: "QA_IN_PROGRESS",
    qaWorkOrderId: order?.id ?? null, qaWorkOrderNo: d.plan.planNo + "-QA" };
}

export function setAql(input: UpdatePlanAndModelAqlInput): UpdatePlanAndModelAqlOutcome {
  const d = demoPlan(input.planId);
  if (!d) return { kind: "not_found" };
  const calc = calculateAqlSample(input.aqlLevel, d.plan.lotQty, d.demo.aqlRules);
  if (!calc) return { kind: "invalid_level" };
  if (!active(d) || d.units.filter(u => u.role === "QA" && !u.parentInspectionId).length > calc.qaRequired) {
    return { kind: "invalid_status", status: d.plan.status };
  }
  if (input.saveAsModelDefault !== false) {
    d.demo.modelDefaults.set(d.model.id, calc.level);
    const model = d.demo.masterModels?.get(d.model.id);
    if (model) model.values.default_aql_level = calc.level;
  }
  const order = orderFor(d, calc);
  return { kind: "updated", planId: d.plan.id, planNo: d.plan.planNo, modelId: d.model.id, modelCode: d.model.code,
    aqlLevel: calc.level, aqlLevelLabel: AQL_LEVEL_LABELS[calc.level], codeLetter: calc.codeLetter,
    qaRequired: calc.qaRequired, qaWorkOrderId: order.id, qaWorkOrderNo: order.woNo };
}

export async function assign(input: AssignQaInspectorsInput): Promise<AssignQaInspectorsOutcome> {
  const people = await inspectors();
  const delegated = input.delegationId && await authorize(input.actorId ?? "", "QA", input.delegationId);
  if (!delegated && demoPlan(input.planId)?.qa?.delegatedBy) await checkAdmin(input.actorId);
  const d = demoPlan(input.planId);
  if (!d) return { kind: "not_found" };
  if (!active(d)) return { kind: "invalid_status", status: d.plan.status };
  if (!d.aql) return { kind: "missing_aql" };
  if (delegated && d.qa && (d.qa.delegatedBy || d.qa.status !== "IN_PROGRESS" || d.qa.assigneeIds.length ||
      d.units.some(u => u.workOrderId === d.qa?.id))) throw new DispatchError("ใบงานนี้จ่ายงานแล้วหรือสถานะเปลี่ยนไป", 409);
  const ids = input.assignees.map(a => a.userId);
  const targets = input.assignees.map(a => a.targetQty);
  if (!ids.length || ids.length > 5 || new Set(ids).size !== ids.length || ids.some(id => !people.some(p => p.id === id))) {
    return { kind: "invalid_assignees", message: "เลือกผู้ตรวจ QA ที่ใช้งานอยู่ 1–5 คนโดยไม่ซ้ำกัน" };
  }
  if (targets.some(n => n !== null) && (targets.some(n => !n || !Number.isInteger(n) || n < 1) ||
      targets.reduce<number>((sum, n) => sum + (n ?? 0), 0) !== d.aql.qaRequired)) {
    return { kind: "invalid_assignees", message: "ยอดรวมที่จ่ายต้องตรงกับยอดสุ่มตรวจ AQL" };
  }
  if (d.units.some(u => u.role === "QA" && u.status === "IN_PROGRESS" && !ids.includes(u.inspectorId))) {
    return { kind: "invalid_assignees", message: "ยังมีผู้ตรวจที่กำลังตรวจอยู่" };
  }
  if (targets.some(n => n !== null)) {
    const claimed = d.units.filter(u => u.role === "QA" && !u.parentInspectionId);
    if (claimed.some(u => !ids.includes(u.inspectorId)) ||
        input.assignees.some(a => claimed.filter(u => u.inspectorId === a.userId).length > a.targetQty!)) {
      return { kind: "invalid_assignees", message: "ยอดที่จ่ายต้องครอบคลุมงานที่เริ่มตรวจแล้ว" };
    }
  }
  const order = orderFor(d, d.aql);
  if (delegated) order.delegatedBy = delegated.name;
  order.assigneeIds = ids;
  order.assigneeTargets = targets;
  order.assignedAt = ids.map(() => new Date().toISOString());
  d.transition("QA_IN_PROGRESS", input.actorName, "รับและจ่ายใบงาน QA");
  return { kind: "assigned", planId: d.plan.id, planNo: d.plan.planNo, qaWorkOrderId: order.id, qaWorkOrderNo: order.woNo, assigneeIds: ids };
}

export function confirm(input: Actor & { remarks: string | null }): ConfirmQaPlanOutcome {
  const d = demoPlan(input.planId);
  if (!d) return { kind: "not_found" };
  if (!active(d)) return { kind: "invalid_status", status: d.plan.status };
  const qaRequired = d.aql?.qaRequired ?? 0;
  if (!qaRequired || d.samples.length < qaRequired) return { kind: "quota_not_met", qaDone: d.samples.length, qaRequired };
  if (d.pending.length) return { kind: "rework_pending", reworkCount: d.pending.length };
  d.transition("COMPLETED", input.actorName, input.remarks ?? "ยืนยันผลสุ่มตรวจ QA");
  return { kind: "confirmed", planId: d.plan.id, planNo: d.plan.planNo, qaDoneTotal: d.samples.length, qaRequired };
}

export function returnToQc(input: { inspectionId: string; qcInspectorId?: string | null }): ReturnUnitToQcOutcome {
  const u = memoryInspections().inspections.get(input.inspectionId);
  const d = u && demoPlan(u.planId);
  if (!u || !d || !active(d) || u.role !== "QA" || u.result !== "NOT_PASSED" || !d.latest.includes(u)) return { kind: "not_found" };
  const qc = d.orders.filter(o => o.type === "QC").flatMap(o => d.demo.toWorkOrder(o).assignees);
  const original = d.completed.find(item => item.role === "QC" && item.serialPump === u.serialPump);
  const target = input.qcInspectorId
    ? qc.find(person => person.userId === input.qcInspectorId)
    : qc.find(person => person.userId === original?.inspectorId) ?? qc[0];
  if (!target) return { kind: "not_found" };
  memoryInspections().reworkAssignments.set(u.id, { id: target.userId, name: target.name });
  u.action = "REWORK";
  return { kind: "returned", planId: u.planId, planNo: d.plan.planNo, serialPump: u.serialPump, inspectionId: u.id };
}
