import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn<(statement: string) => Promise<{ recordset: Record<string, unknown>[] }>>(),
  commit: vi.fn(),
}));

vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true }));
vi.mock("@/lib/db/pool", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db/pool")>();
  class Request {
    input() { return this; }
    query(statement: string) { return mocks.query(statement); }
  }
  class Transaction {
    request() { return new Request(); }
    async begin() {}
    async commit() { mocks.commit(); }
    async rollback() {}
  }
  return {
    getPool: async () => ({ request: () => new Request() }),
    sql: { ...original.sql, Request, Transaction },
  };
});

import { assignModelChecklistTemplate, ChecklistStepMediaMigrationRequired, saveModelChecklist, switchChecklistTemplateVersion } from "@/lib/master/model-checklists";

function mockChecklistSchema(columnLength: number | null, compressorAnimations = false) {
  mocks.query.mockImplementation(async (statement) => {
    if (statement.includes(" AS has_draft_json")) return { recordset: [{ has_draft_json: columnLength }] };
    if (statement.includes(" AS has_step_media")) {
      return { recordset: [{
        has_anim: 24,
        has_step_media: compressorAnimations ? null : 10,
        has_compressor_animations: compressorAnimations ? 11 : null,
      }] };
    }
    if (statement.includes(" AS max_ver")) return { recordset: [{ max_ver: 2 }] };
    if (statement.includes(" AS item_count")) return { recordset: [{ id: 8, version_no: 2, item_count: 1 }] };
    if (statement.includes("OUTPUT INSERTED.id")) return { recordset: [{ id: 9 }] };
    if (statement.includes("FROM dbo.checklist_templates")) {
      return { recordset: [{ id: 4, code: "QC04", name: "Template", role: "QC", current_version_id: 8 }] };
    }
    if (statement.includes("SELECT id, code FROM dbo.models")) return { recordset: [{ id: 5, code: "MODEL5" }] };
    if (statement.includes("UPDATE ui") && statement.includes("ui.draft_json") && columnLength === null) {
      throw new Error("Invalid column name 'draft_json'.");
    }
    return { recordset: [] };
  });
}

describe("checklist updates on SQL Server", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([null, -1])("protects inspection drafts when draft_json column length is %s", async (columnLength) => {
    mockChecklistSchema(columnLength);

    await expect(saveModelChecklist("5", {
      templateId: 4,
      role: "QC",
      items: [{
        topicCode: "OIL",
        title: "ตรวจระดับน้ำมัน",
        inputType: "PASS_FAIL",
        isRequired: true,
        photoRule: "ON_FAIL",
        videoRule: "NONE",
        animationType: "OIL_LEVEL",
        helpText: null,
        defects: [],
      }],
    })).resolves.toMatchObject({ versionNo: 3 });
    await expect(switchChecklistTemplateVersion("5", { templateId: 4, versionId: 8 })).resolves.toMatchObject({ versionNo: 2 });
    await expect(assignModelChecklistTemplate("5", { modelId: 5, templateId: 4, role: "QC" })).resolves.toMatchObject({ templateId: 4 });

    const inspectionUpdates = mocks.query.mock.calls.map(([statement]) => statement).filter((statement) => statement.includes("UPDATE ui"));
    expect(inspectionUpdates).toHaveLength(3);
    for (const statement of inspectionUpdates) {
      expect(statement).toContain('CHARINDEX(N\'"__draft"\', ui.flags) = 0');
      expect(statement).toContain("CHARINDEX(N'inspectionDraft', ui.flags) = 0");
      expect(statement).toContain("NOT EXISTS (SELECT 1 FROM dbo.item_results");
      expect(statement.includes("ui.draft_json")).toBe(columnLength !== null);
    }
    expect(mocks.commit).toHaveBeenCalledTimes(2);
  });

  it("requires migration 038 for the compressor animations and still writes reference media on v3", async () => {
    const input = {
      templateId: 4,
      role: "QC",
      items: [{
        topicCode: "GAUGES",
        title: "ตรวจเกจแรงดัน",
        inputType: "PASS_FAIL",
        isRequired: true,
        photoRule: "ON_FAIL",
        videoRule: "NONE",
        animationType: "DUAL_PRESSURE_GAUGES",
        helpText: null,
        defects: [],
      }],
    } as const;
    const publish = () => saveModelChecklist("5", { ...input, items: [{ ...input.items[0], defects: [] }] });

    mockChecklistSchema(-1);
    await expect(publish()).rejects.toThrow(ChecklistStepMediaMigrationRequired);
    expect(mocks.commit).not.toHaveBeenCalled();

    mockChecklistSchema(-1, true);
    await expect(publish()).resolves.toMatchObject({ versionNo: 3 });
    expect(mocks.query.mock.calls.some(([query]) =>
      query.includes("INSERT INTO dbo.checklist_items") && query.includes("reference_image"),
    )).toBe(true);
  });
});
