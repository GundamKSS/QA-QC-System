import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
  input: vi.fn(),
  txBegin: vi.fn(),
  txCommit: vi.fn(),
  txRollback: vi.fn(),
  txQuery: vi.fn(),
  txInput: vi.fn(),
}));

vi.mock("@/lib/db/pool", () => ({
  getPool: async () => ({
    request: () => ({ input: db.input, query: db.query }),
  }),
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
      input = db.txInput;
      query = db.txQuery;
    },
  },
}));

import { loadInspectionReportDetails } from "@/lib/reports/inspection-report";
import { pendingReworkCountSql } from "@/lib/reports/pending-rework";
import { executeReportWorkflow } from "@/lib/reports/workflow";

beforeEach(() => {
  vi.resetAllMocks();
  db.input.mockReturnValue({ input: db.input, query: db.query });
  db.txInput.mockReturnValue({ input: db.txInput, query: db.txQuery });
  db.txBegin.mockResolvedValue(undefined);
  db.txCommit.mockResolvedValue(undefined);
  db.txRollback.mockResolvedValue(undefined);
});

describe("pendingReworkCountSql — shared rule for display and DB approval", () => {
  it("treats only COMPLETED children as resolving a REWORK parent (never IN_PROGRESS)", () => {
    const workflowSql = pendingReworkCountSql("p.id");
    const displaySql = pendingReworkCountSql("@planId", "cnt");

    for (const fragment of [workflowSql, displaySql]) {
      expect(fragment).toContain("ui.status = 'COMPLETED'");
      expect(fragment).toContain("ui.result = 'NOT_PASSED'");
      expect(fragment).toContain("ui.action = 'REWORK'");
      expect(fragment).toContain("child.parent_inspection_id = ui.id");
      expect(fragment).toContain("child.status = 'COMPLETED'");
      expect(fragment).not.toContain("IN_PROGRESS");
    }

    // Identical predicate between display and approval SQL once planId expression & alias are normalized
    const normalize = (s: string) =>
      s
        .replace(/COUNT\(\*\)\s+AS\s+\w+/i, "COUNT(*)")
        .replace(/@planId|p\.id/g, "<PLAN_ID>")
        .replace(/\s+/g, " ")
        .trim();
    expect(normalize(workflowSql)).toBe(normalize(displaySql));
  });
});

describe("executeReportWorkflow — blocks review/approval while rework is pending or in progress", () => {
  it.each([
    { action: "approve" as const, status: "REPORT_REVIEW" },
    { action: "submit_report_review" as const, status: "QA_IN_PROGRESS" },
    { action: "qc_review" as const, status: "QC_REVIEW" },
  ])("blocks $action and rolls back when rework_count > 0", async ({ action, status }) => {
    db.txQuery
      .mockResolvedValueOnce({
        recordset: [
          {
            id: 42,
            plan_no: "QP-2612-0042",
            status,
            qc_done_total: 10,
            qc_required: 10,
            qa_required: 3,
            qa_done: 3,
            rework_count: 1,
            returns_count: 0,
          },
        ],
      })
      .mockResolvedValueOnce({ recordset: [] }); // adminEditing check

    const outcome = await executeReportWorkflow({
      planId: 42,
      payload: { action, remarks: null },
      actorId: "7",
      actorName: "QA Head",
    });

    expect(outcome).toEqual({ kind: "rework_pending", count: 1 });
    expect(db.txRollback).toHaveBeenCalledTimes(1);
    expect(db.txCommit).not.toHaveBeenCalled();

    const planQuerySql = db.txQuery.mock.calls[0][0] as string;
    expect(planQuerySql).toContain("child.status = 'COMPLETED'");
    expect(planQuerySql).not.toContain("child.status IN ('COMPLETED', 'IN_PROGRESS')");
  });
});

describe("loadInspectionReportDetails — uses the same completed-child rule for display", () => {
  it("queries pendingReworkCount and has_child without treating IN_PROGRESS as resolved", async () => {
    db.query
      .mockResolvedValueOnce({
        recordset: [{ model_code: "XM-2525", status: "REPORT_REVIEW", created_at: "2026-12-15T08:00:00Z", qa_required: 2, has_slot: null }],
      })
      .mockResolvedValueOnce({ recordset: [] }) // units
      .mockResolvedValueOnce({ recordset: [] }) // photos
      .mockResolvedValueOnce({ recordset: [] }) // history
      .mockResolvedValueOnce({ recordset: [{ cnt: 2 }] }); // pendingReworkQuery

    const details = await loadInspectionReportDetails(42);
    expect(details?.workflow?.pendingReworkCount).toBe(2);

    const unitsSql = db.query.mock.calls[1][0] as string;
    expect(unitsSql).toContain("child.status = 'COMPLETED'");
    expect(unitsSql).not.toContain("child.status IN ('COMPLETED', 'IN_PROGRESS')");

    const pendingSql = db.query.mock.calls[4][0] as string;
    expect(pendingSql).toContain("child.status = 'COMPLETED'");
    expect(pendingSql).not.toContain("IN_PROGRESS");
  });
});
