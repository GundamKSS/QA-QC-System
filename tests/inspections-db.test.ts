import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import sql from "mssql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbConfigFromEnv } from "@/lib/db/config";
import * as dbPool from "@/lib/db/pool";
import { createSqlInspectionStore } from "@/lib/db/inspections";
import { createSqlPlanStore } from "@/lib/db/plans";
import { recallFromQa } from "@/lib/plans/recall-from-qa";
import { submitPlanToQa } from "@/lib/plans/service";
import { acceptQaPlan } from "@/lib/qa/queue";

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

  it.each([true, false])("inspects a fourth QC unit and hands off 4/3 with assigned targets (%s)", async (assigned) => {
    const plans = createSqlPlanStore();
    const wo = randomUUID();
    const seed = await pool.request()
      .input("wo", sql.UniqueIdentifier, wo)
      .input("first", sql.BigInt, inspectorId)
      .input("second", sql.BigInt, otherInspectorId)
      .input("source", sql.BigInt, planId)
      .input("target", sql.Int, assigned ? 2 : null)
      .input("suffix", sql.VarChar(4), assigned ? "0002" : "0003")
      .query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.aql_table WHERE level='NORMAL' AND lot_min<=4 AND is_active=1)
          INSERT dbo.aql_table(level,lot_min,lot_max,code_letter,sample_size,ac,re) VALUES ('NORMAL',2,8,'A',2,0,1);
        INSERT dbo.receipt_docs(doc_type,doc_no,doc_no_normalized,origin) VALUES ('PO','RECALL-' + @suffix,'RECALL-' + @suffix,'DOMESTIC');
        DECLARE @doc bigint = SCOPE_IDENTITY();
        INSERT dbo.plans(plan_no,receipt_doc_id,model_id,lot_qty,lot_called_total,opened_by,qc_template_version_id,qc_percent,qc_required,status,aql_level)
          SELECT 'QP-2611-' + @suffix,@doc,model_id,4,4,@first,qc_template_version_id,75,3,'QC_IN_PROGRESS','NORMAL'
          FROM dbo.plans WHERE id=@source;
        DECLARE @plan bigint = SCOPE_IDENTITY();
        INSERT dbo.work_orders(id,plan_id,seq,wo_no,type,called_qty,called_date,qty_need)
          VALUES (@wo,@plan,1,'QP-2611-' + @suffix + '-1','QC',4,GETDATE(),3);
        INSERT dbo.work_order_assignees(work_order_id,slot,user_id,target_qty,assigned_by)
          VALUES (@wo,1,@first,@target,@first),(@wo,2,@second,@target,@first);
        SELECT @plan AS id;
      `);
    const id = Number(seed.recordset[0].id);
    const send = () => submitPlanToQa(plans, store, { planId: id }, { actorId: inspectorId });
    const recall = () => recallFromQa(plans, id, "ตรวจเครื่องที่ 4", inspectorId);
    const qaOrders = async () => (await plans.workOrdersOf(id)).filter(order => order.type === "QA");
    const inspect = async (unit: number, user: string) => {
      const input = { planId: id, workOrderId: wo, inspectorId: user, inspectorName: "QC Test",
        role: "QC", serialEntryMode: "MANUAL", entryMode: "LIVE", serialPump: `RECALL-${unit}` } as const;
      const claim = await store.claimUnit(input);
      if (claim.kind !== "claimed") throw new Error(`Unit ${unit}: ${claim.kind}`);
      if (unit === 4) expect((await send()).kind).toBe("work_orders_incomplete");
      expect((await store.submitResult({ ...input, inspectionId: claim.inspection.id,
        answers: {}, result: "PASS", action: null, suggestedAction: null })).kind).toBe("saved");
    };

    await inspect(1, inspectorId);
    await inspect(2, inspectorId);
    await inspect(3, otherInspectorId);
    expect(await store.getQuota(wo)).toMatchObject({ qtyDone: 3, remaining: 1 });
    let recalledQaId: string | undefined;
    if (assigned) {
      expect((await send()).kind).toBe("work_orders_incomplete");
      expect(await plans.submitPlanToQa(id, { from: "QC_IN_PROGRESS", by: inspectorId, reason: "QA" })).toBe(false);
      const extra = await store.claimUnit({
        planId: id, workOrderId: wo, inspectorId, inspectorName: "QC Test",
        role: "QC", serialEntryMode: "MANUAL", entryMode: "LIVE", serialPump: "RECALL-4",
      });
      expect(extra.kind).toBe("quota_full");
    } else {
      expect((await send()).kind).toBe("submitted");
      expect(await plans.getPlan(id)).toMatchObject({ status: "QA_PENDING", qcDoneTotal: 3 });
      expect(await store.getQuota(wo)).toMatchObject({ remaining: 0 });
      const initial = await qaOrders();
      expect(initial).toHaveLength(1);
      recalledQaId = initial[0].id;
      expect((await recall()).kind).toBe("recalled");
      expect(await plans.getPlan(id)).toMatchObject({ status: "QC_REVIEW", qcDoneTotal: 3 });
      expect(await plans.jobs(inspectorId, { activeOnly: true, side: "QC" })).toContainEqual(
        expect.objectContaining({ planId: id, recalledFromQa: true }),
      );
      expect(await qaOrders()).toMatchObject([{ id: recalledQaId, status: "CLOSED" }]);
    }
    expect(await store.getQuota(wo)).toMatchObject({ qtyDone: 3, remaining: 1 });
    await inspect(4, assigned ? otherInspectorId : inspectorId);
    expect(await store.getQuota(wo)).toMatchObject({ qtyDone: 4, remaining: 0 });
    expect((await send()).kind).toBe("submitted");
    expect(await plans.getPlan(id)).toMatchObject({ status: "QA_PENDING", qcDoneTotal: 4, qcRequired: 3 });
    expect(await qaOrders()).toMatchObject([{ ...(recalledQaId ? { id: recalledQaId } : {}), status: "IN_PROGRESS", qtyDone: 0 }]);
    expect((await acceptQaPlan({ planId: id, actorId: otherInspectorId, actorName: "QA Test" })).kind).toBe("accepted");
    expect((await recall()).kind).toBe("conflict");
    expect(await plans.getPlan(id)).toMatchObject({ status: "QA_IN_PROGRESS", qcDoneTotal: 4 });
  }, 60_000);
});
