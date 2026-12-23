import { describe, expect, it } from "vitest";
import { cancelPlan, openPlan } from "@/lib/plans/service";
import { createMemoryPlanStore, DEMO_MASTER } from "@/lib/plans/store";
import { cancelWorkOrder, openWorkOrder, parseAssignees, parseCount, setWorkOrderAssignees, workOrderErrorMessage } from "@/lib/plans/work-orders";

const NOW = new Date("2026-10-20T03:00:00Z"); // 10:00 on 20 Oct 2026 in Bangkok
const actor = { actorId: "7", now: NOW };
const INSPECTORS = [
  { id: "11", code: "TRW1001", name: "สมชาย ใจดี", isActive: true },
  { id: "12", code: "TRW9001", name: "ปรีชา ทองดี", isActive: true },
  { id: "13", code: "PUMA3001", name: "อนุชา แก้วมณี", isActive: true },
];

/** Lot 500 at 10% → QC 50 (the example the user confirmed in Meetings C and D). */
async function lot500() {
  const store = createMemoryPlanStore({ ...DEMO_MASTER, inspectors: INSPECTORS });
  await openPlan(store, { docType: "INVOICE", docNo: "INV-A", vendorId: 1, modelId: 1, lotQty: 500, invoiceDate: "2026-10-01", expectedSkuCount: 1 }, actor);
  return store;
}
const callIn = (calledQty: number | null, over: Partial<Parameters<typeof openWorkOrder>[1]> = {}) => ({
  planId: 1, calledQty, calledDate: "2026-10-20", assignees: ["11", "12"], remarks: null, ...over,
});
/** Serials SN<from>…SN<from+count-1>, the units an inspector submits. */
const units = (from: number, count: number) => Array.from({ length: count }, (_, index) => `SN${String(from + index).padStart(3, "0")}`);
const on = (calledDate: string) => ({ calledDate });

