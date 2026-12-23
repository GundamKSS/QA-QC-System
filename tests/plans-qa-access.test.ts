import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPlanStore: vi.fn(),
  getInspectionStore: vi.fn(),
}));

vi.mock("@/lib/plans/runtime", () => ({ getPlanStore: mocks.getPlanStore }));
vi.mock("@/lib/inspections/runtime", () => ({ getInspectionStore: mocks.getInspectionStore }));

import { loadPlanDetail } from "@/lib/plans/detail";
import {
  isActiveQaWorkOrder,
  isQaOnlyPlanReader,
  isQaVisiblePlan,
} from "@/lib/plans/qa-access";
import { loadWorkOrderList } from "@/lib/plans/work-order-list";
import type { PlanStatus, WorkOrderStatus, WorkOrderType } from "@/lib/plans/rules";

const basePlan = (overrides: { status: PlanStatus; qaAcceptedAt?: Date | null }) => ({
  id: 7,
  planNo: "QP-2612-0007",
  status: overrides.status,
  qaAcceptedAt: overrides.qaAcceptedAt ?? null,
  waitingGoods: false,
  description: "Test pump",
  manufacturer: null,
  lotQty: 20,
  lotCalledTotal: 20,
  qcDoneTotal: 3,
  qcPercent: 10,
  qcRequired: 3,
  receiptDate: null,
  qcDeadline: "2027-03-01",
  remarks: null,
  productionWoNo: null,
  openedAt: new Date("2026-12-01T00:00:00.000Z"),
  openedBy: "QC Head",
  cancelledAt: null,
  cancelReason: null,
  responsibleQc: "QC Inspector",
  model: {
    id: 1,
    code: "XM-2525",
    fgCode: null,
    description: null,
    brandName: "PUMA",
    vendorId: 1,
    origin: "IMPORTED" as const,
    isActive: true,
    pumpType: "Piston",
    qcChecklist: null,
    qaChecklist: null,
  },
  doc: {
    id: 1,
    docType: "INVOICE" as const,
    docNo: "INV-007",
    docNoNormalized: "INV-007",
    origin: "IMPORTED" as const,
    department: null,
    vendorId: 1,
    vendorName: "Vendor",
    invoiceDate: "2026-12-01",
    docDate: null,
    expectedSkuCount: 1,
    qcDeadline: "2027-03-01",
    remarks: null,
    planCount: 1,
  },
});

const makeWorkOrder = (type: WorkOrderType, status: WorkOrderStatus, qtyDone: number) => ({
  id: `wo-${type}-${status}-${qtyDone}`,
  planId: 7,
  seq: 1,
  woNo: "QP-2612-0007-1",
  type,
  calledQty: 20,
  calledDate: "2026-12-01",
  qtyNeed: 3,
  qtyDone,
  status,
  remarks: null,
  cancelReason: null,
  assignees: [],
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("QA plan read access helpers", () => {
  it("identifies QA-only readers accurately", () => {
    expect(isQaOnlyPlanReader(["QA_HEAD"])).toBe(true);
    expect(isQaOnlyPlanReader(["QC_HEAD"])).toBe(false);
    expect(isQaOnlyPlanReader(["QA_HEAD", "QC_HEAD"])).toBe(false);
    expect(isQaOnlyPlanReader(["QA_HEAD", "ADMIN"])).toBe(false);
  });

  it("excludes cancelled and recalled zero-progress QA work orders", () => {
    expect(isActiveQaWorkOrder({ type: "QC", status: "IN_PROGRESS", qtyDone: 1 })).toBe(false);
    expect(isActiveQaWorkOrder({ type: "QA", status: "CANCELLED", qtyDone: 1 })).toBe(false);
    expect(isActiveQaWorkOrder({ type: "QA", status: "CLOSED", qtyDone: 0 })).toBe(false);
    expect(isActiveQaWorkOrder({ type: "QA", status: "IN_PROGRESS", qtyDone: 0 })).toBe(true);
    expect(isActiveQaWorkOrder({ type: "QA", status: "CLOSED", qtyDone: 2 })).toBe(true);
  });

  it("enforces consistent visibility before handoff, after handoff, on recall, and after QA acceptance", () => {
    for (const status of ["OPEN", "ASSIGNED", "QC_IN_PROGRESS", "QC_REVIEW", "CANCELLED"] as const) {
      expect(isQaVisiblePlan({ status }), status).toBe(false);
    }
    for (const status of ["QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW", "COMPLETED", "ON_HOLD", "QA_LOT_REJECTED"] as const) {
      expect(isQaVisiblePlan({ status }), status).toBe(true);
    }
    expect(isQaVisiblePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: new Date() })).toBe(true);
    expect(isQaVisiblePlan({ status: "QC_IN_PROGRESS", hasActiveQaWorkOrder: true })).toBe(true);
    expect(isQaVisiblePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: null, hasActiveQaWorkOrder: false })).toBe(false);
    expect(isQaVisiblePlan({ status: "QC_REVIEW", qaAcceptedAt: null, hasActiveQaWorkOrder: false })).toBe(false);
  });
});

