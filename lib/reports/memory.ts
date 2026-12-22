import "server-only";
import { mockUsers } from "@/lib/auth/mock-users";
import { memoryInspections } from "@/lib/inspections/runtime";
import { demoPlan, type DemoPlan } from "@/lib/plans/demo";
import { memoryPlans } from "@/lib/plans/runtime";
import { thaiToday } from "@/lib/plans/rules";
import { computeDefectSampleMetrics, REPORT_SLA_DAYS, type ValidatedDefectSummaryInput } from "./metrics";
import { addBusinessDays, computeCorrectionOverdue, isPlanStatusAllowedForAction, isReportLocked, type ReportWorkflowPayload } from "./workflow-rules";
import type { ReportFilterParams } from "./inspection-report";
import type { ReportWorkflowOutcome } from "./workflow";
import type { InspectionReportOverview, InspectionReportDetails, ReportDefectItem, ReportsListItem, ReportsListResponse } from "./types";

function defects(d: DemoPlan) {
  const result = new Map<number, ReportDefectItem>();
  for (const unit of d.completed) {
    const seen = new Set<number>();
    for (const answer of Object.values(unit.answers ?? {})) {
      if (answer.status !== "FAIL") continue;
      for (const defect of answer.defects ?? []) {
        const id = defect.defectId;
        if (seen.has(id)) continue;
        seen.add(id);
        const affectedUnitsCount = (result.get(id)?.affectedUnitsCount ?? 0) + 1;
        const metrics = computeDefectSampleMetrics({ affectedUnitsCount, sampleCount: d.plan.qcDoneTotal, lotQty: d.plan.lotQty });
        result.set(id, {
          defectId: id, defectCode: defect.code, defectName: defect.nameTh, defectNameEn: null,
          category: null, severity: defect.severity, causeTag: defect.causeTag ?? null,
          affectedUnitsCount, occurrenceRatePercent: metrics.occurrenceRatePercent, expectedLotCount: metrics.expectedLotCount,
          percentOfLot: Number((affectedUnitsCount * 100 / d.plan.lotQty).toFixed(1)),
          dispositionApplied: defect.disposition, discoveredByRole: result.get(id)?.discoveredByRole ?? unit.role,
          fixMethod: null, recommendation: null, materialCost: null, partsCost: null, laborCost: null,
          ...d.demo.summaries.get(d.plan.id)?.get(id),
        });
      }
    }
  }
  return [...result.values()];
}

export function overview(id: number): InspectionReportOverview | null {
  const d = demoPlan(id);
  if (!d) return null;
  const { plan, doc, model, aql, latest, samples } = d;
  const qc = d.completed.filter(u => u.role === "QC" && !u.parentInspectionId);
  const passCount = qc.filter(u => u.result === "PASS").length;
  const qa = latest.filter(u => u.role === "QA");
  const rejectCount = qa.filter(u => u.action === "REJECT").length;
  const qaRequired = aql?.qaRequired ?? 0;
  return {
    plan: {
      id, planNo: plan.planNo, status: plan.status, createdAt: plan.openedAt.toISOString(),
      updatedAt: (d.events.at(-1)?.at ?? plan.openedAt).toISOString(), docNo: doc.docNo, docType: doc.docType,
      department: doc.department, vendorName: d.vendorName, vendorCode: null, modelCode: model.code,
      fgCode: model.fgCode ?? null, modelDescription: plan.description ?? model.description, brandName: model.brandName,
      brandGroup: model.brandName === "PUMA" ? "PUMA" : "OTHER", pumpType: model.pumpType,
      lotQty: plan.lotQty, qcRequired: plan.qcRequired, qcDoneTotal: plan.qcDoneTotal, qaRequired, qaDoneTotal: samples.length,
      aqlLevel: aql?.level ?? "", aqlSampleSize: aql?.sampleSize ?? 0, aqlAcceptNum: aql?.ac ?? 0, aqlRejectNum: aql?.re ?? 0,
    },
    qcSummary: {
      totalInspected: qc.length, passCount, concessionCount: qc.filter(u => u.result === "CONCESSION").length,
      reworkCount: qc.filter(u => u.action === "REWORK").length, rejectCount: qc.filter(u => u.action === "REJECT").length,
      firstTimePassRate: qc.length ? Number((passCount * 100 / qc.length).toFixed(1)) : 100,
    },
    qaSummary: {
      totalSampled: samples.length, passCount: qa.filter(u => u.result === "PASS").length, rejectCount,
      decision: !qaRequired || samples.length < qaRequired || d.pending.length ? "PENDING" : rejectCount ? "REJECT" : "ACCEPT",
    },
    defectBreakdown: defects(d),
  };
}