describe("openWorkOrder (FR-JOB-00/01, BR-02)", () => {
  it("follows the lot-500 example: Need 50 whatever is called, then 50 − True, then เรียกเข้าแก้ไข 0", async () => {
    const store = await lot500();
    expect(await openWorkOrder(store, callIn(49, on("2026-10-18")), actor)).toEqual({ kind: "invalid", errors: { calledQty: "below_need" }, remaining: 500, minimum: 50 });
    const first = await openWorkOrder(store, callIn(200, on("2026-10-18")), actor);
    expect(first).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-1", type: "QC", need: 50, assigneeIds: ["11", "12"] });
    if (first.kind === "opened") expect(store.recordQcDone(first.id, units(1, 30))).toBe(30);

    // Call-in #2 (user 11 Nov 2026): call-in starts at any amount, no longer blocked by below_need
    const second = await openWorkOrder(store, callIn(100, on("2026-10-19")), actor);
    expect(second).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-2", type: "QC", need: 20 });
    // SN001 was already inspected on -1: it doesn't count twice (docs/17 §1.3).
    if (second.kind === "opened") expect(store.recordQcDone(second.id, ["sn 001", ...units(31, 20)])).toBe(20);

    expect(await openWorkOrder(store, callIn(200), actor)).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-3", type: "CALLIN_FIX", need: 0 });
    expect(await store.getPlan(1)).toMatchObject({ lotCalledTotal: 500, qcDoneTotal: 50 });
    expect((await store.workOrdersOf(1)).map((wo) => [wo.woNo, wo.status, wo.qtyDone])).toEqual([
      ["QP-2610-0001-1", "IN_PROGRESS", 30], ["QP-2610-0001-2", "IN_PROGRESS", 20], ["QP-2610-0001-3", "IN_PROGRESS", 0],
    ]);
    expect(await openWorkOrder(store, callIn(1, on("2026-10-17")), actor)).toEqual({ kind: "invalid", errors: { calledQty: "lot_fully_called" }, remaining: 0, minimum: 0 });
  });

  it("allows any number of work orders per plan on one call-in date, and a call-in planned for a future date (user 11 Nov 2026)", async () => {
    const store = await lot500();
    expect(await openWorkOrder(store, callIn(100), actor)).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-1" });
    expect(await openWorkOrder(store, callIn(100), actor)).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-2" });
    expect(await openWorkOrder(store, callIn(100, { calledDate: "2026-12-31" }), actor)).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-3" });
  });

  it("allows any calledQty on work order #2 onwards (user 11 Nov 2026)", async () => {
    const store = await lot500();
    await openWorkOrder(store, callIn(200, on("2026-10-18")), actor);
    // WO 2 can call in even 5 units (< 20 remaining need) without below_need error
    const wo2 = await openWorkOrder(store, callIn(5, on("2026-10-19")), actor);
    expect(wo2).toMatchObject({ kind: "opened", woNo: "QP-2610-0001-2", type: "QC", need: 5 });
  });

  it("marks untouched work orders ไม่สำเร็จ once 10% is inspected and the whole lot is called (docs/17 §1.5)", async () => {
    const store = await lot500();
    const idle = await openWorkOrder(store, callIn(200, on("2026-10-18")), actor);
    const worked = await openWorkOrder(store, callIn(200, on("2026-10-19")), actor);
    if (idle.kind !== "opened" || worked.kind !== "opened") throw new Error("not opened");
    // Nothing inspected on -1, so -2 still needs the whole 50.
    expect(worked.need).toBe(50);
    store.recordQcDone(worked.id, units(1, 50));
    // 10% reached but 100 not called yet: -1 stays open.
    expect((await store.getWorkOrder(idle.id))?.status).toBe("IN_PROGRESS");

    expect(await openWorkOrder(store, callIn(100), actor)).toMatchObject({ type: "CALLIN_FIX", need: 0 });
    expect((await store.workOrdersOf(1)).map((wo) => [wo.woNo, wo.status])).toEqual([
      ["QP-2610-0001-1", "FAILED"], ["QP-2610-0001-2", "IN_PROGRESS"], ["QP-2610-0001-3", "IN_PROGRESS"],
    ]);
    // History only: out of the counts, the workload and the active jobs.
    expect(await store.getPlan(1)).toMatchObject({ qcDoneTotal: 50, lotCalledTotal: 500 });
    expect((await store.jobs("11", { activeOnly: true })).map((job) => job.woNo)).toEqual(["QP-2610-0001-2", "QP-2610-0001-3"]);
    expect((await store.listInspectors()).find((person) => person.id === "11")?.openWorkOrders).toBe(2);
    expect(await cancelWorkOrder(store, { workOrderId: idle.id, reason: "x" }, actor)).toEqual({ kind: "locked", block: "status" });
  }, 15_000);

  it("settles when the last inspection, not the last call-in, completes the lot", async () => {
    const store = await lot500();
    const idle = await openWorkOrder(store, callIn(300, on("2026-10-18")), actor);
    const worked = await openWorkOrder(store, callIn(200, on("2026-10-19")), actor);
    if (idle.kind !== "opened" || worked.kind !== "opened") throw new Error("not opened");
    store.recordQcDone(worked.id, units(1, 49));
    expect((await store.getWorkOrder(idle.id))?.status).toBe("IN_PROGRESS");
    store.recordQcDone(worked.id, units(50, 1));
    expect((await store.getWorkOrder(idle.id))?.status).toBe("FAILED");
  });

  it("moves the plan OPEN → ASSIGNED once, sets the main QC and shows the work order in both people's jobs", async () => {
    const store = await lot500();
    await openWorkOrder(store, callIn(200, { assignees: ["12", "11", "13"], calledDate: "2026-10-19" }), actor);
    await openWorkOrder(store, callIn(50), actor);
    expect(await store.getPlan(1)).toMatchObject({ status: "ASSIGNED", responsibleQc: "ปรีชา ทองดี", lotCalledTotal: 250 });
    expect((await store.planHistory(1)).map((entry) => entry.to)).toEqual(["OPEN", "ASSIGNED"]);
    expect((await store.jobs("13")).map((job) => job.woNo)).toEqual(["QP-2610-0001-1"]);
    expect((await store.jobs("11")).map((job) => job.woNo)).toEqual(["QP-2610-0001-1", "QP-2610-0001-2"]);
    expect((await store.jobs(null))[0]).toMatchObject({ planNo: "QP-2610-0001", modelCode: "XM2525", docNo: "INV-A", vendorName: "Zhejiang Hongyou" });
    expect((await store.workOrdersOf(1))[0].assignees.map((person) => [person.slot, person.name])).toEqual([[1, "ปรีชา ทองดี"], [2, "สมชาย ใจดี"], [3, "อนุชา แก้วมณี"]]);
    // By name (ปรีชา, สมชาย, อนุชา) with the work orders each still holds.
    expect((await store.listInspectors()).map((person) => [person.code, person.openWorkOrders])).toEqual([["TRW9001", 2], ["TRW1001", 2], ["PUMA3001", 1]]);
  });

  it("checks the form before touching the plan", async () => {
    const store = await lot500();
    expect(await openWorkOrder(store, callIn(null, { calledDate: "", assignees: [] }), actor)).toEqual({
      kind: "invalid", errors: { calledQty: "required", calledDate: "required", assignees: "first_required" },
    });
    expect(await openWorkOrder(store, callIn(Number.NaN, { calledDate: "2026-10-21", assignees: ["11", "11"] }), actor)).toEqual({
      kind: "invalid", errors: { calledQty: "invalid_qty", assignees: "duplicate" },
    });
    expect(await openWorkOrder(store, callIn(50, { assignees: Array.from({ length: 51 }, (_, i) => String(i + 1)) }), actor)).toMatchObject({ errors: { assignees: "too_many" } });
    expect(await openWorkOrder(store, callIn(501), actor)).toEqual({ kind: "invalid", errors: { calledQty: "exceeds_remaining" }, remaining: 500, minimum: 50 });
    // Back-dating is allowed (W3).
    expect(await openWorkOrder(store, callIn(50, { calledDate: "2026-09-01" }), actor)).toMatchObject({ kind: "opened" });
  });

  it("supports per-person allocation (จ่ายงานรายคน: e.g. 20, 20, 10 = 50) and validates sum", async () => {
    const store = await lot500();

    // Mismatched sum is rejected
    expect(
      await openWorkOrder(
        store,
        callIn(50, { assignees: ["11", "12", "13"], assigneeTargets: [20, 20, 5] }),
        actor,
      ),
    ).toEqual({
      kind: "invalid",
      errors: { assignees: "target_qty_mismatch" },
    });

    // Matching sum is accepted and saves targetQty
    const opened = await openWorkOrder(
      store,
      callIn(50, {
        assignees: ["11", "12", "13"],
        assigneeTargets: [20, 20, 10],
      }),
      actor,
    );
    expect(opened).toMatchObject({ kind: "opened" });
    if (opened.kind !== "opened") throw new Error("not opened");

    const saved = await store.getWorkOrder(opened.id);
    expect(saved?.assignees.map((a) => ({ id: a.userId, target: a.targetQty }))).toEqual([
      { id: "11", target: 20 },
      { id: "12", target: 20 },
      { id: "13", target: 10 },
    ]);
  });

  it("refuses people who are no longer active QC Inspectors, and closed or missing plans", async () => {
    const store = await lot500();
    store.setInspectorActive("12", false);
    expect(await openWorkOrder(store, callIn(50), actor)).toEqual({ kind: "invalid", errors: { assignees: "unavailable" }, unavailable: ["12"] });
    expect(await openWorkOrder(store, callIn(50, { assignees: ["11", "99"] }), actor)).toMatchObject({ unavailable: ["99"] });
    expect(await openWorkOrder(store, callIn(50, { planId: 9 }), actor)).toEqual({ kind: "plan_not_found" });
    await cancelPlan(store, { planId: 1, reason: "ทดสอบ", isHead: true }, actor);
    expect(await openWorkOrder(store, callIn(50, { assignees: ["11", "13"] }), actor)).toEqual({ kind: "plan_closed" });
  });
});

