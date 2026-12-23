import { canClaimQc, acceptsInspections } from "@/lib/plans/job-progress";
import { qcAssignmentsMetSql } from "@/lib/db/qc-assignment";
import { parseOverviewRules } from "@/lib/inspections/overview-rules";
import "server-only";
import { hasDraftColumns } from "@/lib/db/inspection-drafts";
import { parseQaReworkFlag, reworkFixDescription, reworkResult } from "@/lib/inspections/rework";
import {
  parseAdminEditingFlag,
  parseAdminOrderFlag,
  resolveUnitAdminStatus,
  type AdminOrderCompletedFlag,
} from "@/lib/inspections/correction";
import { completeCorrectionFlags, parseReturnedForCorrection } from "@/lib/reports/workflow-rules";
import { getPool, sql } from "./pool";
import { parseStoredInspectionDraft, type StoredInspectionDraft } from "@/lib/inspections/draft";
import {
  type ActiveClaim,
  type ClaimOutcome,
  type CompletedInspectionInput,
  type InspectionQuota,
  type InspectionStore,
  type InspectionTemplateData,
  type NewClaimInput,
  type StoredInspection,
  type SubmitInspectionOutcome,
  type SyncInspectionTemplateInput,
} from "@/lib/inspections/store";
import type { TemplateVersionSummary } from "@/lib/inspections/template-sync";
import { ACTIVE_PLAN_STATUSES_SQL } from "@/lib/master/sql";
import type {
  BrandGroup,
  BrandSeverity,
  CauseTag,
  Disposition,
  FailedItemFinding,
  InspectionItem,
  InspectionRole,
  InspectorMonthlyStats,
  InspectorProgress,
  ItemAnswer,
  PendingReworkItem,
  PlanInspectionSummary,
  PlanUnitInspectionItem,
  ReworkDetails,
  SelectedDefect,
  Severity,
  SubmitReworkInput,
  UnitWalkaroundPhoto,
  VideoRule,
} from "@/lib/inspections/types";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseFlagsObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function extractDraftFromFlags(raw: string | null | undefined): StoredInspectionDraft | null {
  const flags = parseFlagsObject(raw);
  return parseStoredInspectionDraft(flags.__draft);
}

function mergeDraftIntoFlags(
  raw: string | null | undefined,
  payload: StoredInspectionDraft,
): string {
  const flags = parseFlagsObject(raw);
  return JSON.stringify({
    ...flags,
    __draft: payload,
    __draftUpdatedAt: payload.updatedAt,
  });
}

function stripDraftFromFlags(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const flags = parseFlagsObject(raw);
  if (!("__draft" in flags) && !("__draftUpdatedAt" in flags)) return raw;
  const next = { ...flags };
  delete next.__draft;
  delete next.__draftUpdatedAt;
  return Object.keys(next).length > 0 ? JSON.stringify(next) : null;
}

async function insertUnitPhotos(
  transaction: sql.Transaction,
  inspectionId: string,
  unitPhotos: readonly UnitWalkaroundPhoto[] | undefined,
  inspectorId: string,
): Promise<void> {
  if (!unitPhotos || unitPhotos.length === 0) return;

  const slotColCheck = await new sql.Request(transaction).query(`
    SELECT COL_LENGTH(N'dbo.media', N'photo_slot') AS has_slot
  `);
  const hasSlotCols = slotColCheck.recordset[0]?.has_slot != null;
  if (!hasSlotCols) return;

  for (const photo of unitPhotos) {
    const uri = photo.uri?.trim();
    if (!uri) continue;
    const capturedAt =
      photo.timestamp && !Number.isNaN(Date.parse(photo.timestamp))
        ? new Date(photo.timestamp)
        : new Date();
    const bytes =
      typeof photo.bytes === "number" && Number.isFinite(photo.bytes) && photo.bytes >= 0
        ? Math.round(photo.bytes)
        : 0;

    await new sql.Request(transaction)
      .input("ownerId", sql.UniqueIdentifier, inspectionId)
      .input("storageKey", sql.NVarChar(sql.MAX), uri)
      .input("bytes", sql.BigInt, bytes)
      .input("photoSlot", sql.VarChar(32), photo.slot)
      .input("caption", sql.NVarChar(200), (photo.label || photo.slot).slice(0, 200))
      .input("capturedAt", sql.DateTime2(0), capturedAt)
      .input("inspectorId", sql.BigInt, Number(inspectorId))
      .query(`
        INSERT INTO dbo.media (
          owner_type, owner_id, kind, storage_key, mime, bytes,
          photo_slot, caption, captured_at, created_by, updated_by
        )
        VALUES (
          'UNIT_INSPECTION', @ownerId, 'PHOTO', @storageKey, 'image/jpeg', @bytes,
          @photoSlot, @caption, @capturedAt, @inspectorId, @inspectorId
        )
      `);
  }
}

const TEMPLATE_VERSION_SQL = `
CROSS APPLY (VALUES (COALESCE(@inspectionVersion, CASE WHEN @role = 'QC' THEN p.qc_template_version_id ELSE p.qa_template_version_id END))) pinned(version_id)
OUTER APPLY (
  SELECT TOP (1)
         v.id AS version_id, v.version_no, t.id AS template_id, t.code AS template_code, t.name AS template_name
    FROM dbo.template_versions v
    JOIN dbo.checklist_templates t ON t.id = v.template_id
   WHERE v.id = pinned.version_id
      OR (pinned.version_id IS NULL AND v.status = 'PUBLISHED' AND (
      t.id = (CASE WHEN @role = 'QC' THEN m.qc_template_id ELSE m.qa_template_id END)
      OR (t.role IN (@role, 'BOTH') AND (
           (pt.code IS NOT NULL AND t.code IN (CONCAT(@role, '-', pt.code), CONCAT(@role, '_', pt.code)))
           OR (pt.name IS NOT NULL AND t.code IN (CONCAT(@role, '-', UPPER(pt.name)), CONCAT(@role, '_', UPPER(pt.name)), CONCAT(@role, '-', REPLACE(UPPER(pt.name), '-', '_')), CONCAT(@role, '_', REPLACE(UPPER(pt.name), '-', '_'))))
         ))
      OR (t.role IN (@role, 'BOTH') AND t.code NOT LIKE 'MDL-%')))
   ORDER BY
     CASE
       WHEN v.id = pinned.version_id THEN 0
       WHEN t.id = (CASE WHEN @role = 'QC' THEN m.qc_template_id ELSE m.qa_template_id END) THEN 1
       WHEN t.role IN (@role, 'BOTH') AND (
            (pt.code IS NOT NULL AND t.code IN (CONCAT(@role, '-', pt.code), CONCAT(@role, '_', pt.code)))
            OR (pt.name IS NOT NULL AND t.code IN (CONCAT(@role, '-', UPPER(pt.name)), CONCAT(@role, '_', UPPER(pt.name)), CONCAT(@role, '-', REPLACE(UPPER(pt.name), '-', '_')), CONCAT(@role, '_', REPLACE(UPPER(pt.name), '-', '_'))))
       ) THEN 2
       WHEN t.role IN (@role, 'BOTH') AND t.code NOT LIKE 'MDL-%' THEN 3
       ELSE 4
     END,
     v.version_no DESC,
     v.id DESC
) tv
`;

type InspectionConnection = sql.ConnectionPool | sql.Transaction;

async function readActiveClaims(pool: InspectionConnection, workOrderId: string): Promise<ActiveClaim[]> {
  const res = await pool
    .request()
    .input("workOrderId", sql.UniqueIdentifier, workOrderId)
    .query(`
      SELECT CAST(ui.id AS VARCHAR(36)) AS id, ui.serial_pump,
             CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
             COALESCE(u.full_name, u.employee_code) AS inspector_name,
             ui.started_at
        FROM dbo.unit_inspections ui
        JOIN dbo.users u ON u.id = ui.inspector_id
       WHERE ui.work_order_id = @workOrderId AND ui.status = 'IN_PROGRESS'
       ORDER BY ui.started_at ASC
    `);

  return res.recordset.map((r) => ({
    inspectionId: r.id,
    serialPump: r.serial_pump,
    inspectorId: String(r.inspector_id),
    inspectorName: r.inspector_name,
    startedAt: r.started_at,
  }));
}

async function readQuota(pool: InspectionConnection, workOrderId: string, claim?: NewClaimInput): Promise<InspectionQuota | null> {
  const woRes = await pool
    .request()
    .input("workOrderId", sql.UniqueIdentifier, workOrderId)
    .query(`
      SELECT w.qty_need, w.qty_done, w.plan_id, w.type, w.called_qty, w.status, p.status AS plan_status
        FROM dbo.work_orders w ${claim ? "WITH (UPDLOCK, HOLDLOCK)" : ""}
        JOIN dbo.plans p ON p.id = w.plan_id
       WHERE w.id = @workOrderId
    `);

  if (woRes.recordset.length === 0) return null;
  const wo = woRes.recordset[0];
  if (claim && (Number(wo.plan_id) !== claim.planId || (wo.type === "QA" ? "QA" : "QC") !== claim.role)) return null;
  const activeClaims = await readActiveClaims(pool, workOrderId);
  const claimed = wo.qty_done + activeClaims.length;
  const limit = wo.type === "QC" ? wo.called_qty : wo.qty_need;
  const beforeHandoff = wo.type !== "QC" || ["OPEN", "ASSIGNED", "QC_IN_PROGRESS", "QC_REVIEW"].includes(wo.plan_status);
  const open = beforeHandoff && acceptsInspections({
    type: wo.type, status: wo.status, qtyDone: wo.qty_done, calledQty: wo.called_qty,
  });

  return {
    qtyNeed: wo.qty_need,
    remaining: open ? Math.max(0, limit - claimed) : 0,
    qtyDone: wo.qty_done,
    inProgress: activeClaims.length,
    activeClaims,
    workOrderType: wo.type === "QA" ? "QA" : "QC",
  };
}