function actor(name: string) {
  const person = mockUsers.find(u => u.id === name || u.fullName === name);
  return { name: person?.fullName ?? name, employeeCode: person?.employeeCode ?? "" };
}

export function details(id: number): InspectionReportDetails | null {
  const d = demoPlan(id);
  if (!d) return null;
  const { units, completed, events, handover, confirmed } = d;
  const signatures = [
    ["PREPARED_BY", "ผู้จัดทำ", events[0]],
    ["REVIEWED_BY", "ผู้ตรวจทาน", handover],
    ["APPROVED_BY", "ผู้อนุมัติ", confirmed],
  ] as const;
  return {
    approvals: signatures.map(([role, title, event]) => ({
      role, title, ...actor(event?.by ?? ""), signedAt: event?.at.toISOString() ?? null, status: event ? "APPROVED" : "PENDING",
    })),
    inspectedUnits: units.map(u => {
      const correction = d.demo.returns.get(u.id);
      return {
        id: u.id, serialPump: u.serialPump, serialMotor: u.serialMotor ?? "", serialSupplier: u.serialSupplier,
        role: u.role, cycleNo: u.cycleNo, roundNo: u.roundNo, result: u.result ?? "", status: u.status,
        failureDecision: u.action, inspectorName: u.inspectorName ?? u.inspectorId, completedAt: u.submittedAt?.toISOString() ?? null,
        defectsList: Object.values(u.answers ?? {}).flatMap(a => a.defects?.map(f => f.nameTh) ?? []).join(", ") || null,
        correctionStatus: correction && u.status === "IN_PROGRESS" ? { ...correction, ...computeCorrectionOverdue(correction.dueAt) } : null,
        revisionCount: correction?.revisionNo ?? 0,
      };
    }),
    unitPhotos: completed.flatMap(u => (u.unitPhotos ?? []).map((photo, i) => ({
      id: photo.id ?? u.id + "-" + i, unitId: u.id, role: u.role, roundNo: u.roundNo, cycleNo: u.cycleNo,
      modelCode: d.model.code, serialPump: u.serialPump, serialMotor: u.serialMotor, result: u.result ?? "",
      slot: photo.slot, caption: photo.label, uri: photo.uri, mime: photo.uri.match(/^data:([^;]+)/)?.[1] ?? "image/jpeg",
      capturedAt: photo.timestamp, inspectorName: u.inspectorName ?? u.inspectorId,
    }))),
    defectPhotos: completed.flatMap(u => Object.entries(u.answers ?? {}).flatMap(([key, answer]) =>
      [...answer.photos ?? [], ...(answer.defects ?? []).flatMap(f => f.photos ?? [])].map((photo, i) => {
        const defect = answer.defects?.find(f => f.defectId === photo.defectId) ?? answer.defects?.[0];
        return {
          id: photo.id ?? u.id + "-" + key + "-" + i, unitId: u.id, role: u.role, roundNo: u.roundNo, cycleNo: u.cycleNo,
          modelCode: d.model.code, serialPump: u.serialPump, part: photo.part ?? defect?.part ?? null,
          defectName: defect?.nameTh ?? "ภาพประกอบ", uri: photo.uri, mime: photo.uri.match(/^data:([^;]+)/)?.[1] ?? "image/jpeg",
          capturedAt: photo.timestamp, inspectorName: u.inspectorName ?? u.inspectorId,
        };
      }))),
    workflow: {
      isLocked: isReportLocked(d.plan.status), pendingReworkCount: d.pending.length,
      pendingReturnCount: units.filter(u => d.demo.returns.has(u.id) && u.status === "IN_PROGRESS").length,
      history: events.map((e, i) => ({
        id: i + 1, fromStatus: e.from, toStatus: e.to, at: e.at.toISOString(), actorName: actor(e.by).name,
        employeeCode: actor(e.by).employeeCode, reason: e.reason,
      })),
    },
  };
}

