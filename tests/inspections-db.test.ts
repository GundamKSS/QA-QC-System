import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import sql from "mssql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbConfigFromEnv } from "@/lib/db/config";
import * as dbPool from "@/lib/db/pool";
import { createSqlInspectionStore } from "@/lib/db/inspections";

describe.skipIf(process.env.QCHECK_ISOLATED_DB_TESTS !== "on")("SQL inspection lifecycle in a fresh disposable database", () => {
  const database = "QCheck_test_" + randomUUID().replaceAll("-", "");
  const workOrderId = randomUUID();
  let master: sql.ConnectionPool;
  let pool: sql.ConnectionPool;
  let created = false;
  let planId: number;
  let inspectorId: string;
  let versionId: number;
  let otherInspectorId: string;
  const store = createSqlInspectionStore();

  beforeAll(async () => {
    const config = dbConfigFromEnv();
    master = await new sql.ConnectionPool({ ...config, database: "master" }).connect();
    await master.request().batch(`CREATE DATABASE [${database}]`);
    created = true;
    pool = await new sql.ConnectionPool({ ...config, database }).connect();
    vi.spyOn(dbPool, "getPool").mockResolvedValue(pool);
    for (const name of (await readdir("db")).filter((name) => /^\d+_.*\.sql$/.test(name)).sort()) {
      const source = await readFile("db/" + name, "utf8");
      for (const batch of source.split(/^\s*GO\s*$/im).filter((sqlText) => sqlText.trim())) {
        await pool.request().batch(batch);
      }
    }
    const seed = await pool.request().input("wo", sql.UniqueIdentifier, workOrderId).query(`
      INSERT INTO dbo.users(employee_code,full_name) VALUES ('TEST001',N'QC Test');
      DECLARE @uid bigint = SCOPE_IDENTITY();
      INSERT INTO dbo.users(employee_code,full_name) VALUES ('TEST002',N'QC Test 2');
      DECLARE @other bigint = SCOPE_IDENTITY();
      INSERT INTO dbo.brands(name,brand_group) VALUES ('Fixture','OTHER');
      DECLARE @brand int = SCOPE_IDENTITY();
      INSERT INTO dbo.checklist_templates(code,name,role) VALUES ('MDL-FIXTURE','QC test','QC');
      DECLARE @tid int = SCOPE_IDENTITY();
      INSERT INTO dbo.template_versions(template_id,version_no,status,source) VALUES (@tid,1,'PUBLISHED','BUILDER');
      DECLARE @v1 int = SCOPE_IDENTITY();
      INSERT INTO dbo.checklist_items(version_id,seq,title,input_type) VALUES (@v1,1,'First version','PASS_FAIL');
      INSERT INTO dbo.template_versions(template_id,version_no,status,source) VALUES (@tid,2,'DRAFT','BUILDER');
      INSERT INTO dbo.checklist_items(version_id,seq,title,input_type) VALUES (SCOPE_IDENTITY(),1,'Second version','PASS_FAIL');
      INSERT INTO dbo.models(code,brand_id,origin,qc_template_id) VALUES ('FIXTURE',@brand,'DOMESTIC',@tid);
      DECLARE @model int = SCOPE_IDENTITY();
      INSERT INTO dbo.receipt_docs(doc_type,doc_no,doc_no_normalized,origin) VALUES ('PO','TEST','TEST','DOMESTIC');
      INSERT INTO dbo.plans(plan_no,receipt_doc_id,model_id,lot_qty,opened_by,qc_template_version_id,qc_percent,qc_required)
        VALUES ('QP-2611-0001',SCOPE_IDENTITY(),@model,1,@uid,@v1,100,1);
      DECLARE @plan bigint = SCOPE_IDENTITY();
      INSERT INTO dbo.work_orders(id,plan_id,seq,wo_no,type,called_qty,called_date,qty_need)
        VALUES (@wo,@plan,1,'QP-2611-0001-1','QC',1,GETDATE(),1);
      SELECT @uid AS uid,@other AS other_uid,@plan AS plan_id,@v1 AS v1
    `);
    planId = Number(seed.recordset[0].plan_id);
    inspectorId = String(seed.recordset[0].uid);
    otherInspectorId = String(seed.recordset[0].other_uid);
    versionId = seed.recordset[0].v1;
  }, 120_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await pool?.close();
    try {
      if (created) await master.request().batch(`DROP DATABASE [${database}]`);
    } finally {
      await master?.close();
    }
  });

  it("uses the pinned version before and after publication, serializes the last slot, and only completes the matching claim once", async () => {
    const template = () => store.getTemplate(planId, "QC");
    expect((await template())?.items[0].title).toBe("First version");
    await pool.request().query("UPDATE v SET status = 'PUBLISHED' FROM dbo.template_versions v JOIN dbo.checklist_templates t ON t.id = v.template_id WHERE t.code = 'MDL-FIXTURE' AND v.version_no = 2");
    expect((await template())?.template.versionId).toBe(versionId);
    const base = { planId, workOrderId, inspectorId, inspectorName: "QC Test", role: "QC", serialEntryMode: "MANUAL", entryMode: "LIVE" } as const;
    const attempts = await Promise.all([
      store.claimUnit({ ...base, serialPump: "SN-001" }),
      store.claimUnit({ ...base, inspectorId: otherInspectorId, serialPump: "SN-002" }),
    ]);
    expect(attempts.map((result) => result.kind).sort()).toEqual(["claimed", "quota_full"]);
    const winner = attempts.find((result) => result.kind === "claimed");
    if (winner?.kind !== "claimed") throw new Error("No successful claim");
    const inspectionId = winner.inspection.id;
    expect((await store.findInspection(inspectionId))?.templateVersionId).toBe(versionId);
    expect((await store.getQuota(workOrderId))?.inProgress).toBe(1);

    const completion = { ...base, inspectorId: winner.inspection.inspectorId, inspectionId, answers: {}, result: "PASS", action: null, suggestedAction: null } as const;
    for (const mismatch of [{ inspectorId: "99999" }, { planId: planId + 1 }, { workOrderId: randomUUID() }, { role: "QA" as const }]) {
      expect((await store.submitResult({ ...completion, ...mismatch })).kind).toBe("not_found");
    }
    expect((await store.getQuota(workOrderId))?.qtyDone).toBe(0);
    expect((await store.findInspection(inspectionId))?.status).toBe("IN_PROGRESS");
    expect((await store.submitResult(completion)).kind).toBe("saved");
    expect((await store.submitResult(completion)).kind).toBe("not_in_progress");
    expect(await store.getQuota(workOrderId)).toMatchObject({ qtyDone: 1, remaining: 0, inProgress: 0 });
  });
});
