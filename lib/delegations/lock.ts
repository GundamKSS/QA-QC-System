import { delegationSchema } from "@/lib/delegations/schema";
import "server-only";
import { sql } from "@/lib/db/pool";
import { adminOnly, DispatchError, expired, type Side } from "@/lib/delegations/rules";

// Match resolveEffectiveRoles for management only. Recipients still need the actual inspector role.
export function managerSql(user: "@actor" | "d.granted_by", role: "@role" | "d.grant_role" | "'ADMIN'") {
  return `EXISTS (SELECT 1 FROM dbo.users manager
    WHERE manager.id=${user} AND manager.is_active=1 AND (
      (manager.source='CENTRAL' AND manager.program_role='DEV')
      OR EXISTS (SELECT 1 FROM dbo.user_roles mr WHERE mr.user_id=manager.id AND mr.role=${role})
    ))`;
}

export const eligible = `
  EXISTS (SELECT 1 FROM dbo.users u JOIN dbo.user_roles r ON r.user_id=u.id
    WHERE u.id=d.delegate_id AND u.is_active=1 AND r.role=d.side+'_INSPECTOR')
  AND ${managerSql("d.granted_by", "d.grant_role")}`;
export const active = `d.revoked_at IS NULL AND d.starts_at<=SYSUTCDATETIME()
  AND d.ends_at>SYSUTCDATETIME() AND ${eligible}`;

// The assignment and its authorization commit together, including when a form sat open past expiry.
export async function bindDelegation(tx: sql.Transaction, id: number, actor: string, side: Side, order: string) {
  const result = await new sql.Request(tx).input("id", sql.Int, id).input("actor", sql.BigInt, actor)
    .input("side", sql.Char(2), side).input("wo", sql.UniqueIdentifier, order).query(`
      UPDATE w SET delegation_id=d.id, updated_by=@actor, updated_at=SYSUTCDATETIME()
        OUTPUT inserted.delegation_id
        FROM dbo.work_orders w JOIN dbo.work_order_delegations d WITH (UPDLOCK,HOLDLOCK) ON d.id=@id
       WHERE w.id=@wo AND w.delegation_id IS NULL AND d.delegate_id=@actor AND d.side=@side AND ${active}
         AND NOT EXISTS (
           SELECT 1 FROM dbo.work_order_assignees a WHERE a.work_order_id=w.id
             AND NOT EXISTS (SELECT 1 FROM dbo.users u WITH (HOLDLOCK) JOIN dbo.user_roles r WITH (HOLDLOCK) ON r.user_id=u.id
               WHERE u.id=a.user_id AND u.is_active=1 AND r.role=d.side+'_INSPECTOR')
         )`);
  if (!result.recordset.length) throw new DispatchError(expired);
}

export async function checkCorrection(tx: sql.Transaction, order: string, actor: string | null, initial = false) {
  const { linked, ready } = await delegationSchema(tx);
  if (initial && !ready) throw new DispatchError("กรุณาอัปเดตฐานข้อมูล 042 ก่อนจ่ายงานแทน", 503);
  if (!linked) return;
  const row = (await new sql.Request(tx).input("wo", sql.UniqueIdentifier, order).input("actor", sql.BigInt, actor)
    .query<{ delegated: boolean; busy: boolean; admin: boolean }>(`
      SELECT CASE WHEN w.delegation_id IS NULL THEN 0 ELSE 1 END AS delegated,
        CASE WHEN w.status <> 'IN_PROGRESS' OR w.qty_done>0 OR EXISTS (
          SELECT 1 FROM dbo.work_order_assignees WHERE work_order_id=w.id)
          OR EXISTS (SELECT 1 FROM dbo.unit_inspections WHERE work_order_id=w.id AND status IN ('IN_PROGRESS','COMPLETED'))
          THEN 1 ELSE 0 END AS busy,
        CASE WHEN ${managerSql("@actor", "'ADMIN'")} THEN 1 ELSE 0 END AS admin
      FROM dbo.work_orders w WITH (UPDLOCK,HOLDLOCK) WHERE w.id=@wo`)).recordset[0];
  if (!row || (initial && (row.busy || row.delegated))) throw new DispatchError("ใบงานนี้จ่ายงานแล้วหรือสถานะเปลี่ยนไป", 409);
  if (row.delegated && !row.admin) throw new DispatchError(adminOnly);
}