export function list(filters: ReportFilterParams): ReportsListResponse {
  const { plans, models } = memoryPlans().demo;
  const pumps = [...new Set([...models.values()].flatMap(m => m.pumpType ? [m.pumpType] : []))];
  const vendors = new Map<number, string>();
  const q = filters.q?.trim().toLowerCase() ?? "";
  const matches = (s?: string | null) => !!s?.toLowerCase().includes(q);
  const qa = (s: string) => ["QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW"].includes(s);
  const qc = (s: string) => ["ASSIGNED", "QC_IN_PROGRESS", "QC_REVIEW"].includes(s);
  const overdue = (r: ReportsListItem) => !["COMPLETED", "CANCELLED"].includes(r.status) && r.ageDays > REPORT_SLA_DAYS;
  const all = plans.map((p): ReportsListItem => {
    const d = demoPlan(p.id)!;
    const { model, doc, vendorName } = d;
    if (doc.vendorId && vendorName) vendors.set(doc.vendorId, vendorName);
    const matchedSerials = q ? [...new Set(d.units.filter(u =>
      [u.serialPump, u.serialMotor, u.serialSupplier].some(matches)).map(u => u.serialPump))].slice(0, 3) : [];
    return {
      id: p.id, planNo: p.planNo, docNo: doc.docNo, docType: doc.docType, vendorId: doc.vendorId, vendorName,
      modelId: model.id, modelCode: model.code, brandName: model.brandName, pumpType: model.pumpType,
      pumpTypeId: model.pumpType ? pumps.indexOf(model.pumpType) + 1 : null, lotQty: p.lotQty,
      qcDoneTotal: p.qcDoneTotal, qcRequired: p.qcRequired, qaDoneTotal: d.samples.length, qaRequired: d.aql?.qaRequired ?? 0,
      status: p.status, createdAt: p.openedAt.toISOString(), qcCompletedAt: d.handover?.at.toISOString() ?? null,
      ageDays: Math.floor(Date.now() / 86400000) - Math.floor(p.openedAt.getTime() / 86400000),
      defectsCount: defects(d).length, matchedSerials,
    };
  }).reverse();
  const reports = all.filter(r => {
    const day = thaiToday(new Date(r.createdAt));
    if (filters.dateFrom && day < filters.dateFrom || filters.dateTo && day > filters.dateTo) return false;
    if (filters.modelId && filters.modelId !== r.modelId || filters.vendorId && filters.vendorId !== r.vendorId ||
        filters.pumpTypeId && filters.pumpTypeId !== r.pumpTypeId || filters.overdueOnly && !overdue(r)) return false;
    if (q && !r.matchedSerials?.length && ![r.planNo, r.docNo, r.modelCode, r.brandName, r.vendorName].some(matches)) return false;
    switch (filters.status) {
      case undefined: case "": case "ALL": return true;
      case "QC": case "QC_IN_PROGRESS": return qc(r.status);
      case "QA": case "QA_IN_PROGRESS": return qa(r.status);
      case "OVERDUE": return overdue(r);
      default: return filters.status === r.status;
    }
  });
  const offset = filters.offset ?? 0;
  return {
    reports: reports.slice(offset, offset + (filters.limit ?? reports.length)), total: reports.length,
    counts: { all: all.length, completed: all.filter(r => r.status === "COMPLETED").length,
      qaPending: all.filter(r => qa(r.status)).length, qcInProgress: all.filter(r => qc(r.status)).length,
      overdue: all.filter(overdue).length },
    options: {
      models: [...models.values()].map(({ id, code, brandName }) => ({ id, code, brandName })),
      vendors: [...vendors].map(([id, name]) => ({ id, name })),
      pumpTypes: pumps.map((name, index) => ({ id: index + 1, name })),
    },
  };
}

