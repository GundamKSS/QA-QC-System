import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPool: vi.fn(),
  resolveActorId: vi.fn(),
  dbConfigured: vi.fn(),
  jobs: vi.fn(),
  loadReads: vi.fn(),
}));

vi.mock("@/lib/db/pool", () => ({
  getPool: mocks.getPool,
  sql: { BigInt: "BigInt", Bit: "Bit", VarChar: () => "VarChar" },
}));
vi.mock("@/lib/db/actor", () => ({ resolveActorId: mocks.resolveActorId }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: mocks.dbConfigured }));
vi.mock("@/lib/plans/runtime", () => ({ getPlanStore: () => ({ jobs: mocks.jobs }) }));
vi.mock("@/lib/notifications/read-store", () => ({ loadNotificationReads: mocks.loadReads }));

import { parseQaReworkFlag, reworkOwnerSideOf } from "@/lib/inspections/rework";
import { getWorkNotifications } from "@/lib/notifications/service";

describe("rework routing helpers", () => {
  it("parses valid qaRework flags and ignores malformed JSON", () => {
    expect(parseQaReworkFlag(null)).toBeNull();
    expect(parseQaReworkFlag("not-json")).toBeNull();
    expect(parseQaReworkFlag(JSON.stringify({ qaRework: { ownerSide: "INVALID" } }))).toBeNull();
    expect(
      parseQaReworkFlag(
        JSON.stringify({
          qaRework: {
            ownerSide: "QC",
            assignedInspectorId: "42",
            returnedBy: "QA Head",
            returnedAt: "2026-12-22T10:00:00.000Z",
          },
        }),
      ),
    ).toEqual({
      ownerSide: "QC",
      assignedInspectorId: "42",
      returnedBy: "QA Head",
      returnedAt: "2026-12-22T10:00:00.000Z",
    });
  });

  it("separates detecting role from rework owner side", () => {
    expect(reworkOwnerSideOf({ role: "QC" })).toBe("QC");
    expect(reworkOwnerSideOf({ role: "QA" })).toBe("QA");
    expect(reworkOwnerSideOf({ role: "QA", reworkSide: "QC" })).toBe("QC");
    expect(reworkOwnerSideOf({ role: "QA", adminOrder: { phase: "REWORK_PENDING" } })).toBe("QC");
    expect(reworkOwnerSideOf({ role: "QA", reworkSide: "QA" })).toBe("QA");
  });
});

describe("QA-returned rework notifications for QC_INSPECTOR", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.dbConfigured.mockReturnValue(true);
    mocks.resolveActorId.mockResolvedValue("42");
    mocks.jobs.mockResolvedValue([]);
    mocks.loadReads.mockResolvedValue({ readIds: [], history: [], synced: true });
  });

  it("emits a direct rework notification pointing to /inspections/[id]/rework", async () => {
    const query = vi.fn().mockImplementation(async (sqlText: string) => {
      if (sqlText.includes("ui.role = 'QA'")) {
        return {
          recordset: [
            {
              id: "rw-qa-1",
              plan_no: "QP-2612-0007",
              model_code: "XM-2525",
              serial_pump: "SN-QA-001",
              wo_no: "QP-2612-0007-QA",
              flags: JSON.stringify({
                qaRework: { ownerSide: "QC", assignedInspectorId: "42", returnedAt: "2026-12-22T09:00:00.000Z" },
              }),
              updated_at: new Date("2026-12-22T09:00:00.000Z"),
            },
          ],
        };
      }
      return { recordset: [] };
    });
    const req = { input: vi.fn().mockReturnThis(), query };
    mocks.getPool.mockResolvedValue({ request: () => req });

    const snapshot = await getWorkNotifications({
      id: "42",
      employeeCode: "DEMO_QC01",
      fullName: "QC 01",
      roles: ["QC_INSPECTOR"],
      mustChangePassword: false,
    });

    expect(snapshot.items).toContainEqual(
      expect.objectContaining({
        id: "qa-rework:rw-qa-1",
        kind: "returned",
        status: "RETURNED",
        type: "QC",
        href: "/inspections/rw-qa-1/rework",
      }),
    );
  });
});
