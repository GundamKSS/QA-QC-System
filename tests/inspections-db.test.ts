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
import { loadInspectionReport, loadReportsList } from "@/lib/reports/inspection-report";
import { acceptQaPlan, loadQaQueueData } from "@/lib/qa/queue";
import { readFields } from "@/lib/api/body";
import { dispatch, dispatchOptions } from "@/lib/delegations/dispatch";
import { revoke, saveGrant } from "@/lib/delegations/store";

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

  it("reuses one Head QC grant for distinct orders on the same and different plans until revoked", async () => {
    const head = { id: otherInspectorId, roles: ["QC_HEAD"] as const };
    const actor = { id: inspectorId, roles: ["QC_INSPECTOR"] as const };
    const seed = await pool.request().input("head", sql.BigInt, head.id).input("who", sql.BigInt, actor.id)
      .input("source", sql.BigInt, planId).query(`
        INSERT dbo.user_roles(user_id,role) VALUES (@head,'QC_HEAD'),(@who,'QC_INSPECTOR');
        INSERT dbo.receipt_docs(doc_type,doc_no,doc_no_normalized,origin)
          VALUES ('PO','GRANT-A','GRANT-A','DOMESTIC'),('PO','GRANT-B','GRANT-B','DOMESTIC');
        INSERT dbo.plans(plan_no,receipt_doc_id,model_id,lot_qty,opened_by,qc_template_version_id,qc_percent,qc_required,status)
          OUTPUT inserted.id
          SELECT CASE WHEN d.doc_no='GRANT-A' THEN 'QP-2611-0004' ELSE 'QP-2611-0005' END,
            d.id,p.model_id,8,@head,p.qc_template_version_id,25,2,'OPEN'
          FROM dbo.plans p CROSS JOIN dbo.receipt_docs d WHERE p.id=@source AND d.doc_no IN ('GRANT-A','GRANT-B');
      `);
    const [first, second] = seed.recordset.map(row => Number(row.id));
    const grant = await saveGrant(head, "QC", { delegate: actor.id, reason: "leave",
      start: new Date(Date.now() - 3600000), end: new Date(Date.now() + 3600000) });
    const send = async (id: number, requestId: string) => dispatch(actor, "QC Test", "QC", grant,
      await readFields(new Request("http://localhost/api/delegations", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId: id, confirmed: "yes", inspector: actor.id, ["qty_" + actor.id]: "2",
          calledQty: "2", calledDate: "2026-12-01", requestId }),
      })));
    const token = randomUUID();
    await send(first, token);
    await expect(send(first, token)).rejects.toMatchObject({ status: 409 });
    const options = await dispatchOptions(actor, "QC", grant);
    expect(options.plans).toContainEqual(expect.objectContaining({ id: first, remaining: 6 }));
    await send(first, randomUUID());
    await send(second, randomUUID());
    const orders = await pool.request().input("grantId", sql.Int, grant).query(
      "SELECT COUNT(DISTINCT dispatch_request) AS n FROM dbo.work_orders WHERE delegation_id=@grantId");
    expect(orders.recordset[0].n).toBe(3);
    await revoke(head, grant, "QC");
    await expect(send(second, randomUUID())).rejects.toMatchObject({ status: 403 });
  }, 60_000);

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

  it("counts completed QA samples once while retaining repair rounds in the report history", async () => {
    const seed = await pool.request()
      .input("source", sql.BigInt, planId)
      .input("userId", sql.BigInt, inspectorId)
      .input("version", sql.Int, versionId)
      .query(`
        INSERT dbo.receipt_docs(doc_type,doc_no,doc_no_normalized,origin) VALUES ('PO','QA-SAMPLE','QA-SAMPLE','DOMESTIC');
        DECLARE @doc bigint = SCOPE_IDENTITY(), @root uniqueidentifier = NEWID(), @repair uniqueidentifier = NEWID();
        INSERT dbo.plans(plan_no,receipt_doc_id,model_id,lot_qty,opened_by,qc_template_version_id,qc_percent,qc_required,qa_required)
          SELECT 'QP-2611-0099',@doc,model_id,4,@userId,@version,100,4,2 FROM dbo.plans WHERE id=@source;
        DECLARE @plan bigint = SCOPE_IDENTITY();
        INSERT dbo.unit_inspections(id,plan_id,role,serial_pump,template_version_id,inspector_id,
                                   round_no,parent_inspection_id,status,result,action)
        VALUES
          (@root, @plan,'QA','QA-A',@version,@userId,1,NULL,   'COMPLETED','NOT_PASSED','REWORK'),
          (@repair,@plan,'QA','QA-A',@version,@userId,2,@root, 'COMPLETED','NOT_PASSED','REWORK'),
          (NEWID(),@plan,'QA','QA-A',@version,@userId,3,@repair,'COMPLETED','PASS',NULL),
          (NEWID(),@plan,'QA','QA-B',@version,@userId,1,NULL,'COMPLETED','PASS',NULL),
          (NEWID(),@plan,'QA','QA-C',@version,@userId,1,NULL,'IN_PROGRESS','PASS',NULL),
          (NEWID(),@plan,'QA','QA-D',@version,@userId,1,NULL,'CANCELLED','PASS',NULL);
        SELECT @plan AS id;
      `);
    const id = Number(seed.recordset[0].id);
    const report = await loadInspectionReport(id);
    expect(report?.qaSummary).toMatchObject({ totalSampled: 2, passCount: 1, rejectCount: 0, pendingCount: 1, decision: "PENDING" });
    expect(report?.qaSummary.sampledSerials.slice().sort()).toEqual(["QA-A", "QA-B"]);
    expect(report?.plan.qaDoneTotal).toBe(2);
    expect(report?.inspectedUnits.filter(u => u.serialPump === "QA-A").map(u => u.roundNo)).toEqual([1, 2, 3]);
    await pool.request().input("id", sql.BigInt, id).input("head", sql.BigInt, otherInspectorId)
      .query("UPDATE dbo.plans SET status='COMPLETED',qa_confirmed_at=SYSUTCDATETIME(),qa_confirmed_by=@head WHERE id=@id");
    expect((await loadInspectionReport(id))?.qaSummary).toMatchObject({
      totalSampled: 2, passCount: 2, rejectCount: 0, repairedCount: 1, pendingCount: 0, decision: "ACCEPT",
    });
    // A terminal rejection must still fail the sample, even on a closed plan.
    await pool.request().input("id", sql.BigInt, id).query(`
      UPDATE dbo.unit_inspections SET result='NOT_PASSED',action='REJECT'
      WHERE plan_id=@id AND serial_pump='QA-A' AND round_no=3
    `);
    expect((await loadInspectionReport(id))?.qaSummary).toMatchObject({
      totalSampled: 2, passCount: 1, rejectCount: 1, repairedCount: 0, decision: "REJECT",
    });
    const list = await loadReportsList({ q: "QA-A" });
    expect(list.reports).toContainEqual(expect.objectContaining({ id, qaDoneTotal: 2 }));
  }, 60_000);

  it("scopes QA queues and counts to the current assignment, including shared work and reassignment", async () => {
    const wo = randomUUID();
    const request = () => pool.request()
      .input("wo", sql.UniqueIdentifier, wo)
      .input("first", sql.BigInt, inspectorId)
      .input("second", sql.BigInt, otherInspectorId);
    const seed = await request().input("source", sql.BigInt, planId).query(`
      INSERT dbo.receipt_docs(doc_type,doc_no,doc_no_normalized,origin) VALUES ('PO','QA-SCOPE','QA-SCOPE','DOMESTIC');
      DECLARE @doc bigint = SCOPE_IDENTITY();
      INSERT dbo.plans(plan_no,receipt_doc_id,model_id,lot_qty,opened_by,qc_template_version_id,qc_percent,qc_required,status)
        SELECT 'QP-2611-0098',@doc,model_id,4,@first,qc_template_version_id,100,4,'QA_IN_PROGRESS'
        FROM dbo.plans WHERE id=@source;
      DECLARE @plan bigint = SCOPE_IDENTITY(), @old uniqueidentifier = NEWID();
      INSERT dbo.work_orders(id,plan_id,seq,wo_no,type,called_qty,called_date,qty_need,status,cancelled_at,cancelled_by)
        VALUES (@old,@plan,1,'QP-2611-0098-OLD','QA',4,GETDATE(),2,'CANCELLED',SYSUTCDATETIME(),@second),
               (@wo,@plan,2,'QP-2611-0098-QA','QA',4,GETDATE(),2,'IN_PROGRESS',NULL,NULL);
      INSERT dbo.work_order_assignees(work_order_id,slot,user_id,assigned_by) VALUES (@old,1,@first,@second);
      SELECT @plan AS id;
    `);
    const id = Number(seed.recordset[0].id);
    const mine = (me: string | null) => loadQaQueueData({ me, isHead: false });
    const team = () => loadQaQueueData({ me: otherInspectorId, isHead: true });
    expect((await team()).queue).toContainEqual(expect.objectContaining({ id, assignees: [] }));
    expect(await mine(null)).toMatchObject({ queue: [], inspectors: [], inProgressCount: 0 });
    expect((await mine(inspectorId)).queue.some(p => p.id === id)).toBe(false);
    await request().query("INSERT dbo.work_order_assignees(work_order_id,slot,user_id,assigned_by) VALUES (@wo,1,@second,@second)");
    expect((await mine(inspectorId)).queue.some(p => p.id === id)).toBe(false);
    expect((await mine(otherInspectorId)).queue.some(p => p.id === id)).toBe(true);
    await request().query("INSERT dbo.work_order_assignees(work_order_id,slot,user_id,assigned_by) VALUES (@wo,2,@first,@second)");
    const shared = await mine(inspectorId);
    expect(shared.inspectors).toEqual([]);
    expect(shared.queue.find(p => p.id === id)?.assignees).toMatchObject([{ userId: inspectorId }]);
    expect(shared.queue.every(p => p.assignees.some(a => a.userId === inspectorId))).toBe(true);
    expect(shared.inProgressCount).toBe(shared.queue.filter(p => p.status === "QA_IN_PROGRESS").length);
    expect((await team()).queue.find(p => p.id === id)?.assignees).toHaveLength(2);
    await request().query("DELETE FROM dbo.work_order_assignees WHERE work_order_id=@wo AND user_id=@first");
    expect((await mine(inspectorId)).queue.some(p => p.id === id)).toBe(false);
  }, 60_000);
});
