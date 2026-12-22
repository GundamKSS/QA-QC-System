import { delegationSchema } from "@/lib/delegations/schema";
import { revalidatePath } from "next/cache";
import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { readQuery } from "@/lib/api/query";
import { apiData, apiError, apiJson } from "@/lib/api/response";
import { audit, auditContext } from "@/lib/auth/audit";
import { getPool } from "@/lib/db/pool";
import { dbConfigured, isDemoMode } from "@/lib/db/config";
import { dispatch, dispatchOptions } from "@/lib/delegations/dispatch";
import { DispatchError, timeWindow } from "@/lib/delegations/rules";
import { overview, revoke, saveGrant } from "@/lib/delegations/store";
import { actorIdOf, NO_ACCOUNT, revalidateWorkOrders } from "@/lib/plans/api";

const notReady = "ยังไม่เปิดใช้การมอบหมายชั่วคราว กรุณาให้ผู้ดูแลอัปเดตฐานข้อมูล 042";

function grantId(raw: unknown) {
  if (typeof raw !== "string" || !/^[1-9]\d{0,9}$/.test(raw) || Number(raw)>2147483647) {
    throw new DispatchError("เลขที่การมอบหมายไม่ถูกต้อง", 422);
  }
  return Number(raw);
}

export async function GET(request: Request) {
  const guard = await guardApi(request, { page: "jobs", returnTo: "/delegations" });
  if ("response" in guard) return guard.response;
  try {
    if (!dbConfigured() && !isDemoMode()) return apiError(503, "การมอบหมายต้องเชื่อมต่อฐานข้อมูล");
    const id = await actorIdOf(guard.user);
    if (!id) return apiError(403, NO_ACCOUNT);
    const actor = { id, roles: guard.user.roles };
    const query = readQuery(request);
    if (dbConfigured() && !(await delegationSchema(await getPool())).ready) {
      if (query.brief === "1" && query.id === undefined) return apiData({ grants: [] });
      return apiError(503, notReady);
    }
    if (query.id !== undefined) {
      if (query.side !== "QC" && query.side !== "QA") return apiError(422, "กรุณาระบุฝ่าย");
      return apiData(await dispatchOptions(actor, query.side, grantId(query.id)));
    }
    return apiData(await overview(actor, query.brief === "1"));
  } catch (error) {
    if (error instanceof DispatchError) return apiError(error.status, error.message);
    return dbFailure(error, "delegations");
  }
}

export async function POST(request: Request) {
  const guard = await guardApi(request, { page: "jobs", returnTo: "/delegations" });
  if ("response" in guard) return guard.response;
  const fields = await readFields(request);
  const side = fields.text("side");
  const action = fields.text("action");
  if (side !== "QC" && side !== "QA") return apiError(422, "กรุณาระบุฝ่าย");
  try {
    if (!dbConfigured() && !isDemoMode()) return apiError(503, "การมอบหมายต้องเชื่อมต่อฐานข้อมูล");
    if (dbConfigured() && !(await delegationSchema(await getPool())).ready) return apiError(503, notReady);
    const user = guard.user;
    const actorId = await actorIdOf(user);
    if (!actorId) return apiError(403, NO_ACCOUNT);
    const actor = { id: actorId, roles: user.roles };
    const by = { userId: user.id, employeeCode: user.employeeCode };
    const context = auditContext(request.headers);
    if (action === "dispatch") {
      const result = await dispatch(actor, user.fullName, side, grantId(fields.text("id")), fields);
      audit({ ...by, action: side === "QA" ? "qa.assign_inspectors" : "work_order.open",
        entity: { type: "work_orders", id: result.orderId }, after: result }, context);
      revalidateWorkOrders(result.planId);
      if (side === "QA") revalidatePath("/qa-queue");
      return apiJson({ status: "done", message: "จ่ายงานแล้ว · " + result.woNo });
    }
    if (action === "revoke") {
      const id = grantId(fields.text("id"));
      await revoke(actor, id, side);
      audit({ ...by, action: "work_order.revoke", entity: { type: "work_order_delegations", id: String(id) }, detail: { side } }, context);
      return apiJson({ status: "done", message: "ถอนสิทธิ์แล้ว" });
    }
    if (action !== "create" && action !== "edit") return apiError(422, "คำสั่งไม่ถูกต้อง");
    const reason = fields.text("reason").trim();
    const delegate = fields.text("delegate");
    if (!reason || reason.length>400 || !delegate || (dbConfigured() && !/^[1-9]\d{0,17}$/.test(delegate)) || delegate === actorId) return apiError(422, "กรุณาเลือกผู้รับและระบุเหตุผล");
    const window = timeWindow(fields.text("start"), fields.text("end"));
    const id = await saveGrant(actor, side, { ...window, reason, delegate, id: action === "edit" ? grantId(fields.text("id")) : undefined });
    audit({ ...by, action: "work_order.delegate", entity: { type: "work_order_delegations", id: String(id) },
      after: { side, delegate, action, start: window.start.toISOString(), end: window.end.toISOString() } }, context);
    return apiJson({ status: "done", message: "บันทึกการมอบหมายแล้ว" });
  } catch (error) {
    if (error instanceof DispatchError) return apiError(error.status, error.message);
    return dbFailure(error, "delegation action");
  }
}