describe("assignees and cancel (W4)", () => {
  it("allows 1 QC inspector for any calledQty (single unit or larger call-in)", async () => {
    const store = await lot500();
    // WO #1 calls 50 units: 1 inspector is accepted
    const largerWo = await openWorkOrder(store, callIn(50, { assignees: ["11"] }), actor);
    expect(largerWo).toMatchObject({ kind: "opened", type: "QC", need: 50, assigneeIds: ["11"] });

    // WO #2 calls 1 unit: 1 inspector is accepted!
    const singleWo = await openWorkOrder(store, callIn(1, { assignees: ["11"] }), actor);
    expect(singleWo).toMatchObject({ kind: "opened", type: "QC", need: 1, assigneeIds: ["11"] });
    if (singleWo.kind !== "opened") throw new Error("singleWo not opened");

    // Editing assignees on the 1-unit work order also accepts 1 inspector!
    expect(await setWorkOrderAssignees(store, { workOrderId: singleWo.id, assignees: ["13"] }, actor)).toEqual({
      kind: "saved",
      planId: 1,
      woNo: singleWo.woNo,
      before: ["11"],
    });
  });

  it("changes people while open, requiring at least 1 inspector", async () => {
    const store = await lot500();
    const opened = await openWorkOrder(store, callIn(100), actor);
    if (opened.kind !== "opened") throw new Error("not opened");
    expect(await setWorkOrderAssignees(store, { workOrderId: opened.id, assignees: [] }, actor)).toEqual({ kind: "invalid", error: "first_required" });
    expect(await setWorkOrderAssignees(store, { workOrderId: opened.id, assignees: ["13"] }, actor)).toEqual({
      kind: "saved", planId: 1, woNo: "QP-2610-0001-1", before: ["11", "12"],
    });
    expect(await setWorkOrderAssignees(store, { workOrderId: opened.id, assignees: ["13", "11"] }, actor)).toEqual({
      kind: "saved", planId: 1, woNo: "QP-2610-0001-1", before: ["13"],
    });
    expect((await store.getWorkOrder(opened.id))?.assignees.map((person) => person.userId)).toEqual(["13", "11"]);
    expect(await setWorkOrderAssignees(store, { workOrderId: "nope", assignees: ["13", "11"] }, actor)).toEqual({ kind: "not_found" });
  });

  it("cancels with a reason, returns the quantity to the lot and reopens the plan when none is left", async () => {
    const store = await lot500();
    const opened = await openWorkOrder(store, callIn(200), actor);
    if (opened.kind !== "opened") throw new Error("not opened");
    expect(await cancelWorkOrder(store, { workOrderId: opened.id, reason: " " }, actor)).toEqual({ kind: "reason_required" });
    expect(await cancelWorkOrder(store, { workOrderId: opened.id, reason: "กรอกจำนวนผิด" }, actor)).toEqual({
      kind: "cancelled", planId: 1, woNo: "QP-2610-0001-1", calledQty: 200,
    });
    expect(await store.getPlan(1)).toMatchObject({ status: "OPEN", lotCalledTotal: 0 });
    expect((await store.planHistory(1)).at(-1)).toMatchObject({ from: "ASSIGNED", to: "OPEN", reason: "กรอกจำนวนผิด" });
    expect(await store.jobs(null)).toEqual([]);
    // The number isn't reused: the next call-in is -2.
    expect(await openWorkOrder(store, callIn(150), actor)).toMatchObject({ woNo: "QP-2610-0001-2", need: 50 });
  });

  it("won't cancel or edit once results exist or the work order is closed", async () => {
    const store = await lot500();
    const opened = await openWorkOrder(store, callIn(200), actor);
    if (opened.kind !== "opened") throw new Error("not opened");
    store.recordQcDone(opened.id, units(1, 3));
    expect(await cancelWorkOrder(store, { workOrderId: opened.id, reason: "x" }, actor)).toEqual({ kind: "locked", block: "has_results" });
    await cancelPlan(store, { planId: 1, reason: "ยกเลิกแผน", isHead: true }, actor);
    expect((await store.getWorkOrder(opened.id))?.status).toBe("CANCELLED");
    expect(await setWorkOrderAssignees(store, { workOrderId: opened.id, assignees: ["11", "13"] }, actor)).toEqual({ kind: "locked" });
  });
});