async function claimInTransaction(tx: sql.Transaction, input: NewClaimInput): Promise<ClaimOutcome> {
  const quota = await readQuota(tx, input.workOrderId, input);
  if (!quota) return { kind: "not_found", message: "ไม่พบใบงานที่ระบุ" };

  // Check serial uniqueness and existing active claims for this role
  const existing = await tx
    .request()
    .input("planId", sql.BigInt, input.planId)
    .input("serialPump", sql.NVarChar(64), input.serialPump)
    .input("role", sql.VarChar(8), input.role)
    .query(`
      SELECT CAST(ui.id AS VARCHAR(36)) AS id, ui.status,
             CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
             COALESCE(u.full_name, u.employee_code) AS inspector_name,
             CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
             ui.cycle_no, ui.round_no, ui.inspection_no, ui.serial_motor, ui.serial_supplier,
             ui.serial_entry_mode, ui.entry_mode, ui.started_at, ui.submitted_at, ui.result, ui.action, ui.suggested_action
        FROM dbo.unit_inspections ui
        JOIN dbo.users u ON u.id = ui.inspector_id
       WHERE ui.plan_id = @planId AND ui.serial_pump = @serialPump AND ui.role = @role AND ui.status <> 'CANCELLED'
    `);

  if (existing.recordset.length > 0) {
    const row = existing.recordset[0];
    if (row.status === "COMPLETED") {
      return {
        kind: "already_completed",
        message: `Serial ${input.serialPump} ได้รับการตรวจ (${input.role}) แล้วในแผนนี้ — บันทึกซ้ำไม่ได้`,
      };
    }
    if (row.status === "IN_PROGRESS") {
      if (String(row.inspector_id) === String(input.inspectorId)) {
        return {
          kind: "resumed",
          inspection: {
            id: row.id,
            planId: input.planId,
            workOrderId: row.work_order_id,
            role: input.role,
            cycleNo: row.cycle_no,
            roundNo: row.round_no,
            inspectionNo: row.inspection_no,
            serialPump: input.serialPump,
            serialMotor: row.serial_motor,
            serialSupplier: row.serial_supplier,
            serialEntryMode: row.serial_entry_mode,
            entryMode: row.entry_mode,
            inspectorId: String(row.inspector_id),
            inspectorName: row.inspector_name,
            startedAt: row.started_at,
            submittedAt: row.submitted_at,
            result: row.result,
            action: row.action,
            suggestedAction: row.suggested_action,
            status: "IN_PROGRESS",
          },
          quota,
        };
      }
      return {
        kind: "claimed_by_other", quota,
        message: `เครื่องนี้กำลังตรวจโดย ${row.inspector_name} — ไม่สามารถตรวจซ้ำได้`,
        inspectorName: row.inspector_name,
      };
    }
  }

  // Quota and assignee assignment check: applies to both QC and QA work orders
  if (input.role === "QC" || input.role === "QA") {
    if (quota.remaining <= 0) {
      return {
        kind: "quota_full",
        message: `ยอดตรวจครบจำนวนแล้ว (ต้องตรวจ ${quota.qtyNeed} · เสร็จแล้ว ${quota.qtyDone} · กำลังตรวจ ${quota.inProgress})`,
        quota,
      };
    }

    // Check if work order has assignees defined; if so, only assigned inspectors may claim
    const allAssigneesRes = await tx
      .request()
      .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
      .query<{ user_id: number; full_name: string; called_qty: number; target_qty: number | null; claimed_qty: number }>(`
        SELECT a.user_id, u.full_name, w.called_qty, a.target_qty,
               (SELECT COUNT(*) FROM dbo.unit_inspections i
                 WHERE i.work_order_id = a.work_order_id AND i.inspector_id = a.user_id
                   AND i.parent_inspection_id IS NULL AND i.status IN ('COMPLETED', 'IN_PROGRESS')
               ) AS claimed_qty
          FROM dbo.work_order_assignees a
          JOIN dbo.work_orders w ON w.id = a.work_order_id
          LEFT JOIN dbo.users u ON u.id = a.user_id
         WHERE a.work_order_id = @workOrderId
      `);

    if (input.role === "QA" && allAssigneesRes.recordset.length === 0) {
      return {
        kind: "not_found",
        message: "ใบงานสุ่มตรวจ QA นี้ยังไม่ได้จ่ายงานให้ผู้ตรวจ QA — กรุณาให้หัวหน้า QA จ่ายงานก่อนเริ่มตรวจ",
      };
    }

    if (allAssigneesRes.recordset.length > 0) {
      const isAssigned = allAssigneesRes.recordset.some(
        (a) => Number(a.user_id) === Number(input.inspectorId),
      );
      if (!isAssigned) {
        const names = allAssigneesRes.recordset
          .map((a) => a.full_name)
          .filter(Boolean)
          .join(", ");
        return {
          kind: "not_found",
          message: `คุณไม่ได้เป็นผู้รับผิดชอบที่ได้รับมอบหมายในใบงานนี้ — เฉพาะผู้รับผิดชอบที่ได้รับมอบหมายเท่านั้นที่ตรวจได้ (${names})`,
        };
      }
    }

    if (input.role === "QC" && allAssigneesRes.recordset.length > 0) {
      const people = allAssigneesRes.recordset;
      const canClaim = canClaimQc({
        type: "QC",
        calledQty: people[0].called_qty,
        qtyDone: quota.qtyDone + quota.inProgress,
        assignees: people.map((person) => ({
          userId: String(person.user_id), targetQty: person.target_qty, doneQty: person.claimed_qty,
        })),
      }, input.inspectorId);
      if (!canClaim) {
        return { kind: "quota_full", message: "เครื่องที่เหลือเป็นยอดมอบหมายของผู้ตรวจคนอื่น", quota };
      }
    }
  }

  if (input.role === "QA") {
    // QA keeps its assigned AQL sample limit.
    const assigneeRes = await tx
      .request()
      .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
      .input("inspectorId", sql.BigInt, Number(input.inspectorId))
      .query<{ target_qty: number | null }>(`
        SELECT target_qty
          FROM dbo.work_order_assignees
         WHERE work_order_id = @workOrderId AND user_id = @inspectorId
      `);
    if (assigneeRes.recordset.length > 0 && assigneeRes.recordset[0].target_qty != null) {
      const targetQty = Number(assigneeRes.recordset[0].target_qty);
      const doneRes = await tx
        .request()
        .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
        .input("inspectorId", sql.BigInt, Number(input.inspectorId))
        .query<{ done_cnt: number }>(`
          SELECT COUNT(*) AS done_cnt
            FROM dbo.unit_inspections
           WHERE work_order_id = @workOrderId
             AND inspector_id = @inspectorId
             AND parent_inspection_id IS NULL
             AND status IN ('COMPLETED', 'IN_PROGRESS')
        `);
      // นับเครื่องที่ "จองไว้" ด้วย (ตรวจเสร็จ + ค้างตรวจอยู่) แต่ไม่นับรอบแก้ไข Rework (มี parent) —
      // กันไม่ให้เปิดเครื่องใหม่เกินยอดที่ได้รับมอบหมายขณะที่ยังมีเครื่องค้างตรวจอยู่
      const doneCount = Number(doneRes.recordset[0]?.done_cnt ?? 0);
      if (doneCount >= targetQty) {
        return {
          kind: "quota_full",
          message: `คุณตรวจ/เปิดตรวจครบตามยอดที่ได้รับมอบหมายแล้ว (${targetQty} เครื่อง) — ถ้ามีเครื่องค้างตรวจ ให้กดตรวจต่อจากหน้างานของฉัน`,
          quota,
        };
      }
    }
  }

  const version = await tx.request()
    .input("planId", sql.BigInt, input.planId)
    .input("role", sql.VarChar(8), input.role)
    .input("inspectionVersion", sql.Int, null)
    .query(`
      SELECT tv.version_id
        FROM dbo.plans p
        JOIN dbo.models m ON m.id = p.model_id
        LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
        ${TEMPLATE_VERSION_SQL}
       WHERE p.id = @planId
    `);
  const versionId = version.recordset[0]?.version_id;
  if (!versionId) return { kind: "not_found", message: "ไม่พบแบบตรวจที่เผยแพร่สำหรับใบงานนี้" };
  const customId = input.id && GUID.test(input.id) ? input.id : null;

  // Insert new claim (use NEWID() when @id is null because NEWSEQUENTIALID() is only valid in DEFAULT constraints)
  const insertRes = await tx
    .request()
    .input("id", sql.UniqueIdentifier, customId)
    .input("planId", sql.BigInt, input.planId)
    .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
    .input("role", sql.VarChar(8), input.role)
    .input("serialPump", sql.NVarChar(64), input.serialPump)
    .input("serialMotor", sql.NVarChar(64), input.serialMotor ?? null)
    .input("serialSupplier", sql.NVarChar(64), input.serialSupplier ?? null)
    .input("serialEntryMode", sql.VarChar(16), input.serialEntryMode)
    .input("entryMode", sql.VarChar(16), input.entryMode)
    .input("templateVersionId", sql.Int, versionId)
    .input("inspectorId", sql.BigInt, Number(input.inspectorId))
    .input("inspectionNo", sql.Int, quota.qtyDone + quota.inProgress + 1)
    .query(`
      UPDATE dbo.work_orders
         SET status = 'IN_PROGRESS', updated_at = SYSUTCDATETIME(), updated_by = @inspectorId
       WHERE id = @workOrderId AND type = 'QC' AND status = 'SUBMITTED';

      INSERT INTO dbo.unit_inspections (
        id, plan_id, work_order_id, role, serial_pump, serial_motor, serial_supplier,
        serial_entry_mode, entry_mode, template_version_id, inspector_id, inspection_no,
        result, status, created_by, updated_by
      )
      OUTPUT CAST(INSERTED.id AS VARCHAR(36)) AS id, INSERTED.started_at
      VALUES (
        ISNULL(@id, NEWID()), @planId, @workOrderId, @role, @serialPump, @serialMotor, @serialSupplier,
        @serialEntryMode, @entryMode, @templateVersionId, @inspectorId, @inspectionNo,
        'NOT_PASSED', 'IN_PROGRESS', @inspectorId, @inspectorId
      )
    `);

  const inserted = insertRes.recordset[0];
  const updatedQuota = await readQuota(tx, input.workOrderId);

  return {
    kind: "claimed",
    inspection: {
      id: inserted.id,
      planId: input.planId,
      workOrderId: input.workOrderId,
      role: input.role,
      cycleNo: 1,
      roundNo: 1,
      inspectionNo: quota.qtyDone + quota.inProgress + 1,
      serialPump: input.serialPump,
      serialMotor: input.serialMotor ?? null,
      serialSupplier: input.serialSupplier ?? null,
      serialEntryMode: input.serialEntryMode,
      entryMode: input.entryMode,
      inspectorId: input.inspectorId,
      inspectorName: input.inspectorName,
      startedAt: inserted.started_at,
      submittedAt: null,
      result: null,
      action: null,
      suggestedAction: null,
      status: "IN_PROGRESS",
    },
    quota: updatedQuota!,
  };
}

