import "server-only";
import { isDemoMode } from "@/lib/db/config";
import type { Role } from "@/lib/auth/types";
import { sql, getPool } from "@/lib/db/pool";
import { active, eligible, managerSql } from "@/lib/delegations/lock";
import { DispatchError, expired, inspectorSides, managedSides, type Side } from "@/lib/delegations/rules";

export type Actor = { id: string; roles: readonly Role[] };
export type Grant = {
  id: number; side: Side; endingSoon: boolean; delegateId: string; delegate: string; issuer: string; mine: boolean; owner: boolean;
  start: string; end: string; reason: string | null; state: "active" | "scheduled" | "ended" | "revoked" | "suspended";
};

export async function overview(actor: Actor, brief: boolean) {
  if (isDemoMode()) return (await import("./memory")).overview(actor, brief);
  const pool = await getPool();
  const manages = brief ? [] : managedSides(actor.roles);
  const receives = inspectorSides(actor.roles);
  const req = pool.request().input("actor", sql.BigInt, actor.id);
  for (const side of ["QC", "QA"] as const) {
    req.input("manage" + side, sql.Bit, manages.includes(side));
    req.input("receive" + side, sql.Bit, receives.includes(side));
  }
  const result = await req.query<Grant>(`
    SELECT d.id, d.side, CAST(d.delegate_id AS varchar(20)) AS delegateId, u.full_name AS delegate, g.full_name AS issuer,
      CAST(CASE WHEN d.delegate_id=@actor THEN 1 ELSE 0 END AS bit) AS mine,
      CAST(CASE WHEN d.granted_by=@actor THEN 1 ELSE 0 END AS bit) AS owner,
      CAST(CASE WHEN d.ends_at<=DATEADD(DAY,1,SYSUTCDATETIME()) THEN 1 ELSE 0 END AS bit) AS endingSoon,
      d.starts_at AS [start], d.ends_at AS [end],
      CASE WHEN m.can_manage=1 THEN d.reason END AS reason,
      CASE WHEN d.revoked_at IS NOT NULL THEN 'revoked' WHEN d.ends_at<=SYSUTCDATETIME() THEN 'ended'
        WHEN NOT (${eligible}) THEN 'suspended' WHEN d.starts_at>SYSUTCDATETIME() THEN 'scheduled' ELSE 'active' END AS state
    FROM dbo.work_order_delegations d JOIN dbo.users u ON u.id=d.delegate_id JOIN dbo.users g ON g.id=d.granted_by
    CROSS APPLY (SELECT CASE WHEN d.side='QC' THEN @manageQC ELSE @manageQA END AS can_manage) m
    WHERE (m.can_manage=1 OR (d.delegate_id=@actor AND
      CASE WHEN d.side='QC' THEN @receiveQC ELSE @receiveQA END=1))
    ${brief ? "AND d.revoked_at IS NULL AND d.ends_at > SYSUTCDATETIME()" : ""}
    ORDER BY d.starts_at DESC`);
  const candidates = manages.length ? (await pool.request().input("actor", sql.BigInt, actor.id)
    .input("qc", sql.Bit, manages.includes("QC")).input("qa", sql.Bit, manages.includes("QA"))
    .query<{ id: string; name: string; side: Side }>(`
      SELECT CAST(u.id AS varchar(20)) AS id, u.full_name AS name, LEFT(r.role,2) AS side
      FROM dbo.users u JOIN dbo.user_roles r ON u.id=r.user_id WHERE u.is_active=1 AND u.id<>@actor
        AND ((@qc=1 AND r.role='QC_INSPECTOR') OR (@qa=1 AND r.role='QA_INSPECTOR')) ORDER BY u.full_name`)).recordset : [];
  return { grants: result.recordset, candidates, manages, admin: actor.roles.includes("ADMIN") };
}

export async function requireDispatch(actor: Actor, id: number, side: Side) {
  if (!inspectorSides(actor.roles).includes(side)) throw new DispatchError(expired);
  if (isDemoMode()) return (await import("./memory")).authorize(actor.id, side, id);
  const pool = await getPool();
  const row = (await pool.request().input("actor", sql.BigInt, actor.id).input("id", sql.Int, id)
    .input("side", sql.Char(2), side).query<{ issuerId: string }>(`
      SELECT CAST(d.granted_by AS varchar(20)) AS issuerId FROM dbo.work_order_delegations d
      WHERE d.id=@id AND d.side=@side AND d.delegate_id=@actor AND ${active}`)).recordset[0];
  if (!row) throw new DispatchError(expired);
  return row;
}