describe("form helpers", () => {
  it("reads the five slots and counts", () => {
    const form = new Map([["assignee1", " 11 "], ["assignee2", "12"], ["assignee3", ""]]);
    expect(parseAssignees((key) => form.get(key) ?? null)).toEqual(["11", "12", null, null, null]);
    expect([parseCount("1,200"), parseCount(""), parseCount("2.5")]).toEqual([1200, null, Number.NaN]);
    expect(workOrderErrorMessage("calledQty", "exceeds_remaining", { remaining: 1300 })).toBe("เรียกได้ไม่เกิน 1,300 (คงเหลือของล็อต)");
    expect(workOrderErrorMessage("calledQty", "below_need", { minimum: 50 })).toBe("ต้องเรียกเข้าอย่างน้อย 50 (Need)");
    expect(workOrderErrorMessage("calledDate", "same_day", { sameDayWoNo: "QP-2610-0001-1" })).toContain("QP-2610-0001-1");
    expect(workOrderErrorMessage("assignees", "unavailable", { names: ["ปรีชา"] })).toContain("ปรีชา");
  });
});

it("keeps the original assignment date when an inspector changes slots", async () => {
  const store = await lot500();
  const opened = await openWorkOrder(store, callIn(100), actor);
  if (opened.kind !== "opened") throw new Error("not opened");
  const before = await store.getWorkOrder(opened.id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await setWorkOrderAssignees(store, { workOrderId: opened.id, assignees: ["13", "11"] }, actor);
  const after = await store.getWorkOrder(opened.id);
  expect(after?.assignees[1].assignedAt).toBe(before?.assignees[0].assignedAt);
  expect(after?.assignees[0].assignedAt).not.toBe(before?.assignees[0].assignedAt);
});
