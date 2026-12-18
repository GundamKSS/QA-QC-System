import { expect, it } from "vitest";
import { workOrderPendingText } from "@/components/plans/PlanBits";

const order = { woNo: "QP-2612-0004-1", qtyDone: 3, qtyNeed: 3, reworkCount: 1, status: "IN_PROGRESS" };

it("shows pending rework without asking for more inspections when Need is met", () => {
  const text = workOrderPendingText(order);
  expect(text).toContain("ตรวจแล้ว 3/3 เครื่อง");
  expect(text).toContain("ค้าง Rework 1 เครื่อง");
  expect(text).not.toContain("ต้องตรวจเพิ่ม");
});

it("shows each outstanding reason on a returned order with a shortfall", () => {
  const text = workOrderPendingText({ ...order, qtyDone: 2, status: "RETURNED" });
  expect(text).toContain("ต้องตรวจเพิ่ม 1 เครื่อง");
  expect(text).toContain("ค้าง Rework 1 เครื่อง");
  expect(text).toContain("ใบงานถูกตีกลับ");
});