export async function saveGrant(actor: Actor, side: Side, input: {
  id?: number; delegate: string; start: Date; end: Date; reason: string;
}) {
  if (!managedSides(actor.roles).includes(side)) throw new DispatchError("ไม่มีสิทธิ์มอบหมายในฝ่ายนี้");
  if (isDemoMode()) return (await import("./memory")).save(actor, side, input);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const result = await new sql.Request(tx).input("actor", sql.BigInt, actor.id)
      .input("role", sql.VarChar(16), actor.roles.includes("ADMIN") ? "ADMIN" : side + "_HEAD")
      .input("id", sql.Int, input.id ?? null).input("side", sql.Char(2), side)
      .input("who", sql.BigInt, input.delegate).input("start", sql.DateTime2, input.start)
      .input("finish", sql.DateTime2, input.end).input("reason", sql.NVarChar(400), input.reason)
      .query<{ id: number }>(`
        IF @actor=@who OR NOT ${managerSql("@actor", "@role")}
          OR NOT EXISTS (SELECT 1 FROM dbo.users u JOIN dbo.user_roles r ON u.id=r.user_id
          WHERE u.id=@who AND u.is_active=1 AND r.role=@side+'_INSPECTOR') RETURN;
        IF EXISTS (SELECT 1 FROM dbo.work_order_delegations WITH (UPDLOCK,HOLDLOCK)
          WHERE side=@side AND revoked_at IS NULL AND starts_at<@finish AND ends_at>@start
            AND (@id IS NULL OR id<>@id)) RETURN;
        IF @id IS NULL
          INSERT INTO dbo.work_order_delegations(side,granted_by,grant_role,delegate_id,starts_at,ends_at,reason,updated_by)
          OUTPUT inserted.id VALUES(@side,@actor,@role,@who,@start,@finish,@reason,@actor);
        ELSE
          UPDATE dbo.work_order_delegations SET starts_at=@start,ends_at=@finish,reason=@reason,updated_by=@actor,updated_at=SYSUTCDATETIME()
          OUTPUT inserted.id WHERE id=@id AND side=@side AND delegate_id=@who AND revoked_at IS NULL
            AND ends_at>SYSUTCDATETIME() AND (granted_by=@actor OR @role='ADMIN');`);
    const saved = result.recordset?.[0];
    if (!saved) throw new DispatchError("ช่วงเวลาซ้อนกับการมอบหมายเดิม หรือผู้ใช้และสิทธิ์มีการเปลี่ยนแปลง", 409);
    await tx.commit();
    return saved.id;
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  }
}

export async function revoke(actor: Actor, id: number, side: Side) {
  if (!managedSides(actor.roles).includes(side)) throw new DispatchError("ไม่มีสิทธิ์ถอนการมอบหมาย");
  if (isDemoMode()) return (await import("./memory")).revoke(actor, side, id);
  const pool = await getPool();
  const result = await pool.request().input("actor", sql.BigInt, actor.id).input("id", sql.Int, id)
    .input("side", sql.Char(2), side)
    .input("role", sql.VarChar(16), actor.roles.includes("ADMIN") ? "ADMIN" : side + "_HEAD").query(`
      UPDATE dbo.work_order_delegations SET updated_by=@actor,updated_at=SYSUTCDATETIME(),revoked_by=@actor,revoked_at=SYSUTCDATETIME()
      OUTPUT inserted.id WHERE side=@side AND id=@id AND revoked_at IS NULL AND ends_at>SYSUTCDATETIME()
        AND (granted_by=@actor OR @role='ADMIN') AND ${managerSql("@actor", "@role")}`);
  if (!result.recordset.length) throw new DispatchError("ถอนสิทธิ์ได้เฉพาะผู้มอบหมายหรือ Admin สำหรับรายการที่ยังไม่สิ้นสุด");
}