export function createSqlInspectionStore(): InspectionStore {
  return {
    async getTemplate(planId: number, role: InspectionRole, inspectionVersion?: number): Promise<InspectionTemplateData | null> {
      const pool = await getPool();

      // 1. Fetch plan, model, template version (with fallback when plan/model template is not published yet), and brand group
      const planRes = await pool
        .request()
        .input("inspectionVersion", sql.Int, inspectionVersion ?? null)
        .input("planId", sql.BigInt, planId)
        .input("role", sql.VarChar(8), role)
        .query(`
          SELECT p.id AS plan_id, p.plan_no, rd.doc_no, m.code AS model_code, m.description AS model_desc,
                 m.pressure_start_bar, m.pressure_stop_bar, m.is_pressure_concession,
                 b.brand_group,
                 tv.version_id, tv.version_no, tv.template_id, tv.template_code, tv.template_name
            FROM dbo.plans p
            JOIN dbo.receipt_docs rd ON rd.id = p.receipt_doc_id
            JOIN dbo.models m ON m.id = p.model_id
            JOIN dbo.brands b ON b.id = m.brand_id
            LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
            ${TEMPLATE_VERSION_SQL}
           WHERE p.id = @planId
        `);

      if (planRes.recordset.length === 0) return null;
      const planRow = planRes.recordset[0];
      const versionId: number | null = planRow.version_id ?? null;
      const brandGroup: BrandGroup = planRow.brand_group === "PUMA" ? "PUMA" : "OTHER";

      if (!versionId) return null;

      // 2. Fetch checklist items (SELECT * safely reads animation_type when migration 019 is applied)
      const itemsRes = await pool
        .request()
        .input("versionId", sql.Int, versionId)
        .query(`
          SELECT *
            FROM dbo.checklist_items
           WHERE version_id = @versionId AND is_active = 1
           ORDER BY seq ASC
        `);

      if (!itemsRes.recordset.length) return null;
      const items: InspectionItem[] = itemsRes.recordset.map((r) => ({
        id: r.id,
        seq: r.seq,
        topicCode: r.topic_code,
        title: r.title,
        inputType: r.input_type,
        isRequired: Boolean(r.is_required),
        photoRule: r.photo_rule,
        videoRule: r.video_rule,
        animationType: r.animation_type ?? null,
        helpText: r.help_text,
        exampleImage: r.example_image,
        referenceImage: r.reference_image ?? null,
        referenceCaption: r.reference_caption ?? null,
      }));

      // 3. Fetch linked active defects and dispositions for this version's items
      const itemDefects: Record<number, SelectedDefect[]> = {};
      for (const it of items) itemDefects[it.id] = [];

      const excelColCheck = await pool.request().query(`
        SELECT COL_LENGTH(N'dbo.defects', N'severity_puma') AS has_excel_cols,
               COL_LENGTH(N'dbo.item_defects', N'photo_rule') AS has_photo_rule,
               COL_LENGTH(N'dbo.item_defects', N'video_rule') AS has_video_rule
      `);
      const videoRuleColumn = excelColCheck.recordset[0]?.has_video_rule ? "idf.video_rule" : "NULL";
      const photoRuleColumn = excelColCheck.recordset[0]?.has_photo_rule ? "idf.photo_rule" : "'ON_FAIL'";
      const hasExcelCols = excelColCheck.recordset[0]?.has_excel_cols != null;

      const defectsRes = await pool
        .request()
        .input("versionId", sql.Int, versionId)
        .input("brandGroup", sql.VarChar(8), brandGroup)
        .query(
          hasExcelCols
            ? `
              SELECT idf.id AS item_defect_id, idf.item_id, idf.part, ${photoRuleColumn} AS photo_rule, ${videoRuleColumn} AS video_rule, idf.severity,
                     d.id AS defect_id, d.code, d.name_th, d.requires_video, d.cause_type_default,
                     d.severity_puma, d.severity_other, d.is_concession, d.requires_value, d.value_hint,
                     idd.disposition, idd.is_active AS disp_active
                FROM dbo.item_defects idf
                JOIN dbo.checklist_items ci ON ci.id = idf.item_id
                JOIN dbo.defects d ON d.id = idf.defect_id
                LEFT JOIN dbo.item_defect_dispositions idd
                  ON idd.item_defect_id = idf.id AND idd.brand_group = @brandGroup
               WHERE ci.version_id = @versionId AND d.is_active = 1 AND idf.is_active = 1
               ORDER BY idf.item_id ASC, ISNULL(idf.seq, idf.id) ASC
            `
            : `
              SELECT idf.id AS item_defect_id, idf.item_id, idf.part, ${photoRuleColumn} AS photo_rule, ${videoRuleColumn} AS video_rule, idf.severity,
                     d.id AS defect_id, d.code, d.name_th, d.requires_video, d.cause_type_default,
                     idd.disposition, idd.is_active AS disp_active
                FROM dbo.item_defects idf
                JOIN dbo.checklist_items ci ON ci.id = idf.item_id
                JOIN dbo.defects d ON d.id = idf.defect_id
                LEFT JOIN dbo.item_defect_dispositions idd
                  ON idd.item_defect_id = idf.id AND idd.brand_group = @brandGroup
               WHERE ci.version_id = @versionId AND d.is_active = 1 AND idf.is_active = 1
               ORDER BY idf.item_id ASC, ISNULL(idf.seq, idf.id) ASC
            `,
        );

      for (const d of defectsRes.recordset) {
        // Respect explicit brand-group disable or brand severity = 'NA'
        if (d.disp_active === false || d.disp_active === 0) continue;
        const sevPuma = (hasExcelCols ? d.severity_puma : d.severity) as BrandSeverity;
        const sevOther = (hasExcelCols ? d.severity_other : d.severity) as BrandSeverity;
        const brandSeverity = brandGroup === "PUMA" ? sevPuma : sevOther;
        if (brandSeverity === "NA") continue;

        const effectiveSeverity: Severity =
          brandSeverity === "CRITICAL" || brandSeverity === "MAJOR" || brandSeverity === "MINOR"
            ? brandSeverity
            : (d.severity as Severity);
        const isConcession = hasExcelCols ? Boolean(d.is_concession) : d.disposition === "CONCESSION";
        const effectiveDisposition: Disposition = d.disposition
          ? (d.disposition as Disposition)
          : isConcession
            ? "CONCESSION"
            : effectiveSeverity === "CRITICAL"
              ? "REJECT"
              : "REWORK";

        if (!itemDefects[d.item_id]) itemDefects[d.item_id] = [];
        itemDefects[d.item_id].push({
          itemDefectId: d.item_defect_id,
          photoRule: d.photo_rule,
          videoRule: d.video_rule ?? undefined,
          defectId: d.defect_id,
          code: d.code,
          nameTh: d.name_th,
          part: d.part,
          severity: effectiveSeverity,
          severityPuma: sevPuma,
          severityOther: sevOther,
          isConcession,
          requiresValue: hasExcelCols ? Boolean(d.requires_value) : false,
          valueHint: hasExcelCols && d.value_hint ? String(d.value_hint) : null,
          disposition: effectiveDisposition,
          requiresVideo: Boolean(d.requires_video),
          causeTag: d.cause_type_default as CauseTag | null,
        });
      }

      const overviewRow = (await pool.request().input("versionId", sql.Int, versionId)
        .query("SELECT * FROM dbo.template_versions WHERE id = @versionId")).recordset[0];
      return {
        overviewRules: parseOverviewRules({
          photoRule: overviewRow?.overview_photo_rule, videoRule: overviewRow?.overview_video_rule,
        }),
        template: {
          id: planRow.template_id,
          code: planRow.template_code,
          name: planRow.template_name,
          role,
          versionId: planRow.version_id,
          versionNo: planRow.version_no,
        },
        items,
        itemDefects,
        brandGroup,
        modelCode: planRow.model_code,
        modelDescription: planRow.model_desc,
        planNo: planRow.plan_no,
        docNo: planRow.doc_no,
        pressureStartBar: planRow.pressure_start_bar != null ? Number(planRow.pressure_start_bar) : null,
        pressureStopBar: planRow.pressure_stop_bar != null ? Number(planRow.pressure_stop_bar) : null,
        isPressureConcession: Boolean(planRow.is_pressure_concession),
      };
    },

    async getActiveClaims(workOrderId) {
      return GUID.test(workOrderId) ? readActiveClaims(await getPool(), workOrderId) : [];
    },

    async getQuota(workOrderId) {
      return GUID.test(workOrderId) ? readQuota(await getPool(), workOrderId) : null;
    },

    async findInspection(id: string): Promise<StoredInspection | null> {
      if (!GUID.test(id)) return null;
      const pool = await getPool();
      const res = await pool
        .request()
        .input("id", sql.UniqueIdentifier, id)
        .query(`
          SELECT CAST(ui.id AS VARCHAR(36)) AS id, ui.plan_id,
                 CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
                 ui.template_version_id, ui.role, ui.cycle_no, ui.round_no, ui.inspection_no,
                 ui.serial_pump, ui.serial_motor, ui.serial_supplier, ui.serial_entry_mode, ui.entry_mode,
                 CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
                 COALESCE(u.full_name, u.employee_code) AS inspector_name,
                 ui.started_at, ui.submitted_at,
                 ui.result, ui.action, ui.suggested_action, ui.status
            FROM dbo.unit_inspections ui
            JOIN dbo.users u ON u.id = ui.inspector_id
           WHERE ui.id = @id
        `);

      if (res.recordset.length === 0) return null;
      const r = res.recordset[0];
      return {
        id: r.id,
        planId: Number(r.plan_id),
        templateVersionId: r.template_version_id,
        workOrderId: r.work_order_id,
        role: r.role,
        cycleNo: r.cycle_no,
        roundNo: r.round_no,
        inspectionNo: r.inspection_no,
        serialPump: r.serial_pump,
        serialMotor: r.serial_motor,
        serialSupplier: r.serial_supplier,
        serialEntryMode: r.serial_entry_mode,
        entryMode: r.entry_mode,
        inspectorId: String(r.inspector_id),
        inspectorName: r.inspector_name,
        startedAt: r.started_at,
        submittedAt: r.submitted_at,
        result: r.result,
        action: r.action,
        suggestedAction: r.suggested_action,
        status: r.status,
      };
    },

    async claimUnit(input: NewClaimInput): Promise<ClaimOutcome> {
      if (!GUID.test(input.workOrderId)) return { kind: "not_found", message: "ไม่พบใบงานที่ระบุ" };
      const tx = new sql.Transaction(await getPool());
      await tx.begin();
      try {
        const outcome = await claimInTransaction(tx, input);
        await tx.commit();
        return outcome;
      } catch (error) {
        await tx.rollback();
        throw error;
      }
    },

    async cancelClaim(inspectionId: string, inspectorId: string): Promise<boolean> {
      if (!GUID.test(inspectionId)) return false;
      const pool = await getPool();
      const draftCol = await hasDraftColumns(pool);
      const existing = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .input("inspectorId", sql.BigInt, Number(inspectorId))
        .query<{ flags: string | null }>(`
          SELECT flags
            FROM dbo.unit_inspections
           WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
        `);
      if (existing.recordset.length === 0) return false;

      const cleanedFlags = stripDraftFromFlags(existing.recordset[0].flags);
      const req = pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .input("inspectorId", sql.BigInt, Number(inspectorId))
        .input("flags", sql.NVarChar(sql.MAX), cleanedFlags);

      const res = await req.query(
        draftCol
          ? `
              UPDATE dbo.unit_inspections
                 SET status = 'CANCELLED',
                     draft_json = NULL,
                     draft_updated_at = NULL,
                     flags = @flags,
                     updated_at = SYSUTCDATETIME()
               WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
            `
          : `
              UPDATE dbo.unit_inspections
                 SET status = 'CANCELLED',
                     flags = @flags,
                     updated_at = SYSUTCDATETIME()
               WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
            `,
      );

      return res.rowsAffected[0] > 0;
    },

    async saveDraft(
      inspectionId: string,
      inspectorId: string,
      payload: StoredInspectionDraft,
    ): Promise<boolean> {
      if (!GUID.test(inspectionId)) return false;
      const pool = await getPool();
      const draftCol = await hasDraftColumns(pool);
      const serialized = JSON.stringify(payload);

      if (draftCol) {
        const res = await pool
          .request()
          .input("id", sql.UniqueIdentifier, inspectionId)
          .input("inspectorId", sql.BigInt, Number(inspectorId))
          .input("draftJson", sql.NVarChar(sql.MAX), serialized)
          .query(`
            UPDATE dbo.unit_inspections
               SET draft_json = @draftJson,
                   draft_updated_at = SYSUTCDATETIME(),
                   updated_at = SYSUTCDATETIME(),
                   updated_by = @inspectorId
             WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
          `);
        return res.rowsAffected[0] > 0;
      }

      const existing = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .input("inspectorId", sql.BigInt, Number(inspectorId))
        .query<{ flags: string | null }>(`
          SELECT flags
            FROM dbo.unit_inspections
           WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
        `);
      if (existing.recordset.length === 0) return false;

      const mergedFlags = mergeDraftIntoFlags(existing.recordset[0].flags, payload);
      const res = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .input("inspectorId", sql.BigInt, Number(inspectorId))
        .input("flags", sql.NVarChar(sql.MAX), mergedFlags)
        .query(`
          UPDATE dbo.unit_inspections
             SET flags = @flags,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @inspectorId
           WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
        `);
      return res.rowsAffected[0] > 0;
    },

    async getDraft(
      inspectionId: string,
      inspectorId: string,
    ): Promise<StoredInspectionDraft | null> {
      if (!GUID.test(inspectionId)) return null;
      const pool = await getPool();
      const draftCol = await hasDraftColumns(pool);

      const res = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .input("inspectorId", sql.BigInt, Number(inspectorId))
        .query<{ draft_json?: string | null; flags: string | null }>(
          draftCol
            ? `
                SELECT draft_json, flags
                  FROM dbo.unit_inspections
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `
            : `
                SELECT flags
                  FROM dbo.unit_inspections
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `,
        );

      if (res.recordset.length === 0) return null;
      const row = res.recordset[0];
      const fromCol = draftCol ? parseStoredInspectionDraft(row.draft_json) : null;
      return fromCol ?? extractDraftFromFlags(row.flags);
    },

    async getLatestTemplateVersion(
      planId: number,
      role: InspectionRole,
    ): Promise<TemplateVersionSummary | null> {
      const pool = await getPool();
      const res = await pool
        .request()
        .input("planId", sql.BigInt, planId)
        .input("role", sql.VarChar(8), role)
        .query<{
          template_id: number;
          template_code: string;
          template_name: string;
          version_id: number;
          version_no: number;
          published_at: Date | null;
          published_by_name: string | null;
        }>(`
          SELECT TOP (1)
                 t.id AS template_id,
                 t.code AS template_code,
                 t.name AS template_name,
                 v.id AS version_id,
                 v.version_no,
                 v.published_at,
                 COALESCE(pub.full_name, pub.employee_code) AS published_by_name
            FROM dbo.plans p
            JOIN dbo.models m ON m.id = p.model_id
            LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
            CROSS APPLY (
              SELECT CASE WHEN @role = 'QC' THEN m.qc_template_id ELSE m.qa_template_id END AS model_tpl_id,
                     CASE WHEN @role = 'QC' THEN p.qc_template_version_id ELSE p.qa_template_version_id END AS plan_ver_id
            ) cfg
            JOIN dbo.checklist_templates t
              ON (cfg.model_tpl_id IS NOT NULL AND t.id = cfg.model_tpl_id)
              OR (cfg.model_tpl_id IS NULL AND (
                   t.role IN (@role, 'BOTH')
                   OR EXISTS (SELECT 1 FROM dbo.template_versions pv WHERE pv.id = cfg.plan_ver_id AND pv.template_id = t.id)
                 ))
            JOIN dbo.template_versions v
              ON v.template_id = t.id
             AND (
               (cfg.model_tpl_id IS NOT NULL AND (v.id = t.current_version_id OR v.status = 'PUBLISHED'))
               OR (cfg.model_tpl_id IS NULL AND (v.id = cfg.plan_ver_id OR v.status = 'PUBLISHED'))
             )
            LEFT JOIN dbo.users pub ON pub.id = v.published_by
           WHERE p.id = @planId
             AND (
               (cfg.model_tpl_id IS NOT NULL AND t.id = cfg.model_tpl_id)
               OR (cfg.model_tpl_id IS NULL AND (
                    v.id = cfg.plan_ver_id
                    OR (t.role IN (@role, 'BOTH') AND (
                         (pt.code IS NOT NULL AND t.code IN (CONCAT(@role, '-', pt.code), CONCAT(@role, '_', pt.code)))
                         OR (pt.name IS NOT NULL AND t.code IN (CONCAT(@role, '-', UPPER(pt.name)), CONCAT(@role, '_', UPPER(pt.name)), CONCAT(@role, '-', REPLACE(UPPER(pt.name), '-', '_')), CONCAT(@role, '_', REPLACE(UPPER(pt.name), '-', '_'))))
                       ))
                    OR (t.role IN (@role, 'BOTH') AND t.code NOT LIKE 'MDL-%')
                  ))
             )
           ORDER BY
             CASE
               WHEN cfg.model_tpl_id IS NOT NULL AND v.id = t.current_version_id THEN 0
               WHEN cfg.model_tpl_id IS NOT NULL AND t.id = cfg.model_tpl_id THEN 1
               WHEN v.id = cfg.plan_ver_id THEN 2
               WHEN t.role IN (@role, 'BOTH') AND (
                    (pt.code IS NOT NULL AND t.code IN (CONCAT(@role, '-', pt.code), CONCAT(@role, '_', pt.code)))
                    OR (pt.name IS NOT NULL AND t.code IN (CONCAT(@role, '-', UPPER(pt.name)), CONCAT(@role, '_', UPPER(pt.name)), CONCAT(@role, '-', REPLACE(UPPER(pt.name), '-', '_')), CONCAT(@role, '_', REPLACE(UPPER(pt.name), '-', '_'))))
                  ) THEN 3
               WHEN t.role IN (@role, 'BOTH') AND t.code NOT LIKE 'MDL-%' THEN 4
               ELSE 5
             END,
             v.version_no DESC,
             v.id DESC
        `);

      const row = res.recordset[0];
      if (!row) return null;
      return {
        templateId: Number(row.template_id),
        templateCode: String(row.template_code),
        templateName: String(row.template_name),
        versionId: Number(row.version_id),
        versionNo: Number(row.version_no),
        publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
        publishedByName: row.published_by_name ? String(row.published_by_name) : null,
      };
    },

    async syncInspectionTemplate(input: SyncInspectionTemplateInput): Promise<boolean> {
      if (!GUID.test(input.inspectionId)) return false;
      const pool = await getPool();
      const tx = new sql.Transaction(pool);
      await tx.begin();

      try {
        const draftCol = await hasDraftColumns(tx);
        const existingRes = await new sql.Request(tx)
          .input("id", sql.UniqueIdentifier, input.inspectionId)
          .input("inspectorId", sql.BigInt, Number(input.inspectorId))
          .query<{ plan_id: number; role: InspectionRole; flags: string | null }>(`
            SELECT plan_id, role, flags
              FROM dbo.unit_inspections WITH (UPDLOCK, HOLDLOCK)
             WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
          `);

        if (existingRes.recordset.length === 0) {
          await tx.rollback();
          return false;
        }
        const existing = existingRes.recordset[0];

        if (input.clearDraft) {
          const cleanedFlags = stripDraftFromFlags(existing.flags);
          const req = new sql.Request(tx)
            .input("id", sql.UniqueIdentifier, input.inspectionId)
            .input("inspectorId", sql.BigInt, Number(input.inspectorId))
            .input("versionId", sql.Int, input.targetVersionId)
            .input("flags", sql.NVarChar(sql.MAX), cleanedFlags);
          await req.query(
            draftCol
              ? `
                UPDATE dbo.unit_inspections
                   SET template_version_id = @versionId,
                       draft_json = NULL,
                       draft_updated_at = NULL,
                       flags = @flags,
                       updated_at = SYSUTCDATETIME(),
                       updated_by = @inspectorId
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `
              : `
                UPDATE dbo.unit_inspections
                   SET template_version_id = @versionId,
                       flags = @flags,
                       updated_at = SYSUTCDATETIME(),
                       updated_by = @inspectorId
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `,
          );
        } else if (input.draft) {
          const serialized = JSON.stringify(input.draft);
          if (draftCol) {
            await new sql.Request(tx)
              .input("id", sql.UniqueIdentifier, input.inspectionId)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .input("versionId", sql.Int, input.targetVersionId)
              .input("draftJson", sql.NVarChar(sql.MAX), serialized)
              .query(`
                UPDATE dbo.unit_inspections
                   SET template_version_id = @versionId,
                       draft_json = @draftJson,
                       draft_updated_at = SYSUTCDATETIME(),
                       updated_at = SYSUTCDATETIME(),
                       updated_by = @inspectorId
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `);
          } else {
            const mergedFlags = mergeDraftIntoFlags(existing.flags, input.draft);
            await new sql.Request(tx)
              .input("id", sql.UniqueIdentifier, input.inspectionId)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .input("versionId", sql.Int, input.targetVersionId)
              .input("flags", sql.NVarChar(sql.MAX), mergedFlags)
              .query(`
                UPDATE dbo.unit_inspections
                   SET template_version_id = @versionId,
                       flags = @flags,
                       updated_at = SYSUTCDATETIME(),
                       updated_by = @inspectorId
                 WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
              `);
          }
        } else {
          await new sql.Request(tx)
            .input("id", sql.UniqueIdentifier, input.inspectionId)
            .input("inspectorId", sql.BigInt, Number(input.inspectorId))
            .input("versionId", sql.Int, input.targetVersionId)
            .query(`
              UPDATE dbo.unit_inspections
                 SET template_version_id = @versionId,
                     updated_at = SYSUTCDATETIME(),
                     updated_by = @inspectorId
               WHERE id = @id AND inspector_id = @inspectorId AND status = 'IN_PROGRESS'
            `);
        }

        const planVersionCol = existing.role === "QA" ? "qa_template_version_id" : "qc_template_version_id";
        await new sql.Request(tx)
          .input("planId", sql.BigInt, existing.plan_id)
          .input("versionId", sql.Int, input.targetVersionId)
          .query(`
            UPDATE dbo.plans
               SET ${planVersionCol} = @versionId,
                   updated_at = SYSUTCDATETIME()
             WHERE id = @planId
               AND status IN ${ACTIVE_PLAN_STATUSES_SQL}
               AND ISNULL(${planVersionCol}, -1) <> @versionId
          `);

        await tx.commit();
        return true;
      } catch (error) {
        await tx.rollback();
        throw error;
      }
    },

    async submitResult(input: CompletedInspectionInput): Promise<SubmitInspectionOutcome> {
      if (!GUID.test(input.inspectionId) || !GUID.test(input.workOrderId)) {
        return { kind: "not_found", message: "ไม่พบข้อมูลการตรวจนี้" };
      }
      const pool = await getPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin();

      try {
        // Acquire the work-order lock first, in the same order as claims.
        await new sql.Request(transaction)
          .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
          .query("SELECT id FROM dbo.work_orders WITH (UPDLOCK, HOLDLOCK) WHERE id = @workOrderId");
        const inspectRes = await new sql.Request(transaction)
          .input("id", sql.UniqueIdentifier, input.inspectionId)
          .input("owner", sql.BigInt, Number(input.inspectorId))
          .input("planId", sql.BigInt, input.planId)
          .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
          .input("role", sql.VarChar(8), input.role)
          .query(`
            SELECT id, status, result, serial_pump, inspection_no, flags
              FROM dbo.unit_inspections WITH (UPDLOCK, ROWLOCK)
             WHERE id = @id AND inspector_id = @owner AND plan_id = @planId
               AND work_order_id = @workOrderId AND role = @role
          `);

        if (inspectRes.recordset.length === 0) {
          await transaction.rollback();
          return { kind: "not_found", message: "ไม่พบข้อมูลการตรวจนี้" };
        }
        const current = inspectRes.recordset[0];
        if (current.status !== "IN_PROGRESS") {
          await transaction.rollback();
          return { kind: "not_in_progress", message: "รายการตรวจนี้ไม่ได้อยู่ในสถานะกำลังตรวจ" };
        }

        const draftCol = await hasDraftColumns(transaction);
        const correctionMeta = parseReturnedForCorrection(current.flags);
        const cleanedFlags = correctionMeta
          ? completeCorrectionFlags(current.flags, {
              correctedAt: new Date().toISOString(),
              correctedBy: input.inspectorId,
              previousResult: current.result ? String(current.result) : null,
              newResult: input.result,
            })
          : stripDraftFromFlags(current.flags);

        // 2. Update unit_inspections (and clear saved cross-device draft)
        await new sql.Request(transaction)
          .input("id", sql.UniqueIdentifier, input.inspectionId)
          .input("result", sql.VarChar(16), input.result)
          .input("action", sql.VarChar(10), input.action)
          .input("suggestedAction", sql.VarChar(10), input.suggestedAction)
          .input("flags", sql.NVarChar(sql.MAX), cleanedFlags)
          .input("inspectorId", sql.BigInt, Number(input.inspectorId))
          .query(
            draftCol
              ? `
                  UPDATE dbo.unit_inspections
                     SET status = 'COMPLETED',
                         submitted_at = SYSUTCDATETIME(),
                         result = @result,
                         action = @action,
                         suggested_action = @suggestedAction,
                         draft_json = NULL,
                         draft_updated_at = NULL,
                         flags = @flags,
                         updated_at = SYSUTCDATETIME(),
                         updated_by = @inspectorId
                   WHERE id = @id
                `
              : `
                  UPDATE dbo.unit_inspections
                     SET status = 'COMPLETED',
                         submitted_at = SYSUTCDATETIME(),
                         result = @result,
                         action = @action,
                         suggested_action = @suggestedAction,
                         flags = @flags,
                         updated_at = SYSUTCDATETIME(),
                         updated_by = @inspectorId
                   WHERE id = @id
                `,
          );

        // Check if measured_value column exists on dbo.item_defect_results (migration 031)
        const mvColCheck = await new sql.Request(transaction).query(`
          SELECT COL_LENGTH(N'dbo.item_defect_results', N'measured_value') AS has_mv
        `);
        const hasMeasuredValueCol = mvColCheck.recordset[0]?.has_mv != null;

        // 3. Upsert item_results & item_defect_results & media (in-place update on correction preserves all media per BR-06a)
        const existingMediaKeysByItem = new Map<string, Set<string>>();
        if (correctionMeta) {
          const existingMediaRes = await new sql.Request(transaction)
            .input("unitInspectionId", sql.UniqueIdentifier, input.inspectionId)
            .query<{ item_result_id: string; storage_key: string }>(`
              SELECT CAST(m.owner_id AS VARCHAR(36)) AS item_result_id, m.storage_key
                FROM dbo.media m
                JOIN dbo.item_results ir ON ir.id = m.owner_id
               WHERE ir.unit_inspection_id = @unitInspectionId
                 AND m.owner_type = 'INSPECTION_ITEM'
                 AND m.status = 'ACTIVE'
            `);
          for (const row of existingMediaRes.recordset) {
            const key = String(row.item_result_id).toLowerCase();
            let set = existingMediaKeysByItem.get(key);
            if (!set) {
              set = new Set();
              existingMediaKeysByItem.set(key, set);
            }
            set.add(String(row.storage_key));
          }
        }

        for (const [itemIdStr, answer] of Object.entries(input.answers)) {
          const itemId = Number(itemIdStr);
          if (!answer.status && !answer.value) continue;

          let itemResultId: string;
          if (correctionMeta) {
            const existingItemRes = await new sql.Request(transaction)
              .input("unitInspectionId", sql.UniqueIdentifier, input.inspectionId)
              .input("itemId", sql.Int, itemId)
              .input("status", sql.VarChar(10), answer.status ?? "NORMAL")
              .input("value", sql.NVarChar(500), answer.value ?? null)
              .input("remark", sql.NVarChar(500), answer.remark ?? null)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .query<{ id: string }>(`
                UPDATE dbo.item_results
                   SET status = @status,
                       value = @value,
                       remark = @remark,
                       updated_at = SYSUTCDATETIME(),
                       updated_by = @inspectorId
                OUTPUT CAST(INSERTED.id AS VARCHAR(36)) AS id
                 WHERE unit_inspection_id = @unitInspectionId AND item_id = @itemId
              `);
            if (existingItemRes.recordset.length > 0) {
              itemResultId = String(existingItemRes.recordset[0].id);
              // Detach defect link on preserved media before replacing defect rows (never delete photos — BR-06a)
              await new sql.Request(transaction)
                .input("itemResultId", sql.UniqueIdentifier, itemResultId)
                .query(`
                  UPDATE dbo.media
                     SET item_defect_result_id = NULL
                   WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @itemResultId;

                  DELETE FROM dbo.item_defect_results
                   WHERE item_result_id = @itemResultId;
                `);
            } else {
              const insertedRes = await new sql.Request(transaction)
                .input("unitInspectionId", sql.UniqueIdentifier, input.inspectionId)
                .input("itemId", sql.Int, itemId)
                .input("status", sql.VarChar(10), answer.status ?? "NORMAL")
                .input("value", sql.NVarChar(500), answer.value ?? null)
                .input("remark", sql.NVarChar(500), answer.remark ?? null)
                .input("inspectorId", sql.BigInt, Number(input.inspectorId))
                .query<{ id: string }>(`
                  INSERT INTO dbo.item_results (
                    unit_inspection_id, item_id, status, value, remark, created_by, updated_by
                  )
                  OUTPUT CAST(INSERTED.id AS VARCHAR(36)) AS id
                  VALUES (
                    @unitInspectionId, @itemId, @status, @value, @remark, @inspectorId, @inspectorId
                  )
                `);
              itemResultId = String(insertedRes.recordset[0].id);
            }
          } else {
            const itemResultRes = await new sql.Request(transaction)
              .input("unitInspectionId", sql.UniqueIdentifier, input.inspectionId)
              .input("itemId", sql.Int, itemId)
              .input("status", sql.VarChar(10), answer.status ?? "NORMAL")
              .input("value", sql.NVarChar(500), answer.value ?? null)
              .input("remark", sql.NVarChar(500), answer.remark ?? null)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .query(`
                INSERT INTO dbo.item_results (
                  unit_inspection_id, item_id, status, value, remark, created_by, updated_by
                )
                OUTPUT INSERTED.id
                VALUES (
                  @unitInspectionId, @itemId, @status, @value, @remark, @inspectorId, @inspectorId
                )
              `);
            itemResultId = String(itemResultRes.recordset[0].id);
          }

          const knownMediaKeys = existingMediaKeysByItem.get(itemResultId.toLowerCase());

          // Defects
          if (answer.defects && answer.defects.length > 0) {
            for (const d of answer.defects) {
              // Ensure defect_id actually exists in dbo.defects
              let defectId = Number(d.defectId);
              if (defectId === 901) defectId = 5;
              else if (defectId === 902) defectId = 10;
              else if (defectId === 903) defectId = 8;
              else if (defectId === 904) defectId = 120;
              else if (defectId === 905) defectId = 3;

              const defExists = await new sql.Request(transaction)
                .input("defId", sql.Int, defectId)
                .query(`SELECT 1 FROM dbo.defects WHERE id = @defId`);
              if (defExists.recordset.length === 0) {
                defectId = 3; // Fallback to DEF00001 (ชำรุด)
              }

              let itemDefectId: number | null = d.itemDefectId ? Number(d.itemDefectId) : null;
              if (itemDefectId != null) {
                const itemDefExists = await new sql.Request(transaction)
                  .input("idfId", sql.Int, itemDefectId)
                  .query(`SELECT 1 FROM dbo.item_defects WHERE id = @idfId`);
                if (itemDefExists.recordset.length === 0) {
                  itemDefectId = null;
                }
              }

              const validDispositions = ["CONCESSION", "REWORK", "REJECT", "CHOOSE"];
              const disposition = validDispositions.includes(d.disposition) ? d.disposition : "REWORK";
              const validSeverities = ["MINOR", "MAJOR", "CRITICAL"];
              const severity = validSeverities.includes(d.severity) ? d.severity : "MAJOR";
              const validCauses = ["SUPPLIER", "TRANSPORT", "INTERNAL", "UNKNOWN"];
              const causeTag = (d.causeTag && validCauses.includes(d.causeTag)) ? d.causeTag : null;
              const locationNote = d.locationNote?.trim() ? d.locationNote.trim().slice(0, 200) : null;
              const measuredValue = d.measuredValue?.trim() ? d.measuredValue.trim().slice(0, 100) : null;

              const idrReq = new sql.Request(transaction)
                .input("itemResultId", sql.UniqueIdentifier, itemResultId)
                .input("itemDefectId", sql.Int, itemDefectId)
                .input("defectId", sql.Int, defectId)
                .input("disposition", sql.VarChar(10), disposition)
                .input("severity", sql.VarChar(8), severity)
                .input("causeTag", sql.VarChar(16), causeTag)
                .input("locationNote", sql.NVarChar(200), locationNote)
                .input("inspectorId", sql.BigInt, Number(input.inspectorId));

              const idrInsert = hasMeasuredValueCol
                ? await idrReq
                    .input("measuredValue", sql.NVarChar(100), measuredValue)
                    .query<{ id: string }>(`
                      INSERT INTO dbo.item_defect_results (
                        item_result_id, item_defect_id, defect_id, disposition_applied, severity,
                        cause_tag, location_note, measured_value, created_by, updated_by
                      )
                      OUTPUT INSERTED.id
                      VALUES (
                        @itemResultId, @itemDefectId, @defectId, @disposition, @severity,
                        @causeTag, @locationNote, @measuredValue, @inspectorId, @inspectorId
                      )
                    `)
                : await idrReq.query<{ id: string }>(`
                    INSERT INTO dbo.item_defect_results (
                      item_result_id, item_defect_id, defect_id, disposition_applied, severity,
                      cause_tag, location_note, created_by, updated_by
                    )
                    OUTPUT INSERTED.id
                    VALUES (
                      @itemResultId, @itemDefectId, @defectId, @disposition, @severity,
                      @causeTag, @locationNote, @inspectorId, @inspectorId
                    )
                  `);

              const itemDefectResultId = idrInsert.recordset[0]?.id;

              // Insert photos attached directly to this defect ID and part (skip already-saved URIs on correction)
              if (d.photos && d.photos.length > 0) {
                for (const ph of d.photos) {
                  const photoUri = ph.uri || (ph as unknown as { url?: string }).url || "";
                  if (knownMediaKeys?.has(photoUri)) continue;
                  await new sql.Request(transaction)
                    .input("ownerId", sql.UniqueIdentifier, itemResultId)
                    .input("storageKey", sql.NVarChar(sql.MAX), photoUri)
                    .input("phash", sql.VarChar(64), ph.pHash ?? null)
                    .input("defectId", sql.Int, defectId)
                    .input("part", sql.NVarChar(100), d.part ?? ph.part ?? null)
                    .input("itemDefectResultId", sql.UniqueIdentifier, itemDefectResultId ?? null)
                    .input("inspectorId", sql.BigInt, Number(input.inspectorId))
                    .query(`
                      INSERT INTO dbo.media (
                        owner_type, owner_id, kind, storage_key, mime, phash,
                        defect_id, part, item_defect_result_id, created_by, updated_by
                      )
                      VALUES (
                        'INSPECTION_ITEM', @ownerId, 'PHOTO', @storageKey, 'image/jpeg', @phash,
                        @defectId, @part, @itemDefectResultId, @inspectorId, @inspectorId
                      )
                    `);
                }
              }
            }
          }

          // Photos not already inserted via defects
          const defectPhotoUris = new Set(
            (answer.defects ?? []).flatMap((d) => (d.photos ?? []).map((p) => p.uri)),
          );
          if (answer.photos && answer.photos.length > 0) {
            for (const ph of answer.photos) {
              if (defectPhotoUris.has(ph.uri)) continue;

              let photoDefectId: number | null = ph.defectId ? Number(ph.defectId) : null;
              if (photoDefectId != null) {
                if (photoDefectId === 901) photoDefectId = 5;
                else if (photoDefectId === 902) photoDefectId = 10;
                else if (photoDefectId === 903) photoDefectId = 8;
                else if (photoDefectId === 904) photoDefectId = 120;
                else if (photoDefectId === 905) photoDefectId = 3;

                const defExists = await new sql.Request(transaction)
                  .input("defId", sql.Int, photoDefectId)
                  .query(`SELECT 1 FROM dbo.defects WHERE id = @defId`);
                if (defExists.recordset.length === 0) {
                  photoDefectId = null;
                }
              }

              const photoUri = ph.uri || (ph as unknown as { url?: string }).url || "";
              if (knownMediaKeys?.has(photoUri)) continue;
              await new sql.Request(transaction)
                .input("ownerId", sql.UniqueIdentifier, itemResultId)
                .input("storageKey", sql.NVarChar(sql.MAX), photoUri)
                .input("phash", sql.VarChar(64), ph.pHash ?? null)
                .input("defectId", sql.Int, photoDefectId)
                .input("part", sql.NVarChar(100), ph.part ?? null)
                .input("inspectorId", sql.BigInt, Number(input.inspectorId))
                .query(`
                  INSERT INTO dbo.media (
                    owner_type, owner_id, kind, storage_key, mime, phash,
                    defect_id, part, created_by, updated_by
                  )
                  VALUES (
                    'INSPECTION_ITEM', @ownerId, 'PHOTO', @storageKey, 'image/jpeg', @phash,
                    @defectId, @part, @inspectorId, @inspectorId
                  )
                `);
            }
          }

          // Defect clips use the same unique (item, defect, part) identity as the template binding.
          if (correctionMeta) {
            await new sql.Request(transaction)
              .input("ownerId", sql.UniqueIdentifier, itemResultId)
              .input("userId", sql.BigInt, Number(input.inspectorId))
              .query(`UPDATE dbo.media SET status = 'ARCHIVED', updated_by = @userId, updated_at = SYSUTCDATETIME()
                       WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @ownerId
                         AND kind = 'VIDEO' AND defect_id IS NOT NULL AND status = 'ACTIVE'`);
          }
          for (const clip of answer.defectVideos ?? []) {
            await new sql.Request(transaction)
              .input("ownerId", sql.UniqueIdentifier, itemResultId)
              .input("defectId", sql.Int, clip.defectId)
              .input("part", sql.NVarChar(100), clip.part ?? null)
              .input("storageKey", sql.NVarChar(sql.MAX), clip.uri)
              .input("mime", sql.VarChar(64), clip.uri.startsWith("data:video/webm") ? "video/webm" : "video/mp4")
              .input("userId", sql.BigInt, Number(input.inspectorId))
              .query(`
                DECLARE @finding UNIQUEIDENTIFIER = (
                  SELECT TOP (1) dr.id FROM dbo.item_defect_results dr
                  JOIN dbo.item_defects b ON b.id = dr.item_defect_id
                  WHERE dr.item_result_id = @ownerId AND b.defect_id = @defectId AND ISNULL(b.part, '') = ISNULL(@part, '')
                );
                UPDATE dbo.media SET status = 'ACTIVE', item_defect_result_id = @finding,
                       updated_by = @userId, updated_at = SYSUTCDATETIME()
                 WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @ownerId AND kind = 'VIDEO'
                   AND defect_id = @defectId AND ISNULL(part, '') = ISNULL(@part, '') AND storage_key = @storageKey;
                IF @@ROWCOUNT = 0
                  INSERT INTO dbo.media (owner_type, owner_id, kind, storage_key, mime, defect_id, part,
                                         item_defect_result_id, created_by, updated_by)
                  VALUES ('INSPECTION_ITEM', @ownerId, 'VIDEO', @storageKey, @mime, @defectId, @part,
                          @finding, @userId, @userId)
              `);
          }
          // Topic video
          if (answer.video && !knownMediaKeys?.has(answer.video.uri)) {
            await new sql.Request(transaction)
              .input("ownerId", sql.UniqueIdentifier, itemResultId)
              .input("storageKey", sql.NVarChar(sql.MAX), answer.video.uri)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .query(`
                INSERT INTO dbo.media (
                  owner_type, owner_id, kind, storage_key, mime, created_by, updated_by
                )
                VALUES (
                  'INSPECTION_ITEM', @ownerId, 'VIDEO', @storageKey, 'video/mp4', @inspectorId, @inspectorId
                )
              `);
          }
        }

        if (!correctionMeta) {
          await insertUnitPhotos(transaction, input.inspectionId, input.unitPhotos, input.inspectorId);
        }
        if (input.overviewVideo) {
          await new sql.Request(transaction)
            .input("ownerId", sql.UniqueIdentifier, input.inspectionId)
            .input("storageKey", sql.NVarChar(sql.MAX), input.overviewVideo.uri)
            .input("mime", sql.VarChar(100), input.overviewVideo.uri.startsWith("data:video/mp4") ? "video/mp4" : "video/webm")
            .input("userId", sql.BigInt, Number(input.inspectorId))
            .query(`
              UPDATE dbo.media SET status = 'ARCHIVED', updated_by = @userId
              WHERE owner_type = 'UNIT_INSPECTION' AND owner_id = @ownerId AND kind = 'VIDEO'
                AND status = 'ACTIVE' AND storage_key <> @storageKey;
              IF NOT EXISTS (
                SELECT 1 FROM dbo.media WHERE owner_type = 'UNIT_INSPECTION' AND owner_id = @ownerId
                  AND kind = 'VIDEO' AND status = 'ACTIVE' AND storage_key = @storageKey
              )
                INSERT INTO dbo.media (owner_type, owner_id, kind, storage_key, mime, created_by, updated_by)
                VALUES ('UNIT_INSPECTION', @ownerId, 'VIDEO', @storageKey, @mime, @userId, @userId);
            `);
        }

        // 4. Update work_orders.qty_done (for QC) or QA work_order + plan status (for QA)
        // On correction re-submit (FR-RPT-05 Mode ข), do NOT double-increment qty_done / qc_done_total!
        let woRow: { qty_done: number; qty_need: number };
        if (correctionMeta) {
          const woRes = await new sql.Request(transaction)
            .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
            .query<{ qty_done: number; qty_need: number }>(`
              SELECT qty_done, qty_need FROM dbo.work_orders WHERE id = @workOrderId
            `);
          woRow = woRes.recordset[0] ?? { qty_done: 1, qty_need: 1 };

          // If zero returned-for-correction units remain open on this plan, restore the plan to its pre-return review status
          const remainingReturnsRes = await new sql.Request(transaction)
            .input("planId", sql.BigInt, input.planId)
            .query<{ cnt: number }>(`
              SELECT COUNT(*) AS cnt
                FROM dbo.unit_inspections
               WHERE plan_id = @planId
                 AND status = 'IN_PROGRESS'
                 AND flags LIKE N'%"returnedForCorrection"%'
            `);
          const remainingReturns = Number(remainingReturnsRes.recordset[0]?.cnt ?? 0);
          if (remainingReturns === 0) {
            const restoreStatus = ["QC_REVIEW", "QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW"].includes(
              correctionMeta.previousPlanStatus,
            )
              ? correctionMeta.previousPlanStatus
              : "REPORT_REVIEW";
            const restoreReason = `ผู้ตรวจแก้ไขเครื่อง ${current.serial_pump} เรียบร้อย (ครั้งที่ ${correctionMeta.revisionNo}) — ส่งกลับรอตรวจทาน`.slice(
              0,
              400,
            );
            await new sql.Request(transaction)
              .input("planId", sql.BigInt, input.planId)
              .input("restoreStatus", sql.VarChar(16), restoreStatus)
              .input("inspectorId", sql.BigInt, Number(input.inspectorId))
              .input("reason", sql.NVarChar(400), restoreReason)
              .query(`
                DECLARE @cur VARCHAR(16);
                SELECT @cur = status FROM dbo.plans WHERE id = @planId;
                IF @cur IS NOT NULL AND @cur <> @restoreStatus AND @cur NOT IN ('COMPLETED', 'CANCELLED')
                BEGIN
                  UPDATE dbo.plans
                     SET status = @restoreStatus,
                         updated_at = SYSUTCDATETIME(),
                         updated_by = @inspectorId
                   WHERE id = @planId;

                  INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
                  VALUES (@planId, @cur, @restoreStatus, @inspectorId, @reason);
                END
              `);
          }
        } else if (input.role === "QA") {
          const updateQaWoRes = await new sql.Request(transaction)
            .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
            .query<{ qty_done: number; qty_need: number }>(`
              UPDATE dbo.work_orders
                 SET qty_done = qty_done + 1, updated_at = SYSUTCDATETIME()
              OUTPUT INSERTED.qty_done, INSERTED.qty_need
               WHERE id = @workOrderId AND type = 'QA'
            `);

          if (updateQaWoRes.recordset.length > 0) {
            woRow = updateQaWoRes.recordset[0];
          } else {
            const woRes = await new sql.Request(transaction)
              .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
              .query<{ qty_done: number; qty_need: number }>(`
                SELECT qty_done, qty_need FROM dbo.work_orders WHERE id = @workOrderId
              `);
            woRow = woRes.recordset[0] ?? { qty_done: 1, qty_need: 1 };
          }

          await new sql.Request(transaction)
            .input("planId", sql.BigInt, input.planId)
            .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
            .input("inspectorId", sql.BigInt, Number(input.inspectorId))
            .query(`
              DECLARE @prev_status VARCHAR(16), @qa_req INT, @qa_done INT;
              SELECT @prev_status = p.status,
                     @qa_req = COALESCE(p.qa_required, (SELECT TOP 1 qty_need FROM dbo.work_orders WHERE id = @workOrderId), 1),
                     @qa_done = (SELECT COUNT(*) FROM dbo.unit_inspections WHERE plan_id = @planId AND role = 'QA' AND status = 'COMPLETED')
                FROM dbo.plans p
               WHERE p.id = @planId;

              IF @prev_status = 'QA_PENDING'
              BEGIN
                  UPDATE dbo.plans
                     SET status = 'QA_IN_PROGRESS',
                         qa_accepted_at = COALESCE(qa_accepted_at, SYSUTCDATETIME()),
                         qa_accepted_by = COALESCE(qa_accepted_by, @inspectorId),
                         updated_at = SYSUTCDATETIME(),
                         updated_by = @inspectorId
                   WHERE id = @planId;

                  INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
                  VALUES (@planId, 'QA_PENDING', 'QA_IN_PROGRESS', @inspectorId, N'QA เริ่มสุ่มตรวจเครื่องแรก');
              END
            `);
        } else {
          const updateWoRes = await new sql.Request(transaction)
            .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
            .query(`
              UPDATE dbo.work_orders
                 SET qty_done = qty_done + 1, updated_at = SYSUTCDATETIME()
               OUTPUT INSERTED.qty_done, INSERTED.qty_need
               WHERE id = @workOrderId
            `);

          woRow = updateWoRes.recordset[0] ?? { qty_done: 0, qty_need: 0 };

          // 5. Update plans.qc_done_total
          await new sql.Request(transaction)
            .input("planId", sql.BigInt, input.planId)
            .query(`
              UPDATE dbo.plans
                 SET qc_done_total = qc_done_total + 1, updated_at = SYSUTCDATETIME()
               WHERE id = @planId
            `);
        }

        // 6. Auto-complete work order if qty_done >= qty_need and no pending rework
        await new sql.Request(transaction)
          .input("workOrderId", sql.UniqueIdentifier, input.workOrderId)
          .query(`
            UPDATE dbo.work_orders
               SET status = 'SUBMITTED', updated_at = SYSUTCDATETIME()
             WHERE id = @workOrderId
               AND status = 'IN_PROGRESS'
               AND type = 'QC'
               AND qty_done >= qty_need
               AND ${qcAssignmentsMetSql("@workOrderId")}
               AND NOT EXISTS (
                 SELECT 1 FROM dbo.unit_inspections ui
                  WHERE ui.work_order_id = @workOrderId
                    AND ui.status = 'COMPLETED'
                    AND ui.result = 'NOT_PASSED'
                    AND ui.action = 'REWORK'
                    AND NOT EXISTS (
                      SELECT 1 FROM dbo.unit_inspections child
                       WHERE child.parent_inspection_id = ui.id
                         AND child.status = 'COMPLETED'
                         AND child.result IN ('PASS', 'CONCESSION')
                    )
               );
          `);

        await transaction.commit();

        return {
          kind: "saved",
          inspection: {
            id: input.inspectionId,
            planId: input.planId,
            workOrderId: input.workOrderId,
            role: input.role,
            cycleNo: 1,
            roundNo: 1,
            inspectionNo: current.inspection_no,
            serialPump: current.serial_pump,
            serialMotor: null,
            serialSupplier: null,
            serialEntryMode: "MANUAL",
            entryMode: "LIVE",
            inspectorId: input.inspectorId,
            startedAt: new Date(),
            submittedAt: new Date(),
            result: input.result,
            action: input.action,
            suggestedAction: input.suggestedAction,
            status: "COMPLETED",
          },
          qtyDone: woRow?.qty_done ?? 1,
          qtyNeed: woRow?.qty_need ?? 10,
        };
      } catch (err) {
        await transaction.rollback();
        throw err;
      }
    },

    async getPendingReworks(inspectorId?: string | null): Promise<PendingReworkItem[]> {
      const pool = await getPool();
      const req = pool.request();
      let where = `
        WHERE ui.status = 'COMPLETED'
          AND ui.result = 'NOT_PASSED'
          AND ui.action = 'REWORK'
          AND NOT EXISTS (
            SELECT 1 FROM dbo.unit_inspections child
             WHERE child.parent_inspection_id = ui.id
               AND child.status IN ('COMPLETED', 'IN_PROGRESS')
          )
      `;
      if (inspectorId && /^\d+$/.test(String(inspectorId))) {
        req.input("inspectorId", sql.BigInt, Number(inspectorId));
        where += `
          AND (
            ui.inspector_id = @inspectorId
            OR TRY_CAST(JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.adminOrder.assignedInspectorId') AS BIGINT) = @inspectorId
            OR (
              ui.flags LIKE N'%"adminOrder"%'
              AND EXISTS (
                SELECT 1 FROM dbo.work_order_assignees wa
                 WHERE wa.work_order_id = COALESCE(
                         TRY_CONVERT(UNIQUEIDENTIFIER, JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.adminOrder.qcWorkOrderId')),
                         ui.work_order_id
                       )
                   AND wa.user_id = @inspectorId
              )
            )
          )
        `;
      }

      const res = await req.query<{
        id: string;
        work_order_id: string;
        wo_no: string;
        plan_id: number;
        plan_no: string;
        model_code: string;
        description: string | null;
        serial_pump: string;
        round_no: number;
        role: InspectionRole;
        submitted_at: string | null;
        inspector_id: string;
        inspector_name: string;
        flags: string | null;
        inspector_is_qc_only: boolean;
        failed_item_count: number;
        defect_names: string | null;
      }>(`
        SELECT
          CAST(ui.id AS VARCHAR(36)) AS id,
          CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
          COALESCE(wo.wo_no, '') AS wo_no,
          ui.plan_id,
          COALESCE(p.plan_no, '') AS plan_no,
          COALESCE(m.code, '') AS model_code,
          p.description,
          ui.serial_pump,
          ui.round_no,
          ui.role,
          CONVERT(VARCHAR(33), ui.submitted_at, 126) AS submitted_at,
          CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
          COALESCE(u.full_name, u.employee_code, '') AS inspector_name,
          ui.flags,
          CAST(CASE
            WHEN EXISTS (
              SELECT 1 FROM dbo.user_roles ur
               WHERE ur.user_id = ui.inspector_id
                 AND ur.role IN ('QC_INSPECTOR', 'QC_HEAD')
            ) AND NOT EXISTS (
              SELECT 1 FROM dbo.user_roles ur
               WHERE ur.user_id = ui.inspector_id
                 AND ur.role IN ('QA_INSPECTOR', 'QA_HEAD')
            ) THEN 1 ELSE 0
          END AS BIT) AS inspector_is_qc_only,
          (
            SELECT COUNT(DISTINCT ir.item_id)
              FROM dbo.item_results ir
             WHERE ir.unit_inspection_id = ui.id AND ir.status = 'FAIL'
          ) AS failed_item_count,
          (
            SELECT STRING_AGG(d.name_th, N', ')
              FROM dbo.item_results ir
              JOIN dbo.item_defect_results idr ON idr.item_result_id = ir.id
              JOIN dbo.defects d ON d.id = idr.defect_id
             WHERE ir.unit_inspection_id = ui.id
          ) AS defect_names
        FROM dbo.unit_inspections ui
        LEFT JOIN dbo.work_orders wo ON wo.id = ui.work_order_id
        LEFT JOIN dbo.plans p ON p.id = ui.plan_id
        LEFT JOIN dbo.models m ON m.id = p.model_id
        LEFT JOIN dbo.users u ON u.id = ui.inspector_id
        ${where}
        ORDER BY ui.updated_at DESC, ui.submitted_at DESC
      `);

      return res.recordset.map((row) => {
        const adminStatus = resolveUnitAdminStatus(row.flags, {
          hasChildInspection: false,
          action: "REWORK",
        });
        const adminOrder = adminStatus?.phase === "REWORK_PENDING" ? adminStatus : null;
        const qaRework = parseQaReworkFlag(row.flags);
        const reworkSide: InspectionRole = adminOrder
          ? "QC"
          : qaRework?.ownerSide
            ? qaRework.ownerSide
            : row.role === "QA" && row.inspector_is_qc_only
              ? "QC"
              : row.role;
        return {
          id: row.id,
          workOrderId: adminOrder?.qcWorkOrderId || row.work_order_id,
          woNo: adminOrder?.qcWoNo || row.wo_no,
          planId: Number(row.plan_id),
          planNo: row.plan_no,
          modelCode: row.model_code,
          description: row.description,
          serialPump: row.serial_pump,
          roundNo: row.round_no,
          failedItemCount: Number(row.failed_item_count || 0),
          defectNames: row.defect_names || null,
          role: row.role,
          reworkSide,
          submittedAt: row.submitted_at,
          inspectorId: adminOrder?.assignedInspectorId || row.inspector_id,
          inspectorName: adminOrder?.assignedInspectorName || row.inspector_name,
          ...(adminOrder ? { adminOrder } : {}),
        };
      });
    },

    async getReworkDetails(inspectionId: string): Promise<ReworkDetails | null> {
      if (!GUID.test(inspectionId)) return null;
      const pool = await getPool();

      const inspectRes = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .query(`
          SELECT CAST(ui.id AS VARCHAR(36)) AS id, ui.plan_id,
                 CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
                 ui.template_version_id, ui.role, ui.cycle_no, ui.round_no, ui.inspection_no,
                 ui.serial_pump, ui.serial_motor, ui.serial_supplier,
                 ui.serial_entry_mode, ui.entry_mode,
                 CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
                 COALESCE(u.full_name, u.employee_code) AS inspector_name,
                 ui.started_at, ui.submitted_at,
                 ui.result, ui.action, ui.suggested_action, ui.status, ui.flags,
                 COALESCE(p.plan_no, '') AS plan_no,
                 COALESCE(m.code, '') AS model_code,
                 p.description
            FROM dbo.unit_inspections ui
            JOIN dbo.plans p ON p.id = ui.plan_id
            LEFT JOIN dbo.models m ON m.id = p.model_id
            LEFT JOIN dbo.users u ON u.id = ui.inspector_id
           WHERE ui.id = @id
        `);

      if (inspectRes.recordset.length === 0) return null;
      const r = inspectRes.recordset[0];
      if (r.status !== "COMPLETED" || r.action !== "REWORK") {
        return null;
      }

      const stored: StoredInspection = {
        id: r.id,
        planId: Number(r.plan_id),
        workOrderId: r.work_order_id,
        role: r.role,
        cycleNo: r.cycle_no,
        roundNo: r.round_no,
        inspectionNo: r.inspection_no,
        serialPump: r.serial_pump,
        serialMotor: r.serial_motor,
        serialSupplier: r.serial_supplier,
        serialEntryMode: r.serial_entry_mode,
        entryMode: r.entry_mode,
        inspectorId: String(r.inspector_id),
        inspectorName: r.inspector_name,
        startedAt: r.started_at,
        submittedAt: r.submitted_at,
        result: r.result,
        action: r.action,
        suggestedAction: r.suggested_action,
        status: r.status,
      };

      const itemsRes = await pool
        .request()
        .input("id", sql.UniqueIdentifier, inspectionId)
        .query<{
          item_result_id: string;
          item_id: number;
          seq: number;
          topic_code: string | null;
          title: string;
          video_rule: VideoRule;
          remark: string | null;
        }>(`
          SELECT CAST(ir.id AS VARCHAR(36)) AS item_result_id,
                 ir.item_id, ci.seq, ci.topic_code, ci.title, ci.video_rule, ir.remark
            FROM dbo.item_results ir
            JOIN dbo.checklist_items ci ON ci.id = ir.item_id
           WHERE ir.unit_inspection_id = @id AND ir.status = 'FAIL'
           ORDER BY ci.seq ASC
        `);

      const failedItems: FailedItemFinding[] = [];

      for (const row of itemsRes.recordset) {
        const defRes = await pool
          .request()
          .input("itemResultId", sql.UniqueIdentifier, row.item_result_id)
          .query<{
            defect_id: number;
            code: string;
            name_th: string;
            severity: Severity;
            disposition: Disposition;
            part: string | null;
            requires_video: boolean;
            cause_tag: CauseTag | null;
            location_note: string | null;
          }>(`
            SELECT idr.defect_id,
                   d.code,
                   d.name_th,
                   idr.severity,
                   idr.disposition_applied AS disposition,
                   idf.part,
                   COALESCE(d.requires_video, 0) AS requires_video,
                   idr.cause_tag,
                   idr.location_note
              FROM dbo.item_defect_results idr
              JOIN dbo.defects d ON d.id = idr.defect_id
              LEFT JOIN dbo.item_defects idf ON idf.id = idr.item_defect_id
             WHERE idr.item_result_id = @itemResultId
          `);

        const defects: SelectedDefect[] = defRes.recordset.map((d) => ({
          defectId: d.defect_id,
          code: d.code,
          nameTh: d.name_th,
          part: d.part,
          severity: d.severity,
          disposition: d.disposition,
          requiresVideo: Boolean(d.requires_video),
          causeTag: d.cause_tag,
          locationNote: d.location_note,
        }));

        const mediaRes = await pool
          .request()
          .input("itemResultId", sql.UniqueIdentifier, row.item_result_id)
          .query<{
            kind: string;
            storage_key: string;
            phash: string | null;
            created_at: Date;
            defect_id: number | null;
            part: string | null;
          }>(`
            SELECT kind, storage_key, phash, created_at, defect_id, part
              FROM dbo.media
             WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @itemResultId AND status = 'ACTIVE'
          `);

        const photos = mediaRes.recordset
          .filter((m) => m.kind === "PHOTO")
          .map((m) => ({
            uri: m.storage_key,
            timestamp: m.created_at.toISOString(),
            pHash: m.phash,
            defectId: m.defect_id ?? undefined,
            part: m.part ?? undefined,
          }));

        const defectsWithPhotos = defects.map((d) => ({
          ...d,
          photos: photos.filter(
            (p) => p.defectId === d.defectId && (!d.part || !p.part || p.part === d.part),
          ),
        }));

        const videoRow = mediaRes.recordset.find((m) => m.kind === "VIDEO" && m.defect_id == null);
        const video = videoRow
          ? {
              uri: videoRow.storage_key,
              durationSeconds: 15,
            }
          : null;

        failedItems.push({
          itemId: row.item_id,
          seq: row.seq,
          topicCode: row.topic_code,
          title: row.title,
          videoRule: row.video_rule,
          defects: defectsWithPhotos,
          photos,
          video,
          remark: row.remark,
        });
      }

      // Fetch all checklist item results from original inspection (for pre-filling passed items)
      const previousAnswers: Record<number, ItemAnswer> = {};
      try {
        const allItemsRes = await pool
          .request()
          .input("id", sql.UniqueIdentifier, inspectionId)
          .query<{
            item_id: number;
            status: "NORMAL" | "FAIL" | "NA";
            value: string | null;
            remark: string | null;
          }>(`
            SELECT ir.item_id, ir.status, ir.value, ir.remark
              FROM dbo.item_results ir
             WHERE ir.unit_inspection_id = @id
          `);

        for (const row of allItemsRes.recordset) {
          previousAnswers[row.item_id] = {
            status: row.status,
            value: row.value ?? null,
            remark: row.remark,
          };
        }
      } catch (err) {
        console.error("Failed to load previousAnswers for rework", inspectionId, err);
      }

      let template = null;
      try {
        template = await this.getTemplate(Number(r.plan_id), r.role, r.template_version_id);
      } catch (err) {
        console.error("Failed to load template for rework", r.plan_id, r.role, err);
      }

      const adminStatus = resolveUnitAdminStatus(r.flags, {
        hasChildInspection: false,
        action: r.action,
      });

      return {
        inspection: stored,
        planNo: r.plan_no,
        modelCode: r.model_code,
        description: r.description,
        failedItems,
        template,
        previousAnswers,
        ...(adminStatus?.phase === "REWORK_PENDING" ? { adminOrder: adminStatus } : {}),
      };
    },

    async submitRework(input: SubmitReworkInput, inspectorId: string): Promise<SubmitInspectionOutcome> {
      if (!GUID.test(input.parentInspectionId)) {
        return { kind: "not_found", message: "ไม่พบข้อมูลการตรวจเดิม" };
      }

      const pool = await getPool();
      const transaction = new sql.Transaction(pool);
      await transaction.begin();

      try {
        const inspectRes = await new sql.Request(transaction)
          .input("id", sql.UniqueIdentifier, input.parentInspectionId)
          .input("submittingInspector", sql.BigInt, Number(inspectorId))
          .query(`
            SELECT id, plan_id, work_order_id, role, cycle_no, round_no, inspection_no,
                   serial_pump, serial_motor, serial_supplier, serial_entry_mode, entry_mode,
                   template_version_id, status, action, flags,
                   COALESCE(
                     (SELECT COALESCE(NULLIF(LTRIM(RTRIM(full_name)), N''), employee_code) FROM dbo.users WHERE id = @submittingInspector),
                     N'ผู้ตรวจ QC'
                   ) AS submitting_inspector_name
              FROM dbo.unit_inspections WITH (UPDLOCK, ROWLOCK)
             WHERE id = @id
          `);

        if (inspectRes.recordset.length === 0) {
          await transaction.rollback();
          return { kind: "not_found", message: "ไม่พบข้อมูลการตรวจเดิม" };
        }
        const parent = inspectRes.recordset[0];
        if (parent.status !== "COMPLETED" || parent.action !== "REWORK") {
          await transaction.rollback();
          return { kind: "not_in_progress", message: "รายการตรวจนี้ไม่ได้อยู่ในสถานะส่งซ่อม (Rework)" };
        }

        const result = reworkResult(input.answers);
        const allPassed = result === "PASS";
        const action = allPassed ? null : (input.decision ?? "REWORK");
        const nextRoundNo = parent.round_no + 1;
        const parentAdminOrder = parseAdminOrderFlag(parent.flags);
        const parentQaRework = parseQaReworkFlag(parent.flags);
        const childFlags =
          parentAdminOrder?.kind === "REWORK"
            ? JSON.stringify({
                adminOrderCompleted: {
                  orderedBy: parentAdminOrder.orderedBy,
                  orderedAt: parentAdminOrder.orderedAt,
                  reason: parentAdminOrder.reason,
                  completedBy: String(parent.submitting_inspector_name ?? "ผู้ตรวจ QC"),
                  completedAt: new Date().toISOString(),
                } satisfies AdminOrderCompletedFlag,
              })
            : action === "REWORK" && parentQaRework?.ownerSide === "QC"
              ? JSON.stringify({ qaRework: { ...parentQaRework, assignedInspectorId: inspectorId } })
              : null;

        const insertRes = await new sql.Request(transaction)
          .input("planId", sql.BigInt, parent.plan_id)
          .input("workOrderId", sql.UniqueIdentifier, parent.work_order_id)
          .input("role", sql.VarChar(8), parent.role)
          .input("cycleNo", sql.Int, parent.cycle_no)
          .input("roundNo", sql.Int, nextRoundNo)
          .input("parentId", sql.UniqueIdentifier, parent.id)
          .input("inspectionNo", sql.Int, parent.inspection_no)
          .input("serialPump", sql.NVarChar(64), parent.serial_pump)
          .input("serialMotor", sql.NVarChar(64), parent.serial_motor)
          .input("serialSupplier", sql.NVarChar(64), parent.serial_supplier)
          .input("serialEntryMode", sql.VarChar(16), parent.serial_entry_mode)
          .input("entryMode", sql.VarChar(16), parent.entry_mode)
          .input("templateVersionId", sql.Int, parent.template_version_id)
          .input("inspectorId", sql.BigInt, Number(inspectorId))
          .input("result", sql.VarChar(16), result)
          .input("action", sql.VarChar(10), action)
          .input("flags", sql.NVarChar(sql.MAX), childFlags)
          .query(`
            INSERT INTO dbo.unit_inspections (
              plan_id, work_order_id, role, cycle_no, round_no, parent_inspection_id, inspection_no,
              serial_pump, serial_motor, serial_supplier, serial_entry_mode, entry_mode,
              template_version_id, inspector_id, started_at, submitted_at, result, action,
              suggested_action, flags, status, created_by, updated_by
            )
            OUTPUT INSERTED.id
            VALUES (
              @planId, @workOrderId, @role, @cycleNo, @roundNo, @parentId, @inspectionNo,
              @serialPump, @serialMotor, @serialSupplier, @serialEntryMode, @entryMode,
              @templateVersionId, @inspectorId, SYSUTCDATETIME(), SYSUTCDATETIME(), @result, @action,
              @action, @flags, 'COMPLETED', @inspectorId, @inspectorId
            )
          `);

        const childId = insertRes.recordset[0].id;

        for (const [itemIdStr, ans] of Object.entries(input.answers)) {
          const itemId = Number(itemIdStr);
          const itemRes = await new sql.Request(transaction)
            .input("unitInspectionId", sql.UniqueIdentifier, childId)
            .input("itemId", sql.Int, itemId)
            .input("status", sql.VarChar(10), ans.status ?? "NORMAL")
            .input("remark", sql.NVarChar(500), ans.remark ?? null)
            .input("inspectorId", sql.BigInt, Number(inspectorId))
            .query(`
              INSERT INTO dbo.item_results (
                unit_inspection_id, item_id, status, remark, created_by, updated_by
              )
              OUTPUT INSERTED.id
              VALUES (
                @unitInspectionId, @itemId, @status, @remark, @inspectorId, @inspectorId
              )
            `);

          const itemResultId = itemRes.recordset[0].id;

          if (ans.fixes && ans.fixes.length > 0) {
            for (const fix of ans.fixes) {
              await new sql.Request(transaction)
                .input("itemResultId", sql.UniqueIdentifier, itemResultId)
                .input("defectId", sql.Int, Number(fix.defectId))
                .input("disposition", sql.VarChar(10), "REWORK")
                .input("severity", sql.VarChar(8), "MAJOR")
                .input("fixNote", sql.NVarChar(500), reworkFixDescription(fix))
                .input("inspectorId", sql.BigInt, Number(inspectorId))
                .query(`
                  INSERT INTO dbo.item_defect_results (
                    item_result_id, defect_id, disposition_applied, severity, fix_note, created_by, updated_by
                  )
                  VALUES (
                    @itemResultId, @defectId, @disposition, @severity, @fixNote, @inspectorId, @inspectorId
                  )
                `);
            }
          }

          if (ans.defects && ans.defects.length > 0) {
            const fixedDefectIds = new Set((ans.fixes ?? []).map((f) => Number(f.defectId)));
            for (const d of ans.defects) {
              if (fixedDefectIds.has(Number(d.defectId))) continue;
              await new sql.Request(transaction)
                .input("itemResultId", sql.UniqueIdentifier, itemResultId)
                .input("itemDefectId", sql.Int, d.itemDefectId ?? null)
                .input("defectId", sql.Int, Number(d.defectId))
                .input("disposition", sql.VarChar(10), d.disposition ?? "REWORK")
                .input("severity", sql.VarChar(8), d.severity ?? "MAJOR")
                .input("causeTag", sql.VarChar(16), d.causeTag ?? "INTERNAL")
                .input("locationNote", sql.NVarChar(200), d.locationNote ?? null)
                .input("inspectorId", sql.BigInt, Number(inspectorId))
                .query(`
                  INSERT INTO dbo.item_defect_results (
                    item_result_id, item_defect_id, defect_id, disposition_applied, severity,
                    cause_tag, location_note, created_by, updated_by
                  )
                  VALUES (
                    @itemResultId, @itemDefectId, @defectId, @disposition, @severity,
                    @causeTag, @locationNote, @inspectorId, @inspectorId
                  )
                `);
            }
          }

          if (ans.photos && ans.photos.length > 0) {
            for (const ph of ans.photos) {
              const photoUri = ph.uri || (ph as unknown as { url?: string }).url || "";
              if (!photoUri) continue;
              await new sql.Request(transaction)
                .input("ownerId", sql.UniqueIdentifier, itemResultId)
                .input("storageKey", sql.NVarChar(sql.MAX), photoUri)
                .input("phash", sql.VarChar(64), ph.pHash ?? null)
                .input("inspectorId", sql.BigInt, Number(inspectorId))
                .query(`
                  INSERT INTO dbo.media (
                    owner_type, owner_id, kind, storage_key, mime, phash, created_by, updated_by
                  )
                  VALUES (
                    'INSPECTION_ITEM', @ownerId, 'PHOTO', @storageKey, 'image/jpeg', @phash, @inspectorId, @inspectorId
                  )
                `);
            }
          }

          if (ans.video) {
            await new sql.Request(transaction)
              .input("ownerId", sql.UniqueIdentifier, itemResultId)
              .input("storageKey", sql.NVarChar(sql.MAX), ans.video.uri)
              .input("inspectorId", sql.BigInt, Number(inspectorId))
              .query(`
                INSERT INTO dbo.media (
                  owner_type, owner_id, kind, storage_key, mime, created_by, updated_by
                )
                VALUES (
                  'INSPECTION_ITEM', @ownerId, 'VIDEO', @storageKey, 'video/mp4', @inspectorId, @inspectorId
                )
              `);
          }
        }

        // Auto-complete work order if rework resolved and all units inspected with no pending rework
        if (allPassed) {
          await insertUnitPhotos(transaction, String(childId), input.unitPhotos, inspectorId);
        }

        const targetQcWoId = parentAdminOrder?.qcWorkOrderId ?? parent.work_order_id;
        if (targetQcWoId) {
          await new sql.Request(transaction)
            .input("workOrderId", sql.UniqueIdentifier, targetQcWoId)
            .query(`
              UPDATE dbo.work_orders
                 SET status = 'SUBMITTED', updated_at = SYSUTCDATETIME()
               WHERE id = @workOrderId
                 AND status = 'IN_PROGRESS'
                 AND type = 'QC'
                 AND qty_done >= qty_need
                 AND ${qcAssignmentsMetSql("@workOrderId")}
                 AND NOT EXISTS (
                   SELECT 1 FROM dbo.unit_inspections ui
                    WHERE (
                            ui.work_order_id = @workOrderId
                            OR TRY_CONVERT(UNIQUEIDENTIFIER, JSON_VALUE(CASE WHEN ISJSON(ui.flags) = 1 THEN ui.flags END, '$.adminOrder.qcWorkOrderId')) = @workOrderId
                          )
                      AND ui.status = 'COMPLETED'
                      AND ui.result = 'NOT_PASSED'
                      AND ui.action = 'REWORK'
                      AND NOT EXISTS (
                        SELECT 1 FROM dbo.unit_inspections child
                         WHERE child.parent_inspection_id = ui.id
                           AND child.status IN ('COMPLETED', 'IN_PROGRESS')
                      )
                 );
            `);
        }

        // If this resolved an Admin-ordered Rework and zero pending reworks / returns remain on the plan,
        // restore the plan's previous review/QA status (mapping COMPLETED -> REPORT_REVIEW so QA Head / Report Review can sign off).
        const mappedRestoreStatus =
          parentAdminOrder?.previousPlanStatus === "COMPLETED"
            ? "REPORT_REVIEW"
            : parentAdminOrder?.previousPlanStatus;
        if (
          action !== "REWORK" &&
          parentAdminOrder?.kind === "REWORK" &&
          mappedRestoreStatus &&
          ["QC_REVIEW", "QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW"].includes(
            mappedRestoreStatus,
          )
        ) {
          const restoreReason = `ตรวจซ้ำ Rework ตามคำสั่ง Admin เครื่อง ${parent.serial_pump} เสร็จสิ้น (${result}) — คืนสถานะแผนสู่ ${mappedRestoreStatus}`.slice(
            0,
            400,
          );
          await new sql.Request(transaction)
            .input("planId", sql.BigInt, parent.plan_id)
            .input("restoreStatus", sql.VarChar(16), mappedRestoreStatus)
            .input("inspectorId", sql.BigInt, Number(inspectorId))
            .input("reason", sql.NVarChar(400), restoreReason)
            .query(`
              IF NOT EXISTS (
                SELECT 1 FROM dbo.unit_inspections ui
                 WHERE ui.plan_id = @planId
                   AND (
                     (ui.status = 'COMPLETED' AND ui.result = 'NOT_PASSED' AND ui.action = 'REWORK'
                       AND NOT EXISTS (
                         SELECT 1 FROM dbo.unit_inspections c
                          WHERE c.parent_inspection_id = ui.id AND c.status IN ('COMPLETED', 'IN_PROGRESS')
                       ))
                     OR (ui.status = 'IN_PROGRESS' AND ui.flags LIKE N'%"returnedForCorrection"%')
                   )
              )
              BEGIN
                DECLARE @cur VARCHAR(16);
                SELECT @cur = status FROM dbo.plans WHERE id = @planId;
                IF @cur = 'QC_IN_PROGRESS' AND @cur <> @restoreStatus
                BEGIN
                  UPDATE dbo.plans
                     SET status = @restoreStatus,
                         updated_at = SYSUTCDATETIME(),
                         updated_by = @inspectorId
                   WHERE id = @planId;

                  INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
                  VALUES (@planId, @cur, @restoreStatus, @inspectorId, @reason);
                END
              END
            `);
        }

        await transaction.commit();

        return {
          kind: "saved",
          inspection: {
            id: String(childId),
            planId: Number(parent.plan_id),
            workOrderId: parent.work_order_id,
            role: parent.role,
            cycleNo: parent.cycle_no,
            roundNo: nextRoundNo,
            inspectionNo: parent.inspection_no,
            serialPump: parent.serial_pump,
            serialMotor: parent.serial_motor,
            serialSupplier: parent.serial_supplier,
            serialEntryMode: parent.serial_entry_mode,
            entryMode: parent.entry_mode,
            inspectorId,
            startedAt: new Date(),
            submittedAt: new Date(),
            result,
            action,
            suggestedAction: action,
            parentInspectionId: parent.id,
            status: "COMPLETED",
          },
          qtyDone: 1,
          qtyNeed: 10,
        };
      } catch (err) {
        await transaction.rollback();
        throw err;
      }
    },

    async getPlanInspectionSummary(planId: number): Promise<PlanInspectionSummary> {
      const pool = await getPool();
      const res = await pool
        .request()
        .input("planId", sql.BigInt, planId)
        .query<{
          pass_count: number;
          rework_count: number;
          reject_count: number;
          in_progress_count: number;
          admin_rework_count: number;
        }>(`
          SELECT
            COUNT(CASE WHEN ui.result = 'PASS' THEN 1 END) AS pass_count,
            COUNT(CASE WHEN ui.result = 'NOT_PASSED' AND ui.action = 'REWORK' AND child.parent_inspection_id IS NULL THEN 1 END) AS rework_count,
            COUNT(CASE WHEN ui.result = 'NOT_PASSED' AND ui.action = 'REJECT' THEN 1 END) AS reject_count,
            COUNT(CASE WHEN ui.status = 'IN_PROGRESS' THEN 1 END) AS in_progress_count,
            COUNT(CASE WHEN ui.result = 'NOT_PASSED' AND ui.action = 'REWORK' AND child.parent_inspection_id IS NULL AND ui.flags LIKE N'%"adminOrder"%' THEN 1 END) AS admin_rework_count
          FROM dbo.unit_inspections ui
          LEFT JOIN (
            SELECT DISTINCT parent_inspection_id
            FROM dbo.unit_inspections
            WHERE parent_inspection_id IS NOT NULL AND status <> 'CANCELLED'
          ) child ON child.parent_inspection_id = ui.id
          WHERE ui.plan_id = @planId AND ui.status <> 'CANCELLED'
        `);

      const flagsRes = await pool
        .request()
        .input("planId", sql.BigInt, planId)
        .query<{ flags: string | null }>(`
          SELECT flags FROM dbo.unit_inspections
           WHERE plan_id = @planId AND status = 'COMPLETED' AND flags LIKE N'%"adminEditing"%'
        `);
      const now = new Date();
      const adminEditingCount = flagsRes.recordset.filter((r) =>
        Boolean(parseAdminEditingFlag(r.flags, now)),
      ).length;

      const row = res.recordset[0] ?? {
        pass_count: 0,
        rework_count: 0,
        reject_count: 0,
        in_progress_count: 0,
        admin_rework_count: 0,
      };
      return {
        passCount: Number(row.pass_count ?? 0),
        reworkCount: Number(row.rework_count ?? 0),
        rejectCount: Number(row.reject_count ?? 0),
        inProgressCount: Number(row.in_progress_count ?? 0),
        adminEditingCount,
        adminReworkCount: Number(row.admin_rework_count ?? 0),
      };
    },

    async getPlanInspections(planId: number): Promise<PlanUnitInspectionItem[]> {
      const pool = await getPool();
      const res = await pool
        .request()
        .input("planId", sql.BigInt, planId)
        .query(`
          SELECT
            CAST(ui.id AS VARCHAR(36)) AS id,
            CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
            COALESCE(w.wo_no, '') AS wo_no,
            ui.role,
            ui.cycle_no,
            ui.round_no,
            ui.inspection_no,
            ui.serial_pump,
            ui.serial_motor,
            ui.serial_supplier,
            ui.result,
            ui.action AS failure_decision,
            CAST(ui.inspector_id AS VARCHAR(36)) AS inspector_id,
            COALESCE(u.full_name, u.employee_code, 'ผู้ตรวจ') AS inspector_name,
            CONVERT(VARCHAR(33), ui.started_at, 126) AS started_at,
            CONVERT(VARCHAR(33), ui.submitted_at, 126) AS submitted_at,
            ui.status,
            ui.flags,
            CAST(CASE WHEN EXISTS (
              SELECT 1 FROM dbo.unit_inspections child
               WHERE child.parent_inspection_id = ui.id
                 AND child.status IN ('COMPLETED', 'IN_PROGRESS')
            ) THEN 1 ELSE 0 END AS BIT) AS has_child,
            (
              SELECT COUNT(DISTINCT ir.item_id)
                FROM dbo.item_results ir
               WHERE ir.unit_inspection_id = ui.id AND ir.status = 'FAIL'
            ) AS failed_count,
            (
              SELECT STRING_AGG(d.name_th, N', ')
                FROM dbo.item_results ir
                JOIN dbo.item_defect_results idr ON idr.item_result_id = ir.id
                JOIN dbo.defects d ON d.id = idr.defect_id
               WHERE ir.unit_inspection_id = ui.id AND ir.status = 'FAIL'
            ) AS defect_names
          FROM dbo.unit_inspections ui
          LEFT JOIN dbo.work_orders w ON w.id = ui.work_order_id
          LEFT JOIN dbo.users u ON u.id = ui.inspector_id
          WHERE ui.plan_id = @planId AND ui.status <> 'CANCELLED'
          ORDER BY ui.round_no DESC, ui.inspection_no ASC, ui.started_at DESC
        `);

      return res.recordset.map((row) => ({
        id: String(row.id),
        workOrderId: String(row.work_order_id),
        woNo: String(row.wo_no ?? ""),
        role: row.role as InspectionRole,
        cycleNo: Number(row.cycle_no ?? 1),
        roundNo: Number(row.round_no ?? 1),
        inspectionNo: Number(row.inspection_no ?? 1),
        serialPump: row.serial_pump ? String(row.serial_pump) : null,
        serialMotor: row.serial_motor ? String(row.serial_motor) : null,
        serialSupplier: row.serial_supplier ? String(row.serial_supplier) : null,
        result: row.result ? (row.result as "PASS" | "NOT_PASSED") : null,
        failureDecision: row.failure_decision ? (row.failure_decision as "REWORK" | "REJECT" | "CHOOSE") : null,
        inspectorId: String(row.inspector_id),
        inspectorName: String(row.inspector_name),
        startedAt: String(row.started_at),
        submittedAt: row.submitted_at ? String(row.submitted_at) : null,
        status: row.status as "IN_PROGRESS" | "COMPLETED" | "CANCELLED",
        hasChildInspection: Boolean(row.has_child),
        failedItemCount: Number(row.failed_count ?? 0),
        defectNames: row.defect_names ? String(row.defect_names) : null,
        adminStatus: resolveUnitAdminStatus(row.flags ? String(row.flags) : null, {
          hasChildInspection: Boolean(row.has_child),
          action: row.failure_decision ? String(row.failure_decision) : null,
        }),
      }));
    },

    async getInspectorDoneCounts(workOrderIds: string[]): Promise<Map<string, number>> {
      const validIds = workOrderIds.filter((id) => GUID.test(id));
      if (validIds.length === 0) return new Map();
      const pool = await getPool();
      const request = pool.request();
      validIds.forEach((id, index) => request.input(`wo${index}`, sql.UniqueIdentifier, id));
      const inClause = validIds.map((_, index) => `@wo${index}`).join(", ");
      const res = await request.query<{ work_order_id: string; inspector_id: string; done_qty: number }>(`
        SELECT CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
               CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
               COUNT(*) AS done_qty
          FROM dbo.unit_inspections ui
         WHERE ui.work_order_id IN (${inClause})
           AND ui.status = 'COMPLETED' AND ui.parent_inspection_id IS NULL
         GROUP BY ui.work_order_id, ui.inspector_id
      `);
      const counts = new Map<string, number>();
      for (const row of res.recordset) {
        counts.set(`${row.work_order_id}:${row.inspector_id}`, Number(row.done_qty));
      }
      return counts;
    },

    async getInspectorProgress(workOrderIds: string[]): Promise<Map<string, InspectorProgress>> {
      const validIds = workOrderIds.filter((id) => GUID.test(id));
      if (validIds.length === 0) return new Map();
      const pool = await getPool();
      const request = pool.request();
      validIds.forEach((id, index) => request.input(`wo${index}`, sql.UniqueIdentifier, id));
      const inClause = validIds.map((_, index) => `@wo${index}`).join(", ");
      const res = await request.query<{
        work_order_id: string;
        inspector_id: string;
        done_qty: number;
        passed_qty: number;
        rework_pending: number;
        rejected_qty: number;
      }>(`
        SELECT CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
               CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
               SUM(CASE WHEN ui.parent_inspection_id IS NULL THEN 1 ELSE 0 END) AS done_qty,
               SUM(CASE WHEN lf.is_leaf = 1 AND ui.result = 'PASS' THEN 1 ELSE 0 END) AS passed_qty,
               SUM(CASE WHEN lf.is_leaf = 1 AND ui.result = 'NOT_PASSED' AND ui.action = 'REWORK' THEN 1 ELSE 0 END) AS rework_pending,
               SUM(CASE WHEN lf.is_leaf = 1 AND ui.result = 'NOT_PASSED' AND (ui.action IS NULL OR ui.action <> 'REWORK') THEN 1 ELSE 0 END) AS rejected_qty
          FROM dbo.unit_inspections ui
          CROSS APPLY (
            SELECT CASE WHEN EXISTS (
              SELECT 1 FROM dbo.unit_inspections child
               WHERE child.parent_inspection_id = ui.id AND child.status IN ('COMPLETED', 'IN_PROGRESS')
            ) THEN 0 ELSE 1 END AS is_leaf
          ) lf
         WHERE ui.work_order_id IN (${inClause})
           AND ui.status = 'COMPLETED'
         GROUP BY ui.work_order_id, ui.inspector_id
      `);
      const progress = new Map<string, InspectorProgress>();
      for (const row of res.recordset) {
        progress.set(`${row.work_order_id}:${row.inspector_id}`, {
          done: Number(row.done_qty),
          passed: Number(row.passed_qty),
          reworkPending: Number(row.rework_pending),
          rejected: Number(row.rejected_qty),
        });
      }

      // เครื่องที่เปิดตรวจไว้แต่ยังไม่ส่งผล (รอบแรก) — ให้หน้า Jobs พากลับไปตรวจต่อได้แม้จะครบยอดแล้ว
      const draftRequest = pool.request();
      validIds.forEach((id, index) => draftRequest.input(`wo${index}`, sql.UniqueIdentifier, id));
      const drafts = await draftRequest.query<{ id: string; work_order_id: string; inspector_id: string; serial_pump: string }>(`
        SELECT CAST(ui.id AS VARCHAR(36)) AS id,
               CAST(ui.work_order_id AS VARCHAR(36)) AS work_order_id,
               CAST(ui.inspector_id AS VARCHAR(20)) AS inspector_id,
               ui.serial_pump
          FROM dbo.unit_inspections ui
         WHERE ui.work_order_id IN (${inClause})
           AND ui.status = 'IN_PROGRESS'
           AND ui.parent_inspection_id IS NULL
         ORDER BY ui.started_at ASC
      `);
      for (const row of drafts.recordset) {
        const key = `${row.work_order_id}:${row.inspector_id}`;
        const entry = progress.get(key) ?? { done: 0, passed: 0, reworkPending: 0, rejected: 0 };
        entry.drafts = [...(entry.drafts ?? []), { inspectionId: row.id, serialPump: row.serial_pump }];
        progress.set(key, entry);
      }
      return progress;
    },

    async getInspectorMonthlyStats(inspectorId: string, yearMonth: string): Promise<InspectorMonthlyStats> {
      const actorIdNum = Number(inspectorId);
      if (!Number.isFinite(actorIdNum)) {
        return {
          totalInspected: 0,
          passedCount: 0,
          failedCount: 0,
          reworkResolvedCount: 0,
          firstTimePassRate: 100,
          topDefectName: null,
        };
      }

      const pool = await getPool();
      const [yearStr, monthStr] = yearMonth.split("-");
      const year = Number(yearStr);
      const month = Number(monthStr);
      if (!year || !month) {
        return {
          totalInspected: 0,
          passedCount: 0,
          failedCount: 0,
          reworkResolvedCount: 0,
          firstTimePassRate: 100,
          topDefectName: null,
        };
      }

      const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
      const endDate = new Date(Date.UTC(year, month, 1, 0, 0, 0));

      const statsRes = await pool
        .request()
        .input("inspectorId", sql.BigInt, actorIdNum)
        .input("startDate", sql.DateTime2, startDate)
        .input("endDate", sql.DateTime2, endDate)
        .query<{
          total_inspected: number;
          passed_count: number;
          failed_count: number;
          rework_resolved_count: number;
          round1_total: number;
          round1_passed: number;
        }>(`
          SELECT 
            COUNT(*) AS total_inspected,
            SUM(CASE WHEN ui.result IN ('PASS', 'CONCESSION') THEN 1 ELSE 0 END) AS passed_count,
            SUM(CASE WHEN ui.result = 'NOT_PASSED' THEN 1 ELSE 0 END) AS failed_count,
            SUM(CASE WHEN ui.parent_inspection_id IS NOT NULL AND ui.result IN ('PASS', 'CONCESSION') THEN 1 ELSE 0 END) AS rework_resolved_count,
            SUM(CASE WHEN ui.parent_inspection_id IS NULL THEN 1 ELSE 0 END) AS round1_total,
            SUM(CASE WHEN ui.parent_inspection_id IS NULL AND ui.result IN ('PASS', 'CONCESSION') THEN 1 ELSE 0 END) AS round1_passed
          FROM dbo.unit_inspections ui
          WHERE ui.inspector_id = @inspectorId
            AND ui.status = 'COMPLETED'
            AND COALESCE(ui.submitted_at, ui.created_at) >= @startDate
            AND COALESCE(ui.submitted_at, ui.created_at) < @endDate
        `);

      const row = statsRes.recordset[0] ?? {
        total_inspected: 0,
        passed_count: 0,
        failed_count: 0,
        rework_resolved_count: 0,
        round1_total: 0,
        round1_passed: 0,
      };

      const defectRes = await pool
        .request()
        .input("inspectorId", sql.BigInt, actorIdNum)
        .input("startDate", sql.DateTime2, startDate)
        .input("endDate", sql.DateTime2, endDate)
        .query<{ name_th: string }>(`
          SELECT TOP 1 md.name_th, COUNT(*) AS defect_count
          FROM dbo.unit_inspection_defects uid
          JOIN dbo.unit_inspections ui ON ui.id = uid.inspection_id
          JOIN dbo.master_defects md ON md.id = uid.defect_id
          WHERE ui.inspector_id = @inspectorId
            AND ui.status = 'COMPLETED'
            AND COALESCE(ui.submitted_at, ui.created_at) >= @startDate
            AND COALESCE(ui.submitted_at, ui.created_at) < @endDate
          GROUP BY md.name_th
          ORDER BY defect_count DESC
        `);

      const topDefectName = defectRes.recordset[0]?.name_th ?? null;
      const totalInspected = Number(row.total_inspected) || 0;
      const passedCount = Number(row.passed_count) || 0;
      const failedCount = Number(row.failed_count) || 0;
      const reworkResolvedCount = Number(row.rework_resolved_count) || 0;
      const round1Total = Number(row.round1_total) || 0;
      const round1Passed = Number(row.round1_passed) || 0;

      const firstTimePassRate = round1Total > 0
        ? Math.round((round1Passed / round1Total) * 1000) / 10
        : totalInspected > 0
          ? Math.round((passedCount / totalInspected) * 1000) / 10
          : 100;

      return {
        totalInspected,
        passedCount,
        failedCount,
        reworkResolvedCount,
        firstTimePassRate,
        topDefectName,
      };
    },
  };
}