describe("loadPlanDetail and loadWorkOrderList share the same QA scope", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getInspectionStore.mockReturnValue({
      getPlanInspectionSummary: vi.fn().mockResolvedValue({
        passCount: 3,
        reworkCount: 0,
        rejectCount: 0,
        inProgressCount: 0,
      }),
      getPendingReworks: vi.fn().mockResolvedValue([]),
      getInspectorProgress: vi.fn().mockResolvedValue(new Map()),
    });
  });

  it("forbids both detail and work-order list for pre-handoff QC_IN_PROGRESS and recalled plans", async () => {
    const scenarios = [
      {
        name: "never handed to QA",
        plan: basePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: null }),
        orders: [makeWorkOrder("QC", "IN_PROGRESS", 1)],
      },
      {
        name: "recalled from QA_PENDING back to QC_REVIEW",
        plan: basePlan({ status: "QC_REVIEW", qaAcceptedAt: null }),
        orders: [makeWorkOrder("QC", "SUBMITTED", 3), makeWorkOrder("QA", "CLOSED", 0)],
      },
      {
        name: "recalled then resumed in QC_IN_PROGRESS",
        plan: basePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: null }),
        orders: [makeWorkOrder("QC", "IN_PROGRESS", 3), makeWorkOrder("QA", "CLOSED", 0)],
      },
    ];

    for (const scenario of scenarios) {
      mocks.getPlanStore.mockReturnValue({
        getPlan: vi.fn().mockResolvedValue(scenario.plan),
        workOrdersOf: vi.fn().mockResolvedValue(scenario.orders),
        docPlans: vi.fn().mockResolvedValue([]),
        planHistory: vi.fn().mockResolvedValue([]),
        listOpenOptions: vi.fn().mockResolvedValue({ vendors: [] }),
        listInspectors: vi.fn().mockResolvedValue([]),
      });

      const detailResult = await loadPlanDetail(7, false, { restrictToQa: true });
      const woResult = await loadWorkOrderList(7, false, { restrictToQa: true });
      expect(detailResult.kind, scenario.name).toBe("forbidden");
      expect(woResult.kind, scenario.name).toBe("forbidden");
    }
  });

  it("allows both detail and work-order list when QC_IN_PROGRESS has qaAcceptedAt or an active QA work order, and in REPORT_REVIEW", async () => {
    const scenarios = [
      {
        name: "QC_IN_PROGRESS after QA accepted",
        plan: basePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: new Date("2026-12-10T01:00:00.000Z") }),
        orders: [makeWorkOrder("QC", "IN_PROGRESS", 3)],
      },
      {
        name: "QC_IN_PROGRESS with active QA work order",
        plan: basePlan({ status: "QC_IN_PROGRESS", qaAcceptedAt: null }),
        orders: [makeWorkOrder("QC", "IN_PROGRESS", 3), makeWorkOrder("QA", "IN_PROGRESS", 0)],
      },
      {
        name: "REPORT_REVIEW",
        plan: basePlan({ status: "REPORT_REVIEW", qaAcceptedAt: new Date("2026-12-10T01:00:00.000Z") }),
        orders: [makeWorkOrder("QC", "CLOSED", 3), makeWorkOrder("QA", "CLOSED", 3)],
      },
    ];

    for (const scenario of scenarios) {
      mocks.getPlanStore.mockReturnValue({
        getPlan: vi.fn().mockResolvedValue(scenario.plan),
        workOrdersOf: vi.fn().mockResolvedValue(scenario.orders),
        docPlans: vi.fn().mockResolvedValue([]),
        planHistory: vi.fn().mockResolvedValue([]),
        listOpenOptions: vi.fn().mockResolvedValue({ vendors: [] }),
        listInspectors: vi.fn().mockResolvedValue([]),
      });

      const detailResult = await loadPlanDetail(7, false, { restrictToQa: true });
      const woResult = await loadWorkOrderList(7, false, { restrictToQa: true });
      expect(detailResult.kind, scenario.name).toBe("loaded");
      expect(woResult.kind, scenario.name).toBe("loaded");
    }
  });
});
