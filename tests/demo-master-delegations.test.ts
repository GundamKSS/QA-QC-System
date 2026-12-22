import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFields } from "@/lib/api/body";
import { dispatch, dispatchOptions } from "@/lib/delegations/dispatch";
import { overview, requireDispatch, revoke, saveGrant } from "@/lib/delegations/store";
import { getInspectionStore } from "@/lib/inspections/runtime";
import { loadMasterCounts } from "@/lib/master/counts";
import { assignModelChecklistTemplate, loadModelChecklistPayload, saveModelChecklist, switchChecklistTemplateVersion } from "@/lib/master/model-checklists";
import { MASTERS, masterBySlug } from "@/lib/master/registry";
import { createMaster, getMaster, listMaster, poolDb, setMasterActive, updateMaster } from "@/lib/master/repo";
import { getPlanStore } from "@/lib/plans/runtime";
import { openPlan } from "@/lib/plans/service";
import { assignQaInspectors, updatePlanAndModelAql } from "@/lib/qa/queue";

beforeEach(() => {
  vi.stubEnv("QCHECK_AUTH", "mock");
  vi.stubEnv("DB_SERVER", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const admin = { id: "u-admin-0001", roles: ["ADMIN"] } as const;
const boss = { id: "u-trw1002", roles: ["QC_HEAD"] } as const;
const head = { id: "u-trw2003", roles: ["QA_HEAD"] } as const;
const qc = { id: "u-qc-1001", roles: ["QC_INSPECTOR"] } as const;
const qa = { id: "u-qa-2002", roles: ["QA_INSPECTOR"] } as const;
const fields = (data: object) => readFields(new Request("http://localhost/api/delegations", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
}));
const windowFor = (delegate: string) => ({
  delegate, start: new Date(Date.now()-60000), end: new Date(Date.now()+60000), reason: "ทดแทนวันลา",
});
async function plan(docNo: string, modelId = 1) {
  const result = await openPlan(getPlanStore(), {
    docType: "INVOICE", docNo, vendorId: 1, modelId, lotQty: 10, invoiceDate: "2026-10-01", expectedSkuCount: 1,
  }, { actorId: admin.id, now: new Date("2026-10-21T03:00:00Z") });
  if (result.kind !== "opened") throw new Error(result.kind);
  return result.planId;
}

it("filters grants by side, protects the reason, checks scheduled and expired windows on use", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
  const input = windowFor(qc.id);
  await expect(saveGrant(head,"QC",input)).rejects.toMatchObject({ status: 403 });
  await expect(saveGrant(boss,"QC",windowFor(qa.id))).rejects.toMatchObject({ status: 409 });
  const id = await saveGrant(boss,"QC",{ ...input, start: new Date(Date.now()+1000) });
  await expect(requireDispatch(qc,id,"QC")).rejects.toMatchObject({ status: 403 });
  expect((await overview(qc,true)).grants).toMatchObject([{ id, reason: null, state: "scheduled" }]);
  expect((await overview(head,false)).grants).toHaveLength(0);
  await expect(saveGrant(admin,"QC",input)).rejects.toMatchObject({ status: 409 });
  await saveGrant(boss,"QC",{ ...input, id });
  await expect(requireDispatch(qc,id,"QC")).resolves.toMatchObject({ issuerId: boss.id });
  vi.setSystemTime(+input.end);
  await expect(requireDispatch(qc,id,"QC")).rejects.toMatchObject({ status: 403 });
  expect((await overview(qc,true)).grants).toHaveLength(0);
});

it("dispatches both sides, blocks stale forms, and allows only admin to correct delegated work", async () => {
  const store = getPlanStore();
  const planId = await plan("D-001");
  const id = await saveGrant(boss,"QC",windowFor(qc.id));
  expect((await dispatchOptions(qc,"QC",id)).plans.some(p => p.id === planId)).toBe(true);
  const data = await fields({ planId, confirmed: "yes", requestId: crypto.randomUUID(),
    calledDate: "2026-10-21", calledQty: 10, inspector: [qc.id], ["qty_"+qc.id]: 10 });
  const result = await dispatch(qc,"QC","QC",id,data);
  await expect(dispatch(qc,"QC","QC",id,data)).rejects.toMatchObject({ status: 409 });
  await revoke(admin,id,"QC");
  await expect(dispatch(qc,"QC","QC",id,data)).rejects.toMatchObject({ status: 403 });
  await expect(store.cancelWorkOrder(result.orderId,{ by: boss.id, reason: "test" })).rejects.toMatchObject({ status: 403 });
  const change = { assigneeIds: [qc.id], by: admin.id };
  expect((await store.setAssignees(result.orderId,change)).kind).toBe("saved");
  store.recordQcDone?.(result.orderId, ["A","B","C"]);
  await store.submitPlanToQa(planId,{ from: (await store.getPlan(planId))!.status, by: boss.id });
  await updatePlanAndModelAql({ planId, actorId: head.id, aqlLevel: "NORMAL", saveAsModelDefault: false });
  const qaId = await saveGrant(head,"QA",windowFor(qa.id));
  const qaData = await fields({ planId, confirmed: "yes", inspector: [qa.id], ["qty_"+qa.id]: 3 });
  await dispatch(qa,"QA","QA",qaId,qaData);
  await expect(dispatch(qa,"QA","QA",qaId,qaData)).rejects.toMatchObject({status:409});
  await revoke(head,qaId,"QA");
  const update = { planId, actorName: "Head", assignees: [{ userId: qa.id, targetQty: 3 }] };
  await expect(assignQaInspectors({ ...update, actorId: head.id })).rejects.toMatchObject({status:403});
  expect((await assignQaInspectors({ ...update, actorId: admin.id })).kind).toBe("assigned");
});

it("counts every master, filters literal searches and synchronizes active vendors with plan entry", async () => {
  const result = await loadMasterCounts();
  if (result.kind !== "counted") throw new Error(result.kind);
  expect(Object.keys(result.payload.counts)).toEqual(MASTERS.map(d => d.slug));
  const db = poolDb(), def = masterBySlug("vendors")!;
  const values = { name: "Vendor-50%", country: "TH" };
  const id = await createMaster(db,def,values,admin.id);
  await expect(createMaster(db,def,values,admin.id)).rejects.toMatchObject({ number: 2627 });
  expect((await listMaster(db,def,{q:"50%"})).total).toBe(1);
  await updateMaster(db,def,id,{ ...values, name: "Changed" },admin.id);
  expect(await getPlanStore().findVendor(id)).toMatchObject({name:"Changed"});
  await setMasterActive(db,def,id,false,admin.id);
  expect((await getPlanStore().listOpenOptions()).vendors.some(v => v.id === id)).toBe(false);
  expect((await listMaster(db,def,{status:"inactive"})).rows.map(r=>r.id)).toContain(id);
  await setMasterActive(db,def,id,true,admin.id);
  expect((await getPlanStore().listOpenOptions()).vendors.some(v => v.id === id)).toBe(true);
});

it("shares new models, template versions and AQL rules with inspection and QA", async () => {
  const db = poolDb(), def = masterBySlug("models")!;
  const values = { ...(await getMaster(db,def,1))!.values, code: "NEW-MODEL" };
  await expect(createMaster(db,def,{ ...values, brand_id: 99999 },admin.id)).rejects.toMatchObject({number:547});
  const modelId = await createMaster(db,def,values,admin.id);
  const planId = await plan("D-002",modelId);
  const items = (title: string) => [{ title, topicCode: null, inputType:"PASS_FAIL" as const, isRequired:true,
    photoRule:"NONE" as const, videoRule:"NONE" as const, animationType:"GENERAL_CHECK" as const, helpText:null }];
  const first = await saveModelChecklist(admin.id,{ isNewTemplate:true, role:"QC", templateCode:"NEW-QC", items:items("First") });
  if (!first) throw new Error("no template");
  const { templateId, versionId } = first;
  await assignModelChecklistTemplate(boss.id,{ modelId, templateId, role:"QC" });
  expect((await getMaster(db,def,modelId))?.values.qc_template_id).toBe(templateId);
  await saveModelChecklist(admin.id,{ templateId, role:"QC", items:items("Second") });
  expect((await getInspectionStore().getTemplate(planId,"QC"))?.items[0].title).toBe("Second");
  await switchChecklistTemplateVersion(admin.id,{templateId, versionId});
  expect((await loadModelChecklistPayload({modelId})).items[0].title).toBe("First");
  expect((await getInspectionStore().getTemplate(planId,"QC"))?.items[0].title).toBe("First");
  const aql = masterBySlug("aql-table")!;
  const rule = (await listMaster(db,aql,{level:"NORMAL"})).rows.find(r=>Number(r.values.lot_min)<=10 && Number(r.values.lot_max)>=10)!;
  await updateMaster(db,aql,rule.id,{ ...rule.values, sample_size: 4 },admin.id);
  expect(await updatePlanAndModelAql({planId,actorId:head.id,aqlLevel:"NORMAL"})).toMatchObject({kind:"invalid_status"});
  await getPlanStore().submitPlanToQa(planId,{from:"OPEN",by:boss.id});
  expect(await updatePlanAndModelAql({planId,actorId:head.id,aqlLevel:"NORMAL"})).toMatchObject({qaRequired:4});
});
