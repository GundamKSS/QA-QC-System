import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { JobsView } from "@/components/jobs/JobsView";
import { thaiToday } from "@/lib/plans/rules";

const readJobs = vi.hoisted(() => vi.fn());
vi.mock("@/components/jobs/useJobsData", () => ({ useJobsData: readJobs }));
vi.mock("@/components/inspections/StartInspectionModal", () => ({ StartInspectionModal: () => null }));
vi.mock("@/components/shell/DynamicIslandProvider", () => ({
  PageIsland: () => null,
  useDynamicIslandActions: () => ({}),
}));

function renderJob(status: string, qtyDone: number, reworkPending = 0) {
  const job = {
    id: "sample", woNo: "QP-2612-0004-1", calledDate: thaiToday(new Date()), type: "QC",
    calledQty: 4, qtyNeed: 3, qtyDone, status, reworkCount: reworkPending,
    assignees: [
      { userId: "1", name: "QC", targetQty: 2, doneQty: qtyDone === 4 ? 2 : 1, reworkPending },
      { userId: "2", name: "QC 2", targetQty: 2, doneQty: Math.min(2, qtyDone - 1) },
    ],
  };
  readJobs.mockReturnValue({ data: { me: "1", view: "mine", jobs: [job] } });
  return renderToStaticMarkup(createElement(JobsView, { view: "mine", isHead: false, notification: null }));
}

it.each(["SUBMITTED", "IN_PROGRESS"])("lets the assigned inspector continue from 1/2 when the team has reached 3/3 (%s)", (status) => {
  const html = renderJob(status, 3);
  expect(html).toContain("ตรวจแล้ว 1 / 2 ตัว");
  expect(html).toContain("ตรวจต่อ (เครื่องที่ 2/2)");
  expect(html).not.toContain("ตรวจครบตามยอดทั้งใบงานแล้ว");
});

it("shows four completed inspections against the original target of three", () => {
  expect(renderJob("SUBMITTED", 4)).toContain("ตรวจแล้ว 4 เครื่อง · Need 3");
});

it("does not offer to continue an inspection on a closed order", () => {
  const html = renderJob("CLOSED", 3);
  expect(html).toContain("ใบงานตรวจครบ 3/3 เครื่อง");
  expect(html).not.toContain("ตรวจต่อ (เครื่องที่");
  expect(html).not.toContain("ตรวจเพิ่ม");
});

it("shows actual contributions on a closed order in the head's team view", () => {
  const job = {
    id: "sample", woNo: "QP-2612-0004-1", calledDate: thaiToday(new Date()), type: "QC",
    calledQty: 4, qtyNeed: 3, qtyDone: 3, status: "CLOSED", reworkCount: 0,
    assignees: [2, 1].map((doneQty, index) => ({
      userId: String(index), name: `QC ${index}`, targetQty: 2, doneQty,
    })),
  };
  readJobs.mockReturnValue({ data: { me: "head", view: "all", jobs: [job] } });
  const html = renderToStaticMarkup(createElement(JobsView, { view: "all", isHead: true, notification: null }));
  expect(html).toContain("ปิดแล้ว");
  expect(html).toContain("ตรวจแล้ว 2 ตัว");
  expect(html).toContain("ตรวจแล้ว 1 ตัว");
  expect(html).not.toContain("1/2 ตัว");
  expect(html).not.toContain("width:50%");
});

it("keeps the personal target while work remains", () => {
  expect(renderJob("IN_PROGRESS", 2)).toContain("1 / 2 ตัว");
});

it("keeps rework visible even when the team met Need", () => {
  const html = renderJob("IN_PROGRESS", 3, 1);
  expect(html).toContain("Rework ค้าง 1 เครื่อง");
  expect(html).not.toContain("ตรวจต่อ (เครื่องที่");
});

it("stops offering extra QC inspections at the called quantity", () => {
  expect(renderJob("SUBMITTED", 4)).not.toContain("ตรวจเพิ่ม");
});

function renderRecall(recalledFromQa: boolean, qtyDone = 3, status = "SUBMITTED", draft = false, otherActive = 0) {
  const job = {
    id: "recall", woNo: "QP-2612-0004-1", calledDate: thaiToday(new Date()), type: "QC",
    calledQty: 4, qtyNeed: 3, qtyDone, status, reworkCount: 0, recalledFromQa,
    assignees: [
      { userId: "1", name: "QC", doneQty: qtyDone - 1, drafts: draft ? [{ inspectionId: "4", serialPump: "SN4" }] : [] },
      { userId: "2", name: "QC 2", doneQty: 1, inProgressQty: otherActive },
    ],
  };
  readJobs.mockReturnValue({ data: { me: "1", view: "mine", jobs: [job] } });
  return renderToStaticMarkup(createElement(JobsView, { view: "mine", isHead: false, notification: null }));
}

it("moves recalled 3/3 QC work into todo with an extra inspection button", () => {
  const html = renderRecall(true);
  expect(html).toContain("งานที่ต้องทำ (1)");
  expect(html).toContain("ดึงกลับมาตรวจเพิ่ม");
  expect(html).toContain("ตรวจเพิ่ม (เหลือ 1 เครื่อง)");
  expect(html).not.toContain("งานที่เสร็จแล้ว (1)");
  expect(renderRecall(false)).toContain("งานที่เสร็จแล้ว (1)");
});

it("shows the other inspector instead of the last slot until they release or finish it", () => {
  const busy = renderRecall(true, 3, "IN_PROGRESS", false, 1);
  expect(busy).toContain("QC 2 กำลังตรวจเครื่องที่ 4");
  expect(busy).not.toContain("ตรวจเพิ่ม");
  expect(busy).not.toContain("ตรวจต่อเครื่องที่ค้างอยู่");
  expect(renderRecall(true, 3, "IN_PROGRESS")).toContain("ตรวจเพิ่ม (เหลือ 1 เครื่อง)");
  expect(renderRecall(true, 4)).toContain("งานที่เสร็จแล้ว (1)");
});

it("keeps drafts in progress and removes the recall prompt after completion or handoff", () => {
  const draft = renderRecall(true, 3, "IN_PROGRESS", true);
  expect(draft).toContain("ตรวจต่อเครื่องที่ค้างอยู่ (SN4)");
  expect(draft).not.toContain("งานที่ต้องทำ (1)");
  for (const html of [renderRecall(true, 4), renderRecall(false, 3, "CLOSED")]) {
    expect(html).toContain("งานที่เสร็จแล้ว (1)");
    expect(html).not.toContain("ตรวจเพิ่ม");
  }
});

it("shows the team roster only on the QC head's all jobs view", () => {
  const inspectors = [{ id: "2", name: "Idle inspector", code: "F002", openWorkOrders: 0 }];
  readJobs.mockReturnValue({ data: { me: "head", view: "all", jobs: [], inspectors } });
  const render = (isHead: boolean, side: "QC" | "QA") =>
    renderToStaticMarkup(createElement(JobsView, { view: "all", isHead, side, notification: null }));
  expect(render(true, "QC")).toContain("Idle inspector");
  expect(render(true, "QA")).not.toContain("Idle inspector");
  expect(render(false, "QC")).not.toContain("Idle inspector");
});
