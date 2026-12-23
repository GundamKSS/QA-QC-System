import "server-only";
import { canAccessPage } from "@/lib/auth/page-access";
import type { SessionUser } from "@/lib/auth/types";
import { resolveActorId } from "@/lib/db/actor";
import { dbConfigured } from "@/lib/db/config";
import { CORRECTION_ACTION, parseAdminOrderFlag } from "@/lib/inspections/correction";
import { parseQaReworkFlag } from "@/lib/inspections/rework";
import { getPool, sql } from "@/lib/db/pool";
import { getPlanStore } from "@/lib/plans/runtime";
import { QA_HEAD_WORKSPACE_HREF, workQueueHref } from "@/lib/plans/qa-links";
import { computeCorrectionOverdue, parseReturnedForCorrection } from "@/lib/reports/workflow-rules";
import type { PlanStore } from "@/lib/plans/store";
import { loadNotificationReads, type NotificationReadStore } from "./read-store";
import type { NotificationSnapshot, WorkNotification } from "./types";
import { workNotifications } from "./work";

type NotificationDependencies = {
  store: Pick<PlanStore, "jobs">;
  resolveUserId: (sessionId: string) => Promise<string | null>;
  readStore?: Pick<NotificationReadStore, "load">;
};

async function loadHandoverNotifications(user: SessionUser): Promise<WorkNotification[]> {
  if (!dbConfigured()) return [];
  const isAdmin = user.roles.includes("ADMIN");
  const isQcHead = user.roles.includes("QC_HEAD") || isAdmin;
  const isQaHead = user.roles.includes("QA_HEAD") || isAdmin;
  if (!isQcHead && !isQaHead) return [];

  try {
    const pool = await getPool();
    const res = await pool.request().query<{
      plan_id: number;
      plan_no: string;
      status: string;
      model_code: string;
      qa_accepted_at: Date | null;
      qa_accepted_by_name: string | null;
      qa_confirmed_at: Date | null;
      qa_confirmed_by_name: string | null;
      submitted_at: Date | null;
      rework_count: number;
    }>(`
      SELECT TOP (25)
        p.id AS plan_id,
        p.plan_no,
        p.status,
        m.code AS model_code,
        p.qa_accepted_at,
        acc.full_name AS qa_accepted_by_name,
        p.qa_confirmed_at,
        conf.full_name AS qa_confirmed_by_name,
        (
          SELECT TOP (1) psh.at
            FROM dbo.plan_status_history psh
           WHERE psh.plan_id = p.id AND psh.to_status = 'QA_PENDING'
           ORDER BY psh.id DESC
        ) AS submitted_at,
        (
          SELECT COUNT(*)
            FROM dbo.unit_inspections ui
           WHERE ui.plan_id = p.id
             AND ui.status = 'COMPLETED'
             AND ui.result = 'NOT_PASSED'
             AND ui.action = 'REWORK'
             AND NOT EXISTS (
               SELECT 1 FROM dbo.unit_inspections child
                WHERE child.parent_inspection_id = ui.id
                  AND child.status IN ('COMPLETED', 'IN_PROGRESS')
             )
        ) AS rework_count
      FROM dbo.plans p
      JOIN dbo.models m ON m.id = p.model_id
      LEFT JOIN dbo.users acc ON acc.id = p.qa_accepted_by
      LEFT JOIN dbo.users conf ON conf.id = p.qa_confirmed_by
      WHERE p.status IN ('QA_PENDING', 'QA_IN_PROGRESS', 'REPORT_REVIEW')
         OR (p.status = 'COMPLETED' AND p.qa_confirmed_at >= DATEADD(day, -3, SYSUTCDATETIME()))
      ORDER BY p.updated_at DESC
    `);

    const items: WorkNotification[] = [];
    for (const r of res.recordset) {
      if (isQaHead && r.status === "REPORT_REVIEW") {
        const at = new Date().toISOString();
        items.push({
          id: `report-review:pending:${r.plan_id}`,
          workOrderId: `${r.plan_no}-RPT`,
          kind: "qa_handover",
          status: "IN_PROGRESS",
          title: "มีรายงานรอตรวจทานและอนุมัติ",
          body: `แผน ${r.plan_no} (${r.model_code}) · เข้าสู่ขั้นตอนรออนุมัติ Report แล้ว`,
          href: `/plans/${r.plan_id}/report`,
          createdAt: at,
          woNo: `${r.plan_no}-RPT`,
          modelCode: r.model_code,
          calledDate: at.slice(0, 10),
          qtyNeed: 0,
          qtyDone: 0,
          type: "QA",
        });
      }

      if (isQaHead && r.status === "QA_PENDING") {
        const at = r.submitted_at ? new Date(r.submitted_at).toISOString() : new Date().toISOString();
        items.push({
          id: `qa-handover:pending:${r.plan_id}`,
          workOrderId: `${r.plan_no}-QA`,
          kind: "qa_handover",
          status: "IN_PROGRESS",
          title: "มีแผนตรวจใหม่จาก QC รอรับงาน",
          body: `${r.plan_no} · ${r.model_code} · กดรับงานและจ่ายงานให้ผู้ตรวจ QA`,
          // Head QA accepts/assigns from the QA tab of /plans — /qa-queue is the inspectors' job list.
          href: QA_HEAD_WORKSPACE_HREF,
          createdAt: at,
          woNo: `${r.plan_no}-QA`,
          modelCode: r.model_code,
          calledDate: at.slice(0, 10),
          qtyNeed: 0,
          qtyDone: 0,
          type: "QA",
        });
      }

      if (isQcHead && r.qa_accepted_at && r.status === "QA_IN_PROGRESS") {
        const at = new Date(r.qa_accepted_at).toISOString();
        items.push({
          id: `qa-handover:accepted:${r.plan_id}:${at.slice(0, 19)}`,
          workOrderId: `${r.plan_no}-QA`,
          kind: "qa_handover",
          status: "IN_PROGRESS",
          title: "ฝ่าย QA รับงานแล้ว",
          body: `แผน ${r.plan_no} (${r.model_code}) · รับงานโดย ${r.qa_accepted_by_name ?? "Head QA"}`,
          href: `/plans/${r.plan_id}`,
          createdAt: at,
          woNo: `${r.plan_no}-QA`,
          modelCode: r.model_code,
          calledDate: at.slice(0, 10),
          qtyNeed: 0,
          qtyDone: 0,
          type: "QA",
        });
      }

      if (isQcHead && Number(r.rework_count) > 0 && r.status === "QA_IN_PROGRESS") {
        items.push({
          id: `qa-handover:rework:${r.plan_id}:${r.rework_count}`,
          workOrderId: `${r.plan_no}-QA`,
          kind: "returned",
          status: "RETURNED",
          title: "มีเครื่องจาก QA ส่งกลับมาให้ QC แก้ไข",
          body: `แผน ${r.plan_no} (${r.model_code}) · รอแก้ไขเฉพาะข้อที่ไม่ผ่าน ${r.rework_count} เครื่อง`,
          href: `/plans/${r.plan_id}?tab=inspections`,
          createdAt: new Date().toISOString(),
          woNo: `${r.plan_no}-QA`,
          modelCode: r.model_code,
          calledDate: new Date().toISOString().slice(0, 10),
          qtyNeed: Number(r.rework_count),
          qtyDone: 0,
          type: "QA",
        });
      }

      if (isQcHead && r.qa_confirmed_at && r.status === "COMPLETED") {
        const at = new Date(r.qa_confirmed_at).toISOString();
        items.push({
          id: `qa-handover:confirmed:${r.plan_id}`,
          workOrderId: `${r.plan_no}-QA`,
          kind: "qa_handover",
          status: "IN_PROGRESS",
          title: "ฝ่าย QA ยืนยันผลตรวจเรียบร้อยแล้ว",
          body: `แผน ${r.plan_no} (${r.model_code}) · ยืนยันปิดแผนโดย ${r.qa_confirmed_by_name ?? "Head QA"}`,
          href: `/plans/${r.plan_id}`,
          createdAt: at,
          woNo: `${r.plan_no}-QA`,
          modelCode: r.model_code,
          calledDate: at.slice(0, 10),
          qtyNeed: 0,
          qtyDone: 0,
          type: "QA",
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

async function loadReturnedCorrectionNotifications(actorId: string): Promise<WorkNotification[]> {
  if (!dbConfigured() || !/^\d+$/.test(actorId)) return [];
  try {
    const pool = await getPool();
    const res = await pool
      .request()
      .input("inspectorId", Number(actorId))
      .query<{
        id: string;
        plan_id: number;
        plan_no: string;
        model_code: string;
        role: string;
        serial_pump: string;
        flags: string | null;
      }>(`
        SELECT TOP (20)
          CAST(ui.id AS VARCHAR(36)) AS id,
          ui.plan_id,
          p.plan_no,
          m.code AS model_code,
          ui.role,
          ui.serial_pump,
          ui.flags
        FROM dbo.unit_inspections ui
        JOIN dbo.plans p ON p.id = ui.plan_id
        JOIN dbo.models m ON m.id = p.model_id
        WHERE ui.inspector_id = @inspectorId
          AND ui.status = 'IN_PROGRESS'
          AND ui.flags LIKE N'%"returnedForCorrection"%'
        ORDER BY ui.updated_at DESC
      `);

    const now = new Date();
    const items: WorkNotification[] = [];
    for (const row of res.recordset) {
      const meta = parseReturnedForCorrection(row.flags);
      if (!meta) continue;
      const overdue = computeCorrectionOverdue(meta.dueAt, now);
      const dueLabel = overdue.isOverdue
        ? `เลยกำหนดแล้ว ${overdue.overdueHours} ชม.`
        : `กำหนดส่งภายใน ${Math.max(1, overdue.remainingHours)} ชม.`;
      items.push({
        id: `report-return:${row.id}:rev${meta.revisionNo}`,
        workOrderId: row.id,
        kind: "returned",
        status: "RETURNED",
        title: overdue.isOverdue
          ? `เลยกำหนดแก้ไขเครื่อง ${row.serial_pump}`
          : `หัวหน้าตีกลับเครื่อง ${row.serial_pump} ให้แก้ไข`,
        body: `${row.plan_no} (${row.model_code}) · ${meta.reason} · ${dueLabel}`,
        href: `/inspections/${row.id}`,
        createdAt: meta.returnedAt,
        woNo: `${row.plan_no} · ${row.serial_pump}`,
        modelCode: row.model_code,
        calledDate: meta.dueAt.slice(0, 10),
        qtyNeed: 1,
        qtyDone: 0,
        type: row.role === "QA" ? "QA" : "QC",
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function loadAdminReworkNotifications(
  user: SessionUser,
  actorId: string,
): Promise<WorkNotification[]> {
  if (!dbConfigured() || !/^\d+$/.test(actorId)) return [];
  const isQcLead =
    user.programRole === "DEV" ||
    user.roles.some((r) => r === "ADMIN" || r === "QC_HEAD");
  const isQcInspector = user.roles.includes("QC_INSPECTOR");
  if (!isQcLead && !isQcInspector) return [];

  try {
    const pool = await getPool();
    const res = await pool
      .request()
      .input("actor", sql.BigInt, Number(actorId))
      .input("lead", sql.Bit, isQcLead)
      .query<{
        id: string;
        plan_no: string;
        model_code: string;
        serial_pump: string;
        wo_no: string;
        flags: string | null;
      }>(`
        SELECT TOP (25)
          CAST(ui.id AS VARCHAR(36)) AS id,
          p.plan_no,
          m.code AS model_code,
          ui.serial_pump,
          COALESCE(wo.wo_no, p.plan_no) AS wo_no,
          ui.flags
        FROM dbo.unit_inspections ui
        JOIN dbo.plans p ON p.id = ui.plan_id
        JOIN dbo.models m ON m.id = p.model_id
        LEFT JOIN dbo.work_orders wo ON wo.id = ui.work_order_id
        WHERE ui.status = 'COMPLETED'
          AND ui.result = 'NOT_PASSED'
          AND ui.action = 'REWORK'
          AND ui.flags LIKE N'%"adminOrder"%'
          AND NOT EXISTS (
            SELECT 1 FROM dbo.unit_inspections child
             WHERE child.parent_inspection_id = ui.id
               AND child.status IN ('COMPLETED', 'IN_PROGRESS')
          )
          AND (
            @lead = 1
            OR ui.inspector_id = @actor
            OR TRY_CAST(JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.adminOrder.assignedInspectorId') AS BIGINT) = @actor
            OR EXISTS (
              SELECT 1 FROM dbo.work_order_assignees wa
               WHERE wa.work_order_id = COALESCE(
                       TRY_CONVERT(UNIQUEIDENTIFIER, JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.adminOrder.qcWorkOrderId')),
                       ui.work_order_id
                     )
                 AND wa.user_id = @actor
            )
          )
        ORDER BY ui.updated_at DESC
      `);

    const items: WorkNotification[] = [];
    for (const row of res.recordset) {
      const order = parseAdminOrderFlag(row.flags);
      if (order?.kind !== "REWORK") continue;
      const at = order.orderedAt;
      items.push({
        id: `admin-rework:${row.id}:${at.slice(0, 19)}`,
        workOrderId: row.id,
        kind: "returned",
        status: "RETURNED",
        title: `Admin สั่งตรวจซ้ำ Rework เครื่อง ${row.serial_pump}`,
        body: `${row.plan_no} (${row.model_code}) · โดย ${order.orderedBy}${
          order.reason ? ` · ${order.reason}` : ""
        }`,
        href: `/inspections/${row.id}/rework`,
        createdAt: at,
        woNo: order.qcWoNo ?? row.wo_no,
        modelCode: row.model_code,
        calledDate: at.slice(0, 10),
        qtyNeed: 1,
        qtyDone: 0,
        type: "QC",
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function loadReturnedToQcReworkNotifications(
  user: SessionUser,
  actorId: string,
): Promise<WorkNotification[]> {
  if (!dbConfigured() || !/^\d+$/.test(actorId) || !user.roles.includes("QC_INSPECTOR")) return [];
  try {
    const pool = await getPool();
    const res = await pool
      .request()
      .input("actor", sql.BigInt, Number(actorId))
      .query<{
        id: string;
        plan_no: string;
        model_code: string;
        serial_pump: string;
        wo_no: string;
        flags: string | null;
        updated_at: Date | null;
      }>(`
        SELECT TOP (25)
          CAST(ui.id AS VARCHAR(36)) AS id,
          p.plan_no,
          m.code AS model_code,
          ui.serial_pump,
          COALESCE(wo.wo_no, p.plan_no) AS wo_no,
          ui.flags,
          ui.updated_at
        FROM dbo.unit_inspections ui
        JOIN dbo.plans p ON p.id = ui.plan_id
        JOIN dbo.models m ON m.id = p.model_id
        LEFT JOIN dbo.work_orders wo ON wo.id = ui.work_order_id
        WHERE ui.status = 'COMPLETED'
          AND ui.result = 'NOT_PASSED'
          AND ui.action = 'REWORK'
          AND ui.role = 'QA'
          AND ui.inspector_id = @actor
          AND (ui.flags IS NULL OR ui.flags NOT LIKE N'%"adminOrder"%')
          AND (
            JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.qaRework.ownerSide') = 'QC'
            OR NOT EXISTS (
              SELECT 1 FROM dbo.user_roles ur
               WHERE ur.user_id = @actor AND ur.role IN ('QA_INSPECTOR', 'QA_HEAD')
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM dbo.unit_inspections child
             WHERE child.parent_inspection_id = ui.id
               AND child.status IN ('COMPLETED', 'IN_PROGRESS')
          )
        ORDER BY ui.updated_at DESC
      `);

    return res.recordset.map((row) => {
      const meta = parseQaReworkFlag(row.flags);
      const at = meta?.returnedAt || (row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString());
      return {
        id: `qa-rework:${row.id}`,
        workOrderId: row.id,
        kind: "returned",
        status: "RETURNED",
        title: `QA ส่งคืนเครื่อง ${row.serial_pump} ให้แก้ไข`,
        body: `${row.plan_no} (${row.model_code}) · รอแก้ไขเฉพาะข้อที่ไม่ผ่านและตรวจซ้ำ`,
        href: `/inspections/${row.id}/rework`,
        createdAt: at,
        woNo: row.wo_no,
        modelCode: row.model_code,
        calledDate: at.slice(0, 10),
        qtyNeed: 1,
        qtyDone: 0,
        type: "QC",
      };
    });
  } catch {
    return [];
  }
}

async function loadQcCorrectionNotifications(user: SessionUser, actorId: string): Promise<WorkNotification[]> {
  const isLead = user.programRole === "DEV" || user.roles.some((role) => role === "ADMIN" || role === "QA_HEAD");
  if (!dbConfigured() || (!isLead && !user.roles.includes("QA_INSPECTOR"))) return [];
  const pool = await getPool();
  const result = await pool.request().input("action", sql.VarChar(64), CORRECTION_ACTION)
    .input("actor", sql.BigInt, actorId).input("lead", sql.Bit, isLead)
    .query<{
      id: string;
      at: Date;
      planId: number;
      planNo: string;
      modelCode: string;
      serialPump: string;
      decision: string | null;
      actorName: string | null;
    }>(`
      SELECT TOP (50)
             CAST(a.id AS VARCHAR(20)) AS id,
             a.[at],
             p.id AS planId,
             p.plan_no AS planNo,
             m.code AS modelCode,
             ui.serial_pump AS serialPump,
             JSON_VALUE(a.detail_json, '$.decision') AS decision,
             JSON_VALUE(a.detail_json, '$.actorName') AS actorName
        FROM dbo.audit_logs a
        JOIN dbo.unit_inspections ui ON ui.id = TRY_CONVERT(UNIQUEIDENTIFIER, a.entity_id)
        JOIN dbo.plans p ON p.id = ui.plan_id
        JOIN dbo.models m ON m.id = p.model_id
       WHERE a.[action] = @action AND a.entity_type = 'unit_inspections'
         AND JSON_VALUE(a.detail_json, '$.qaReview') = 'true'
         AND (@lead = 1 OR EXISTS (
           SELECT 1 FROM dbo.work_orders wo JOIN dbo.work_order_assignees wa ON wa.work_order_id = wo.id
            WHERE wo.plan_id = p.id AND wo.type = 'QA' AND wo.status <> 'CANCELLED'
              AND wa.user_id = @actor
         ))
       ORDER BY a.id DESC
    `);
  return result.recordset.map((row) => {
    const at = row.at.toISOString();
    const isRework = row.decision === "REWORK";
    return {
      id: `qc-correction:${row.id}`,
      kind: "qa_handover",
      status: "IN_PROGRESS",
      workOrderId: `${row.planId}-QC-correction`,
      title: isRework
        ? `Admin สั่งตรวจซ้ำ Rework เครื่อง ${row.serialPump}`
        : `ผลตรวจเครื่อง ${row.serialPump} มีการแก้ไขโดย Admin`,
      body: `แผน ${row.planNo} · ${row.modelCode} · ${
        isRework ? "กำลังรอ QC ตรวจซ้ำตามคำสั่ง Admin" : "กรุณาตรวจทานผลที่อัปเดต"
      }`,
      href: `/plans/${row.planId}/report`,
      createdAt: at,
      woNo: row.planNo,
      modelCode: row.modelCode,
      calledDate: at.slice(0, 10),
      qtyNeed: 0,
      qtyDone: 0,
      type: "QA",
    };
  });
}

/** The caller supplies the verified session user; identity is never accepted from a request parameter. */
export async function getWorkNotifications(user: SessionUser, dependencies?: NotificationDependencies): Promise<NotificationSnapshot> {
  const empty = { userId: user.id, items: [], total: 0 };
  const hasJobs = canAccessPage(user.roles, "jobs", user.programRole);
  const hasQaQueue = canAccessPage(user.roles, "qa-queue", user.programRole);
  if (user.mustChangePassword || (!hasJobs && !hasQaQueue)) return empty;

  const resolveUserId = dependencies?.resolveUserId ?? (async (id: string) => dbConfigured() ? resolveActorId(id) : id);
  const actorId = await resolveUserId(user.id);
  // Never pass null to jobs(): null deliberately means everyone's work for the QC Head page.
  if (!actorId) return empty;

  const store = dependencies?.store ?? getPlanStore();
  const items: WorkNotification[] = [];

  // The unfiltered store query already returns both sides. Only link to queues this user works in.
  const hasQcQueue = workQueueHref(user.roles, user.programRole) === "/jobs";
  const jobs = await store.jobs(actorId, { activeOnly: true });
  items.push(...workNotifications(jobs.filter(job =>
    (job.type === "QA" ? hasQaQueue : hasQcQueue) &&
    job.assignees.some(person => person.userId === actorId),
  )));

  if (!dependencies) {
    const [handovers, returnedCorrections, adminReworks, qaReworks, qcCorrections] = await Promise.all([
      loadHandoverNotifications(user),
      loadReturnedCorrectionNotifications(actorId),
      loadAdminReworkNotifications(user, actorId),
      loadReturnedToQcReworkNotifications(user, actorId),
      loadQcCorrectionNotifications(user, actorId),
    ]);
    items.push(...adminReworks, ...qaReworks, ...qcCorrections, ...returnedCorrections, ...handovers);
  }

  const readLoader = dependencies ? dependencies.readStore?.load : loadNotificationReads;
  if (readLoader) {
    const readState = await readLoader(actorId);
    return {
      userId: user.id,
      items,
      total: items.length,
      readIds: readState.readIds,
      history: readState.history,
      synced: readState.synced,
    };
  }

  return { userId: user.id, items, total: items.length };
}
