import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { InspectionsTab } from "@/components/plans/InspectionsTab";
import { WorkOrdersTab } from "@/components/plans/WorkOrdersTab";
import type { PlanView } from "@/lib/plans/detail";

const { read, list } = vi.hoisted(() => ({ read: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ useApiRead: read }));
vi.mock("@/components/plans/useWorkOrderList", () => ({ useWorkOrderList: list }));
vi.mock("@/components/plans/WorkOrderActions", () => ({}));

it("counts three completed inspections across four rounds and hides obsolete rework actions", () => {
  const pass = { status: "COMPLETED", role: "QC", result: "PASS", roundNo: 1, failedItemCount: 0 };
  read.mockReturnValue({ data: {
    inspections: [
      { ...pass, id: "1", serialPump: "A" },
      { ...pass, id: "2", serialPump: "B", result: "NOT_PASSED", failureDecision: "REWORK", hasChildInspection: true },
      { ...pass, id: "3", serialPump: "B", roundNo: 2, defectNames: "previous defect" },
      { ...pass, id: "4", serialPump: "C" },
    ],
    summary: { passCount: 3, reworkCount: 0, rejectCount: 0 },
  } });
  const html = renderToStaticMarkup(createElement(InspectionsTab, { planId: 4, canCorrect: true }));
  expect(html).toMatch(/ตรวจเสร็จแล้ว \(ผลล่าสุด\)<\/p><p[^>]*>3<\/p>/);
  expect(html).toContain("ทุกครั้งที่ตรวจ (4)");
  expect(html).toContain("ผ่านหลัง Rework");
  expect(html).toMatch(/Rework ค้างอยู่<\/span><span[^>]*>0<\/span>/);
  expect(html).not.toContain("/inspections/2/");
  expect(html).not.toContain("previous defect");
});

it("keeps pending and ongoing reworks visible while offering a new check only for pending work", () => {
  const pending = { role: "QC", status: "COMPLETED", result: "NOT_PASSED", failureDecision: "REWORK", roundNo: 1 };
  read.mockReturnValue({ data: {
    inspections: [
      { ...pending, id: "waiting", serialPump: "A" },
      { ...pending, id: "old", serialPump: "B", hasChildInspection: true },
      { id: "active", role: "QC", serialPump: "B", roundNo: 2, status: "IN_PROGRESS" },
      { id: "new", role: "QC", serialPump: "C", roundNo: 1, status: "IN_PROGRESS" },
    ],
    summary: { passCount: 0, reworkCount: 1, rejectCount: 0 },
  } });
  const html = renderToStaticMarkup(createElement(InspectionsTab, { planId: 4, canCorrect: true }));
  expect(html).toMatch(/Rework ค้างอยู่<\/span><span[^>]*>2<\/span>/);
  expect(html).toContain("กำลัง Rework");
  expect(html).toContain("/inspections/waiting/rework");
  expect(html).not.toContain("/inspections/old/");
  expect(html).not.toContain("/inspections/active/rework");
});

it("shows actual contributions when the sampling quota is met and QA awaits acceptance", () => {
  const order = { calledQty: 4, qtyDone: 3, qtyNeed: 3, seq: 1, reworkCount: 0 };
  list.mockReturnValue({ data: { inspectors: [], workOrders: [
    { ...order, id: "qc", type: "QC", status: "CLOSED", assignees: [2, 1].map((doneQty, index) => ({
      userId: String(index), slot: index + 1, doneQty, targetQty: 2, reworkPending: 0,
    })) },
    { ...order, id: "qa", type: "QA", status: "IN_PROGRESS", qtyDone: 0, qtyNeed: 2, assignees: [] },
  ] } });
  const plan = { id: 4, status: "QA_PENDING", lotQty: 4, lotCalledTotal: 4, qcDoneTotal: 3, qcRequired: 3 } as PlanView;
  const html = renderToStaticMarkup(createElement(WorkOrdersTab, { plan, canManage: false, opened: "" }));
  expect(html).toContain("ตรวจแล้ว 1 ตัว");
  expect(html).toContain("ตรวจแล้ว 2 ตัว");
  expect(html).not.toContain("1/2 ตัว");
  expect(html).toContain("รอ QA รับงาน");
});
