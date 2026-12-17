import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchHydratedPhotoToDefect } from "@/lib/reports/workflow-rules";

const db = vi.hoisted(() => ({
  txBegin: vi.fn(),
  txCommit: vi.fn(),
  txRollback: vi.fn(),
  txQuery: vi.fn(),
  txInputs: new Map<string, unknown>(),
}));

vi.mock("@/lib/db/pool", () => ({
  getPool: async () => ({}),
  sql: {
    BigInt: "BigInt",
    VarChar: () => "VarChar",
    NVarChar: () => "NVarChar",
    UniqueIdentifier: "UniqueIdentifier",
    MAX: -1,
    ISOLATION_LEVEL: { READ_COMMITTED: 2 },
    Transaction: class {
      begin = db.txBegin;
      commit = db.txCommit;
      rollback = db.txRollback;
    },
    Request: class {
      private params: Record<string, unknown> = {};
      input(name: string, _type: unknown, value?: unknown) {
        this.params[name] = value;
        db.txInputs.set(name, value);
        return this;
      }
      query(sqlText: string) {
        return db.txQuery(sqlText, this.params);
      }
    },
  },
}));

import { executeReportWorkflow } from "@/lib/reports/workflow";

beforeEach(() => {
  vi.resetAllMocks();
  db.txInputs.clear();
  db.txBegin.mockResolvedValue(undefined);
  db.txCommit.mockResolvedValue(undefined);
  db.txRollback.mockResolvedValue(undefined);
});

describe("matchHydratedPhotoToDefect", () => {
  it("matches directly by itemDefectResultId (case-insensitive) even when defectId repeats across parts", () => {
    const tank = { defectId: 5, part: "ถังลม" };
    const cover = { defectId: 5, part: "ฝาครอบ" };
    const refs = [
      { itemDefectResultId: "AAAA-1111", defect: tank },
      { itemDefectResultId: "BBBB-2222", defect: cover },
    ];

    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: "bbbb-2222", defectId: 5, part: "ฝาครอบ" })).toBe(cover);
    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: "aaaa-1111", defectId: 5, part: "ถังลม" })).toBe(tank);
  });

  it("returns null if itemDefectResultId is present on the photo but does not match any defect", () => {
    const tank = { defectId: 5, part: "ถังลม" };
    const refs = [{ itemDefectResultId: "AAAA-1111", defect: tank }];

    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: "CCCC-9999", defectId: 5, part: "ถังลม" })).toBeNull();
  });

  it("falls back to (defectId, part) for legacy photos only when uniquely matched", () => {
    const tank = { defectId: 5, part: "ถังลม" };
    const cover = { defectId: 5, part: "ฝาครอบ" };
    const refs = [
      { itemDefectResultId: "AAAA-1111", defect: tank },
      { itemDefectResultId: "BBBB-2222", defect: cover },
    ];

    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: null, defectId: 5, part: "ฝาครอบ" })).toBe(cover);
    // Missing part cannot uniquely identify between ถังลม and ฝาครอบ -> stays at item level
    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: null, defectId: 5, part: null })).toBeNull();
  });

  it("keeps legacy photo at item level when multiple defects share the same defectId and part", () => {
    const first = { defectId: 5, part: "ถังลม" };
    const second = { defectId: 5, part: "ถังลม" };
    const refs = [
      { itemDefectResultId: "AAAA-1111", defect: first },
      { itemDefectResultId: "BBBB-2222", defect: second },
    ];

    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: null, defectId: 5, part: "ถังลม" })).toBeNull();
    // With itemDefectResultId, it still matches the exact finding
    expect(matchHydratedPhotoToDefect(refs, { itemDefectResultId: "BBBB-2222", defectId: 5, part: "ถังลม" })).toBe(second);
  });
});

