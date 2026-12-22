import "server-only";
import { isDemoMode } from "@/lib/db/config";
import type { Fields } from "@/lib/api/body";
import { getPool, sql } from "@/lib/db/pool";
import { DispatchError, type Side } from "@/lib/delegations/rules";
import { requireDispatch, type Actor } from "@/lib/delegations/store";
import { getPlanStore } from "@/lib/plans/runtime";
import { MAX_ASSIGNEES, minCallIn, type CallInInput } from "@/lib/plans/rules";
import { openWorkOrder, parseCount, workOrderErrorMessage, type WorkOrderField } from "@/lib/plans/work-orders";
import { calculateAqlSample, isValidAqlLevel } from "@/lib/qa/aql";
import { assignQaInspectors, loadActiveAqlRules } from "@/lib/qa/queue";

type Plan = CallInInput & { id: number; number: string; model: string; aql: string | null };
type Person = { id: string; name: string; orders: number; done: number; pending: number; shared: number };

export async function dispatchOptions(actor: Actor, side: Side, id: number) {
  await requireDispatch(actor, id, side);
  if (isDemoMode()) return (await import("./memory")).options(actor, side, id);
  const pool = await getPool();
  const [plans, people, rules] = await Promise.all([
    pool.request().query<Plan>(`
      SELECT p.id, p.plan_no AS [number], m.code AS model, p.lot_qty AS lotQty,
        p.lot_called_total AS lotCalledTotal, p.qc_required AS qcRequired, p.qc_done_total AS qcDoneBefore,
        (SELECT ISNULL(MAX(w.seq),0)+1 FROM dbo.work_orders w WHERE w.plan_id=p.id) AS nextSeq,
        COALESCE(p.aql_level,m.default_aql_level) AS aql
      FROM dbo.plans p JOIN dbo.models m ON m.id=p.model_id WHERE ${side === "QC" ?
        "p.status IN ('OPEN','ASSIGNED','QC_IN_PROGRESS','QC_REVIEW') AND p.lot_qty>p.lot_called_total" :
        `p.status IN ('QA_PENDING','QA_IN_PROGRESS') AND NOT EXISTS (
          SELECT 1 FROM dbo.work_orders w WHERE w.plan_id=p.id AND w.type='QA' AND w.status<>'CANCELLED'
          AND (w.status<>'IN_PROGRESS' OR w.qty_done>0 OR w.delegation_id IS NOT NULL OR
            EXISTS (SELECT 1 FROM dbo.work_order_assignees a WHERE a.work_order_id=w.id)))`}
      ORDER BY p.id DESC`),
    pool.request().input("role", sql.VarChar(16), side + "_INSPECTOR").query<Person>(`
      SELECT CAST(u.id AS varchar(20)) AS id, u.full_name AS name, totals.orders, ISNULL(totals.done,0) AS done,
             ISNULL(totals.pending,0) AS pending, ISNULL(totals.shared,0) AS shared
      FROM dbo.users u JOIN dbo.user_roles r ON u.id=r.user_id
      OUTER APPLY (
        SELECT COUNT(*) AS orders, SUM(i.qty) AS done, SUM(CASE WHEN a.target_qty IS NULL THEN 1 ELSE 0 END) AS shared,
               SUM(CASE WHEN a.target_qty>i.qty THEN a.target_qty-i.qty ELSE 0 END) AS pending
        FROM dbo.work_order_assignees a JOIN dbo.work_orders w ON w.id=a.work_order_id
        OUTER APPLY (SELECT COUNT(*) AS qty FROM dbo.unit_inspections x WHERE x.work_order_id=w.id
          AND x.inspector_id=a.user_id AND x.status='COMPLETED' AND x.parent_inspection_id IS NULL) i
        WHERE a.user_id=u.id AND w.status IN ('IN_PROGRESS','RETURNED') AND w.type ${side === "QC" ? "<>" : "="} 'QA'
      ) totals WHERE u.is_active=1 AND r.role=@role ORDER BY totals.orders,u.full_name`),
    side === "QA" ? loadActiveAqlRules(pool) : undefined,
  ]);
  return { side, id, people: people.recordset, plans: plans.recordset.map(p => ({
    id: Number(p.id), number: p.number, model: p.model, aql: side === "QA" ? p.aql : null,
    remaining: p.lotQty - p.lotCalledTotal,
    minimum: side === "QC" ? Math.max(1, minCallIn(p)) : null,
    need: side === "QC" ? Math.max(0, p.qcRequired - p.qcDoneBefore) :
      (isValidAqlLevel(p.aql) ? calculateAqlSample(p.aql, p.lotQty, rules)?.qaRequired ?? null : null),
  })) };
}

export async function dispatch(actor: Actor, actorName: string, side: Side, id: number, fields: Fields) {
  const { issuerId } = await requireDispatch(actor, id, side);
  const planId = Number(fields.get("planId"));
  const ids = fields.all("inspector");
  const demo = isDemoMode();
  const qty = ids.map(uid => parseCount(fields.get("qty_" + uid)));
  if (!Number.isSafeInteger(planId) || planId < 1 || fields.text("confirmed") !== "yes" ||
      !ids.length || ids.length > (side === "QA" ? 5 : MAX_ASSIGNEES) || new Set(ids).size !== ids.length ||
      ids.some(uid => !uid || (!demo && !/^[1-9]\d{0,14}$/.test(uid))) || qty.some(n => n === null || !Number.isInteger(n) || n < 1)) {
    throw new DispatchError("กรุณาตรวจสอบแผน ผู้ตรวจ และจำนวนเครื่อง", 422);
  }
  const detail = { delegationId: id, issuerId, side, planId, assignees: ids, targets: qty };
  if (side === "QA") {
    const result = await assignQaInspectors({ planId, actorName, actorId: actor.id, delegationId: id,
      assignees: ids.map((userId, index) => ({ userId, targetQty: qty[index] })) });
    if (result.kind !== "assigned") {
      throw new DispatchError(result.kind === "invalid_assignees" ? result.message :
        result.kind === "missing_aql" ? "ยังไม่ได้กำหนด AQL กรุณาติดต่อ Admin" : "ไม่สามารถจ่ายงาน QA ในสถานะนี้", 422);
    }
    return { ...detail, orderId: result.qaWorkOrderId, woNo: result.qaWorkOrderNo };
  }
  const requestId = fields.text("requestId");
  const calledDate = fields.text("calledDate");
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requestId) || !Number.isFinite(Date.parse(calledDate))) {
    throw new DispatchError("กรุณาตรวจสอบวันที่และโหลดแบบฟอร์มใหม่", 422);
  }
  const result = await openWorkOrder(getPlanStore(), {
    planId, calledDate, calledQty: parseCount(fields.get("calledQty")), remarks: fields.get("remarks"),
    assignees: ids, assigneeTargets: qty,
  }, { actorId: actor.id, dispatch: { grantId: id, requestId } });
  if (result.kind === "invalid") {
    const key = Object.keys(result.errors)[0] as WorkOrderField;
    throw new DispatchError(workOrderErrorMessage(key, result.errors[key]!, result), 422);
  }
  if (result.kind !== "opened") throw new DispatchError("ไม่สามารถเปิดใบงานในแผนนี้", 409);
  return { ...detail, orderId: result.id, woNo: result.woNo };
}
