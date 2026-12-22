import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isDemoMode } from "@/lib/db/config";
import { getInspectionStore } from "@/lib/inspections/runtime";
import { getPlanStore } from "@/lib/plans/runtime";
import { openPlan, submitPlanToQa } from "@/lib/plans/service";
import { openWorkOrder } from "@/lib/plans/work-orders";
import { acceptQaPlan, assignQaInspectors, confirmQaPlan, loadQaQueueData, returnQaUnitToQc, updatePlanAndModelAql } from "@/lib/qa/queue";
import { loadInspectionReport, loadReportsList, savePlanDefectSummaries } from "@/lib/reports/inspection-report";
import { loadReportEmailSizeEstimates } from "@/lib/reports/email-estimate";
import { executeReportWorkflow } from "@/lib/reports/workflow";

beforeEach(() => {
  vi.stubEnv("QCHECK_AUTH", "mock");
  vi.stubEnv("DB_SERVER", "");
});
afterEach(() => { vi.unstubAllEnvs(); });

const qc = "u-qc-1001";
const qa = "u-qa-2002";
const head = { actorId: "u-qa-2001", actorName: "QA Head" };

async function prepare(docNo: string) {
  const store = getPlanStore();
  const inspections = getInspectionStore();
  const actor = { actorId: "u-admin-0001", now: new Date("2026-10-21T03:00:00Z") };
  const opened = await openPlan(store, {
    docType: "INVOICE", docNo, vendorId: 1, modelId: 1, lotQty: 10, invoiceDate: "2026-10-01", expectedSkuCount: 1,
  }, actor);
  if (opened.kind !== "opened") throw new Error(opened.kind);
  const { planId } = opened;
  const order = await openWorkOrder(store, {
    planId, calledQty: 10, calledDate: "2026-10-21", assignees: [qc], remarks: null,
  }, actor);
  if (order.kind !== "opened") throw new Error(order.kind);
  async function inspect(workOrderId: string, role: "QC" | "QA", n: number, fail = false) {
    const input = {
      planId, workOrderId, role, inspectorId: role === "QA" ? qa : qc, inspectorName: role,
      serialPump: docNo + "-" + n, serialEntryMode: "MANUAL" as const, entryMode: "LIVE" as const,
    };
    const claim = await inspections.claimUnit(input);
    if (claim.kind !== "claimed") throw new Error(claim.kind);
    const inspectionId = claim.inspection.id;
    const saved = await inspections.submitResult({
      ...input, inspectionId, result: fail ? "NOT_PASSED" : "PASS", action: fail ? "REJECT" : null,
      suggestedAction: null, answers: { 1: { status: fail ? "FAIL" : "NORMAL" } },
    });
    expect(saved.kind).toBe("saved");
    return inspectionId;
  }
  for (let i = 1; i <= 3; i++) await inspect(order.id, "QC", i);
  expect((await submitPlanToQa(store, inspections, { planId }, actor)).kind).toBe("submitted");
  const context = { planId, ...head, remarks: null };
  expect((await loadQaQueueData()).queue.find(p => p.id === planId)?.qaPending).toBe(true);
  expect(await updatePlanAndModelAql({ ...context, aqlLevel: "NORMAL", saveAsModelDefault: false })).toMatchObject({ qaRequired: 3 });
  expect((await acceptQaPlan(context)).kind).toBe("accepted");
  const assign = (targetQty: number) => assignQaInspectors({ ...context, assignees: [{ userId: qa, targetQty }] });
  expect((await assign(2)).kind).toBe("invalid_assignees");
  const assigned = await assign(3);
  if (assigned.kind !== "assigned") throw new Error(assigned.kind);
  expect((await loadQaQueueData({ me: qc, isHead: false })).queue).toHaveLength(0);
  expect((await loadQaQueueData({ me: qa, isHead: false })).queue.some(p => p.id === planId)).toBe(true);
  expect((await confirmQaPlan(context)).kind).toBe("quota_not_met");
  return { context, inspections, check: (n: number, fail = false) => inspect(assigned.qaWorkOrderId, "QA", n, fail) };
}

it("uses the same mock plan for QA, serial search, sign-off and report review", async () => {
  const { context, check } = await prepare("INV-DEMO-A");
  const { planId } = context;
  for (let i = 1; i <= 3; i++) await check(i);
  expect((await confirmQaPlan(context)).kind).toBe("confirmed");
  expect((await loadReportsList({ q: "INV-DEMO-A-1" })).reports.map(r => r.id)).toEqual([planId]);
  expect(await loadInspectionReport(planId, true)).toMatchObject({
    qcSummary: { totalInspected: 3 }, qaSummary: { totalSampled: 3 },
  });
  expect(await loadReportEmailSizeEstimates([planId, planId])).toMatchObject([{ planId, unitCount: 6 }]);
  expect((await savePlanDefectSummaries(planId, [], head.actorId)).kind).toBe("locked");
  expect(await executeReportWorkflow({ ...context, payload: { action: "reopen", reason: "ตรวจสอบข้อมูล" } }))
    .toMatchObject({ toStatus: "REPORT_REVIEW" });
  expect(await executeReportWorkflow({ ...context, payload: { action: "approve", remarks: null } }))
    .toMatchObject({ toStatus: "COMPLETED" });
});

it("routes QA failures back to QC without counting the repair as another sample", async () => {
  const { context, check, inspections } = await prepare("INV-DEMO-B");
  const inspectionId = await check(1, true);
  await check(2);
  await check(3);
  expect((await returnQaUnitToQc({ inspectionId, ...head })).kind).toBe("returned");
  expect((await confirmQaPlan(context)).kind).toBe("rework_pending");
  expect((await inspections.getPendingReworks(qc)).map(item => item.id)).toContain(inspectionId);
  expect(await inspections.getPendingReworks(qa)).toHaveLength(0);
  const fix = { parentInspectionId: inspectionId, answers: { 1: { status: "NORMAL" as const } } };
  expect((await inspections.submitRework(fix, qc)).kind).toBe("saved");
  expect((await inspections.submitRework(fix, qc)).kind).toBe("not_found");
  expect(await confirmQaPlan(context)).toMatchObject({ kind: "confirmed", qaDoneTotal: 3 });
  expect(await loadInspectionReport(context.planId)).toMatchObject({ qaSummary: { totalSampled: 3 } });
});

it("keeps the SQL path when configured, including with mock login", () => {
  vi.stubEnv("DB_SERVER", "configured");
  expect(isDemoMode()).toBe(false);
});