describe("executeReportWorkflow return_unit — draft photo hydration", () => {
  it("hydrates defect photos using item_defect_result_id and keeps ambiguous legacy photos at item level", async () => {
    const unitId = "11111111-2222-3333-4444-555555555555";
    db.txQuery
      // 1. Plan lock query
      .mockResolvedValueOnce({
        recordset: [{ id: 1, plan_no: "QP-2612-0001", status: "REPORT_REVIEW", qc_done_total: 5, qc_required: 5, qa_required: 2, qa_done: 2, rework_count: 0, returns_count: 0 }],
      })
      // 2. Unit lock query
      .mockResolvedValueOnce({
        recordset: [{ id: unitId, work_order_id: null, role: "QC", serial_pump: "SN-001", status: "COMPLETED", flags: null }],
      })
      // 3. buildHydratedDraftForUnit: itemsRes
      .mockResolvedValueOnce({
        recordset: [{ id: "IR-1", item_id: 10, status: "FAIL", value: null, remark: null }],
      })
      // 4. buildHydratedDraftForUnit: defectsRes (same defect_id=5 on two parts)
      .mockResolvedValueOnce({
        recordset: [
          {
            item_defect_result_id: "IDR-TANK",
            item_result_id: "IR-1",
            item_id: 10,
            item_defect_id: 101,
            defect_id: 5,
            code: "D05",
            name_th: "รอยถลอก",
            severity: "MAJOR",
            disposition_applied: "REWORK",
            cause_tag: null,
            location_note: null,
            part: "ถังลม",
          },
          {
            item_defect_result_id: "IDR-COVER",
            item_result_id: "IR-1",
            item_id: 10,
            item_defect_id: 102,
            defect_id: 5,
            code: "D05",
            name_th: "รอยถลอก",
            severity: "MAJOR",
            disposition_applied: "REWORK",
            cause_tag: null,
            location_note: null,
            part: "ฝาครอบ",
          },
        ],
      })
      // 5. buildHydratedDraftForUnit: mediaRes
      .mockResolvedValueOnce({
        recordset: [
          {
            id: "M-COVER",
            item_id: 10,
            kind: "PHOTO",
            storage_key: "photo-cover.jpg",
            phash: null,
            binding_id: null,
            defect_id: 5,
            part: "ฝาครอบ",
            item_defect_result_id: "IDR-COVER",
          },
          {
            id: "M-LEGACY-TANK",
            item_id: 10,
            kind: "PHOTO",
            storage_key: "photo-legacy-tank.jpg",
            phash: null,
            binding_id: null,
            defect_id: 5,
            part: "ถังลม",
            item_defect_result_id: null,
          },
          {
            id: "M-LEGACY-AMBIG",
            item_id: 10,
            kind: "PHOTO",
            storage_key: "photo-ambiguous.jpg",
            phash: null,
            binding_id: null,
            defect_id: 5,
            part: null,
            item_defect_result_id: null,
          },
        ],
      })
      // 6. buildHydratedDraftForUnit: unitPhotosRes
      .mockResolvedValueOnce({ recordset: [] })
      // 7. draft_json column check
      .mockResolvedValueOnce({ recordset: [{ has_draft: 1 }] })
      // 8. UPDATE unit_inspections
      .mockResolvedValueOnce({ recordset: [] })
      // 9. UPDATE plans + INSERT plan_status_history
      .mockResolvedValueOnce({ recordset: [] });

    const outcome = await executeReportWorkflow({
      planId: 1,
      payload: { action: "return_unit", unitInspectionId: unitId, reason: "ขอตรวจรูปชิ้นส่วนใหม่อีกครั้ง", dueBusinessDays: 1 },
      actorId: "12",
      actorName: "QA Head",
    });

    expect(outcome.kind).toBe("done");
    expect(db.txCommit).toHaveBeenCalledTimes(1);

    // Confirm both SQL queries read item_defect_result_id
    const defectsSql = db.txQuery.mock.calls[3][0] as string;
    const mediaSql = db.txQuery.mock.calls[4][0] as string;
    expect(defectsSql).toContain("item_defect_result_id");
    expect(mediaSql).toContain("item_defect_result_id");

    // Inspect the hydrated draft written into draft_json
    const savedDraftJson = String(db.txInputs.get("draftJson"));
    const saved = JSON.parse(savedDraftJson) as {
      draft: {
        answers: Record<number, { photos?: Array<{ id: string }>; defects?: Array<{ part?: string; photos?: Array<{ id: string }> }> }>;
      };
    };

    const item10 = saved.draft.answers[10];
    // All 3 photos remain preserved at item level
    expect(item10.photos?.map((p) => p.id)).toEqual(["M-COVER", "M-LEGACY-TANK", "M-LEGACY-AMBIG"]);

    const tankDefect = item10.defects?.find((d) => d.part === "ถังลม");
    const coverDefect = item10.defects?.find((d) => d.part === "ฝาครอบ");
    // Cover photo goes ONLY to cover (not tank!)
    expect(coverDefect?.photos?.map((p) => p.id)).toEqual(["M-COVER"]);
    // Unique legacy tank photo goes ONLY to tank (ambiguous photo is NOT attached to either defect)
    expect(tankDefect?.photos?.map((p) => p.id)).toEqual(["M-LEGACY-TANK"]);
  });
});