export function save(id: number, items: ValidatedDefectSummaryInput[]) {
  const d = demoPlan(id);
  if (!d) return { kind: "not_found" } as const;
  if (isReportLocked(d.plan.status)) return { kind: "locked", planNo: d.plan.planNo } as const;
  const summaries = d.demo.summaries.get(id) ?? new Map<number, ValidatedDefectSummaryInput>();
  for (const item of items) summaries.set(item.defectId, item);
  d.demo.summaries.set(id, summaries);
  return { kind: "saved", planNo: d.plan.planNo } as const;
}

export async function workflow(input: { planId: number; payload: ReportWorkflowPayload; actorName: string; actorId: string | null }): Promise<ReportWorkflowOutcome> {
  const { planId, payload, actorName } = input;
  const d = demoPlan(planId);
  if (!d) return { kind: "not_found" };
  const { plan, demo } = d;
  const { planNo, status: fromStatus } = plan;
  const { action } = payload;
  if (!isPlanStatusAllowedForAction(fromStatus, action)) {
    return { kind: "invalid_status", status: fromStatus, message: "สถานะแผนไม่รองรับการดำเนินการนี้" };
  }
  if (payload.action === "return_unit") {
    const unit = d.units.find(u => u.id === payload.unitInspectionId);
    if (!unit) return { kind: "unit_not_found" };
    if (unit.status !== "COMPLETED") return { kind: "unit_not_completed", status: unit.status };
    const now = new Date();
    const dueAt = addBusinessDays(now, payload.dueBusinessDays).toISOString();
    const order = d.orders.find(o => o.id === unit.workOrderId);
    if (!order) return { kind: "unit_not_found" };
    order.status = "IN_PROGRESS";
    unit.status = "IN_PROGRESS";
    const toStatus = unit.role === "QA" ? "QA_IN_PROGRESS" : "QC_IN_PROGRESS";
    demo.returns.set(unit.id, {
      reason: payload.reason, returnedBy: actorName, returnedById: input.actorId, returnedAt: now.toISOString(), dueAt,
      previousPlanStatus: fromStatus, revisionNo: (demo.returns.get(unit.id)?.revisionNo ?? 0) + 1,
    });
    d.transition(toStatus, actorName, payload.reason);
    await memoryInspections().saveDraft?.(unit.id, unit.inspectorId, {
      draft: { version: 2, answers: unit.answers ?? {}, checksByItem: {}, currentItemId: null, confirmedItemIds: [] },
      unitPhotos: unit.unitPhotos, updatedAt: now.toISOString(),
    });
    return { kind: "done", planId, planNo, action, fromStatus, toStatus, serialPump: unit.serialPump, dueAt };
  }
  if (action !== "reopen") {
    const pending = d.units.filter(u => u.status === "IN_PROGRESS" && demo.returns.has(u.id));
    if (pending.length) return { kind: "returns_pending", count: pending.length };
    if (d.pending.length) return { kind: "rework_pending", count: d.pending.length };
    const side = action === "qc_review" ? "QC" : "QA";
    const done = side === "QC" ? plan.qcDoneTotal : d.samples.length;
    const required = side === "QC" ? plan.qcRequired : d.aql?.qaRequired ?? 0;
    if (!required || done < required) return { kind: "quota_not_met", done, required, side };
  }
  const toStatus = action === "approve" ? "COMPLETED" : action === "qc_review" ? "QA_PENDING" : "REPORT_REVIEW";
  if (action === "qc_review") for (const order of d.orders) if (order.type === "QC") order.status = "CLOSED";
  d.transition(toStatus, actorName, payload.action === "reopen" ? payload.reason : payload.remarks);
  return { kind: "done", action, planId, planNo, fromStatus, toStatus };
}
