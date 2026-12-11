import { beforeEach, describe, expect, it, vi } from "vitest";
import { reworkFixDescription } from "@/lib/inspections/rework";

const db = vi.hoisted(() => ({ query: vi.fn(), input: vi.fn() }));
vi.mock("@/lib/db/pool", () => ({
  getPool: async () => ({ request: () => ({ input: db.input, query: db.query }) }),
  sql: { BigInt: "BigInt" },
}));
import { loadInspectionReportDetails, loadInspectionReportOverview } from "@/lib/reports/inspection-report";

beforeEach(() => {
  vi.resetAllMocks();
  db.input.mockReturnValue({ input: db.input, query: db.query });
});

describe("QC rework methods in the inspection report", () => {
  it.each([undefined, "", "  "])("keeps the chosen method with an empty optional note (%s)", (fixNote) => {
    expect(reworkFixDescription({ defectId: 1, fixMethod: "ซ่อม / ปรับแต่ง", fixNote })).toBe("ซ่อม / ปรับแต่ง");
  });

  it("uses the recorded explanation for other repairs or detailed preset notes", () => {
    expect(reworkFixDescription({ defectId: 1, fixMethod: "อื่นๆ", fixNote: "  เปลี่ยนยางรอง  " })).toBe("เปลี่ยนยางรอง");
    expect(reworkFixDescription({ defectId: 1, fixMethod: "ซ่อม / ปรับแต่ง", fixNote: "  หยอดกาวขันน็อตใหม่  " })).toBe("หยอดกาวขันน็อตใหม่");
  });

  it.each([true, false])("fills methods from QC repairs without changing counts (summary table %s)", async (hasSummary) => {
    db.query.mockResolvedValueOnce({ recordset: [{ has_fg_code: null, has_summary_table: hasSummary ? 1 : null }] });
    db.query.mockResolvedValueOnce({ recordset: [{ id: 1, lot_qty: 14, qc_count: 3, first_round_count: 3, qa_required: 1 }] });
    db.query.mockResolvedValueOnce({ recordset: [
      { defect_id: 1, defect_code: "D1", affected_units_count: 2, fix_method: null },
      { defect_id: 2, defect_code: "D2", affected_units_count: 1, fix_method: hasSummary ? "สรุปโดยหัวหน้า" : null },
      { defect_id: 3, defect_code: "D3", affected_units_count: 1, fix_method: null },
    ] });
    db.query.mockResolvedValueOnce({ recordset: [
      { defect_id: 1, fix_method: "ทำความสะอาด" },
      { defect_id: 1, fix_method: "ทำความสะอาด" },
      { defect_id: 1, fix_method: "เปลี่ยนชิ้นส่วน" },
      { defect_id: 2, fix_method: "ปรับแต่ง" },
      { defect_id: 3, fix_method: " " },
    ] });
    const report = await loadInspectionReportOverview(1);
    expect(report?.defectBreakdown[0]).toMatchObject({ affectedUnitsCount: 2, occurrenceRatePercent: 67, fixMethod: "ทำความสะอาด / เปลี่ยนชิ้นส่วน", reworkFixMethod: "ทำความสะอาด / เปลี่ยนชิ้นส่วน" });
    expect(report?.defectBreakdown[1].fixMethod).toBe(hasSummary ? "สรุปโดยหัวหน้า" : "ปรับแต่ง");
    expect(report?.defectBreakdown[1].reworkFixMethod).toBe("ปรับแต่ง");
    expect(report?.defectBreakdown[2].fixMethod).toBeNull();
    const defectsSql = db.query.mock.calls[2][0] as string;
    expect(defectsSql).toContain("ui.serial_pump");
    const fixesSql = db.query.mock.calls[3][0] as string;
    expect(fixesSql).toContain("ui.plan_id = @planId");
    expect(fixesSql).toContain("ui.role = 'QC'");
    expect(fixesSql).toContain("ui.round_no > 1");
    expect(fixesSql).toContain("ui.status = 'COMPLETED'");
  });

  it("includes per-unit rework fix notes in report details", async () => {
    db.query.mockResolvedValueOnce({ recordset: [{ model_code: "XM-2525", status: "COMPLETED", created_at: "2026-12-09T08:00:00Z", qa_required: 3, has_slot: null }] });
    db.query.mockResolvedValueOnce({
      recordset: [
        {
          id: "u-2",
          serial_pump: "SN69/00194",
          serial_motor: "M-01",
          serial_supplier: null,
          role: "QC",
          cycle_no: 1,
          round_no: 2,
          result: "PASS",
          failure_decision: null,
          inspector_name: "สมชาย",
          completed_at: "2026-12-09T09:00:00Z",
          defects_list: "ถังบุบ",
          fix_notes: "โป๊วสีฝาข้าง",
        },
      ],
    });
    db.query.mockResolvedValueOnce({ recordset: [] });
    db.query.mockResolvedValueOnce({ recordset: [] });
    db.query.mockResolvedValueOnce({ recordset: [{ cnt: 0 }] });

    const details = await loadInspectionReportDetails(1);
    expect(details?.inspectedUnits[0]).toMatchObject({
      serialPump: "SN69/00194",
      roundNo: 2,
      defectsList: "ถังบุบ",
      fixNotes: "โป๊วสีฝาข้าง",
    });
  });
});
