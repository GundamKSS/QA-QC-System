import { isDemoMode } from "@/lib/db/config";
import "server-only";
import { getPool, sql } from "@/lib/db/pool";
import { parseAdminEditingFlag } from "@/lib/inspections/correction";
import type { DraftCheckChoice, InspectionDraft, StoredInspectionDraft } from "@/lib/inspections/draft";
import type { ItemAnswer, SelectedDefect } from "@/lib/inspections/types";
import { pendingReworkCountSql } from "@/lib/reports/pending-rework";
import {
  addBusinessDays,
  isPlanStatusAllowedForAction,
  matchHydratedPhotoToDefect,
  parseCorrectionHistory,
  parseReturnedForCorrection,
  parseUnitFlags,
  type HydratedDefectRef,
  type ReportWorkflowAction,
  type ReportWorkflowPayload,
  type ReturnedCorrectionFlag,
} from "@/lib/reports/workflow-rules";

export type ReportWorkflowOutcome =
  | {
      kind: "done";
      action: ReportWorkflowAction;
      planId: number;
      planNo: string;
      fromStatus: string;
      toStatus: string;
      serialPump?: string;
      dueAt?: string;
    }
  | { kind: "not_found" }
  | { kind: "unit_not_found" }
  | { kind: "invalid_status"; status: string; message: string }
  | { kind: "quota_not_met"; done: number; required: number; side: "QC" | "QA" }
  | { kind: "rework_pending"; count: number }
  | { kind: "returns_pending"; count: number }
  | { kind: "admin_editing_pending"; count: number }
  | { kind: "unit_not_completed"; status: string };

const PENDING_REWORK_SQL = pendingReworkCountSql("p.id");

const PENDING_RETURNS_SQL = `
  SELECT COUNT(*)
    FROM dbo.unit_inspections ui
   WHERE ui.plan_id = p.id
     AND ui.status = 'IN_PROGRESS'
     AND ui.flags LIKE N'%"returnedForCorrection"%'
`;

/** Builds a v2 StoredInspectionDraft from an existing COMPLETED unit's saved answers, defects, and photos. */
async function buildHydratedDraftForUnit(
  tx: sql.Transaction,
  unitInspectionId: string,
  nowIso: string,
): Promise<StoredInspectionDraft> {
  const [itemsRes, defectsRes, mediaRes, unitPhotosRes] = await Promise.all([
    new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, unitInspectionId)
      .query<{
        id: string;
        item_id: number;
        status: string;
        value: string | null;
        remark: string | null;
      }>(`
        SELECT CAST(id AS VARCHAR(36)) AS id, item_id, status, value, remark
          FROM dbo.item_results
         WHERE unit_inspection_id = @unitId
      `),
    new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, unitInspectionId)
      .query<{
        item_defect_result_id: string;
        item_result_id: string;
        item_id: number;
        item_defect_id: number | null;
        defect_id: number;
        code: string;
        name_th: string;
        severity: string;
        disposition_applied: string;
        cause_tag: string | null;
        location_note: string | null;
        part: string | null;
      }>(`
        SELECT
          CAST(idr.id AS VARCHAR(36)) AS item_defect_result_id,
          CAST(ir.id AS VARCHAR(36)) AS item_result_id,
          ir.item_id,
          idr.item_defect_id,
          idr.defect_id,
          d.code,
          d.name_th,
          idr.severity,
          idr.disposition_applied,
          idr.cause_tag,
          idr.location_note,
          idf.part
        FROM dbo.item_defect_results idr
        JOIN dbo.item_results ir ON ir.id = idr.item_result_id
        JOIN dbo.defects d ON d.id = idr.defect_id
        LEFT JOIN dbo.item_defects idf ON idf.id = idr.item_defect_id
        WHERE ir.unit_inspection_id = @unitId
      `),
    new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, unitInspectionId)
      .query<{
        id: string;
        item_id: number;
        kind: string;
        storage_key: string;
        phash: string | null;
        binding_id: number | null;
        defect_id: number | null;
        part: string | null;
        item_defect_result_id: string | null;
      }>(`
        SELECT
          CAST(m.id AS VARCHAR(36)) AS id,
          ir.item_id,
          m.kind,
          m.storage_key,
          m.phash,
          b.id AS binding_id,
          m.defect_id,
          m.part,
          CAST(m.item_defect_result_id AS VARCHAR(36)) AS item_defect_result_id
        FROM dbo.media m
        JOIN dbo.item_results ir ON ir.id = m.owner_id
        LEFT JOIN dbo.item_defects b ON m.kind = 'VIDEO' AND b.item_id = ir.item_id
          AND b.defect_id = m.defect_id AND ISNULL(b.part, '') = ISNULL(m.part, '')
        WHERE ir.unit_inspection_id = @unitId
          AND m.owner_type = 'INSPECTION_ITEM'
          AND m.status = 'ACTIVE'
      `),
    new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, unitInspectionId)
      .query<{
        id: string;
        storage_key: string;
        kind: "PHOTO" | "VIDEO";
        photo_slot: string | null;
        caption: string | null;
        captured_at: Date;
      }>(`
        SELECT
          CAST(m.id AS VARCHAR(36)) AS id,
          m.storage_key,
          m.kind,
          CASE WHEN COL_LENGTH(N'dbo.media', N'photo_slot') IS NOT NULL THEN m.photo_slot ELSE NULL END AS photo_slot,
          CASE WHEN COL_LENGTH(N'dbo.media', N'caption') IS NOT NULL THEN m.caption ELSE NULL END AS caption,
          m.captured_at
        FROM dbo.media m
        WHERE m.owner_type = 'UNIT_INSPECTION'
          AND m.owner_id = @unitId
          AND m.kind IN ('PHOTO', 'VIDEO')
          AND m.status = 'ACTIVE'
        ORDER BY m.captured_at DESC, m.id DESC
      `),
  ]);

  const answers: Record<number, ItemAnswer> = {};
  const checksByItem: Record<number, Record<string, DraftCheckChoice>> = {};
  const confirmedItemIds: number[] = [];

  for (const row of itemsRes.recordset) {
    const itemId = Number(row.item_id);
    const status: ItemAnswer["status"] =
      row.status === "FAIL" ? "FAIL" : row.status === "NA" ? "NA" : "NORMAL";
    answers[itemId] = {
      status,
      value: row.value ?? undefined,
      remark: row.remark ?? undefined,
      defects: [],
      photos: [],
    };
    confirmedItemIds.push(itemId);
  }

  const defectRefsByItem = new Map<number, HydratedDefectRef<SelectedDefect>[]>();

  for (const d of defectsRes.recordset) {
    const itemId = Number(d.item_id);
    const ans = answers[itemId];
    if (!ans) continue;
    const severity = (["CRITICAL", "MAJOR", "MINOR"].includes(d.severity) ? d.severity : "MAJOR") as SelectedDefect["severity"];
    const disposition = (
      ["CONCESSION", "REWORK", "REJECT", "CHOOSE"].includes(d.disposition_applied)
        ? d.disposition_applied
        : "REWORK"
    ) as SelectedDefect["disposition"];
    const causeTag =
      d.cause_tag && ["SUPPLIER", "TRANSPORT", "INTERNAL", "UNKNOWN"].includes(d.cause_tag)
        ? (d.cause_tag as SelectedDefect["causeTag"])
        : undefined;

    const defect: SelectedDefect = {
      itemDefectId: d.item_defect_id ?? undefined,
      defectId: Number(d.defect_id),
      code: String(d.code),
      nameTh: String(d.name_th),
      severity,
      disposition,
      part: d.part ?? undefined,
      causeTag,
      locationNote: d.location_note ?? undefined,
      photos: [],
    };
    ans.defects ??= [];
    ans.defects.push(defect);
    const refs = defectRefsByItem.get(itemId) ?? [];
    refs.push({ itemDefectResultId: d.item_defect_result_id, defect });
    defectRefsByItem.set(itemId, refs);

    const rowKey = d.item_defect_id ? `id:${d.item_defect_id}` : `def:${d.defect_id}`;
    checksByItem[itemId] ??= {};
    checksByItem[itemId][rowKey] = "NG";
  }

  for (const m of mediaRes.recordset) {
    const itemId = Number(m.item_id);
    const ans = answers[itemId];
    if (!ans) continue;
    if (m.kind === "VIDEO") {
      const video = {
        id: String(m.id),
        uri: String(m.storage_key),
        durationSeconds: 0,
      };
      if (m.defect_id == null) {
        ans.video = video;
      } else {
        ans.defectVideos ??= [];
        ans.defectVideos.push({ ...video, defectId: Number(m.defect_id), itemDefectId: m.binding_id, part: m.part });
        if (m.binding_id != null && checksByItem[itemId]) {
          const key = `id:${m.binding_id}`;
          checksByItem[itemId][key] ??= "PASS";
        }
      }
    } else {
      const photo = {
        id: String(m.id),
        uri: String(m.storage_key),
        timestamp: nowIso,
        pHash: m.phash ?? undefined,
        defectId: m.defect_id ?? undefined,
        part: m.part ?? undefined,
      };
      ans.photos ??= [];
      ans.photos.push(photo);
      const matchedDefect = matchHydratedPhotoToDefect(defectRefsByItem.get(itemId) ?? [], {
        itemDefectResultId: m.item_defect_result_id,
        defectId: m.defect_id,
        part: m.part,
      });
      if (matchedDefect) {
        matchedDefect.photos ??= [];
        matchedDefect.photos.push(photo);
      }
    }
  }

  const overviewVideo = unitPhotosRes.recordset.find((media) => media.kind === "VIDEO" && media.storage_key);
  const draft: InspectionDraft = {
    version: 2,
    overviewVideo: overviewVideo && { uri: overviewVideo.storage_key, durationSeconds: 0 },
    answers,
    checksByItem,
    currentItemId: confirmedItemIds[0] ?? null,
    confirmedItemIds,
    updatedAt: nowIso,
  };

  const unitPhotos = unitPhotosRes.recordset
    .filter((u) => u.kind !== "VIDEO" && Boolean(u.storage_key))
    .map((u) => {
      const slot = (u.photo_slot ?? "EXTRA_1") as "FRONT" | "BACK" | "LEFT" | "RIGHT" | "EXTRA_1" | "EXTRA_2" | "EXTRA_3";
      return {
        id: String(u.id),
        slot,
        label: u.caption ? String(u.caption) : slot,
        uri: String(u.storage_key),
        timestamp: u.captured_at instanceof Date ? u.captured_at.toISOString() : nowIso,
      };
    });

  return {
    draft,
    ...(unitPhotos.length > 0 ? { unitPhotos } : {}),
    updatedAt: nowIso,
  };
}

/**
 * Transactional engine for Report Review / Approval / Lock / Reopen / Unit Return (FR-RPT-05, FR-RPT-06, BR-13).
 * Acquires UPDLOCK+HOLDLOCK on `dbo.plans` so concurrent clicks never race or corrupt state.
 */
export async function executeReportWorkflow(input: {
  planId: number;
  payload: ReportWorkflowPayload;
  actorId: string;
  actorName: string;
}): Promise<ReportWorkflowOutcome> {
  if (isDemoMode()) return (await import("./memory")).workflow(input);
  const pool = await getPool();
  const actorNum = Number(input.actorId);
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

  try {
    const planRes = await new sql.Request(tx)
      .input("planId", sql.BigInt, input.planId)
      .query<{
        id: number;
        plan_no: string;
        status: string;
        qc_done_total: number;
        qc_required: number;
        qa_required: number;
        qa_done: number;
        rework_count: number;
        returns_count: number;
      }>(`
        SELECT
          p.id,
          p.plan_no,
          p.status,
          COALESCE(p.qc_done_total, 0) AS qc_done_total,
          COALESCE(p.qc_required, 0) AS qc_required,
          COALESCE(
            p.qa_required,
            (SELECT TOP (1) w.qty_need FROM dbo.work_orders w WHERE w.plan_id = p.id AND w.type = 'QA' AND w.status <> 'CANCELLED'),
            0
          ) AS qa_required,
          (
            SELECT COUNT(*)
              FROM dbo.unit_inspections ui
             WHERE ui.plan_id = p.id AND ui.role = 'QA' AND ui.status = 'COMPLETED' AND ui.parent_inspection_id IS NULL
          ) AS qa_done,
          (${PENDING_REWORK_SQL}) AS rework_count,
          (${PENDING_RETURNS_SQL}) AS returns_count
        FROM dbo.plans p WITH (UPDLOCK, HOLDLOCK)
        WHERE p.id = @planId
      `);

    const plan = planRes.recordset[0];
    if (!plan) {
      await tx.rollback();
      return { kind: "not_found" };
    }

    const { payload } = input;
    const planNo = String(plan.plan_no);
    const fromStatus = String(plan.status);

    if (!isPlanStatusAllowedForAction(fromStatus, payload.action)) {
      await tx.rollback();
      const msg =
        fromStatus === "COMPLETED"
          ? "รายงานนี้อนุมัติและล็อกแล้ว — ต้องให้ QA Head กดเปิดรายงานใหม่ก่อน"
          : fromStatus === "CANCELLED"
            ? "แผนนี้ถูกยกเลิกแล้ว ไม่สามารถเปลี่ยนสถานะรายงานได้"
            : `ไม่สามารถดำเนินการนี้ในสถานะแผนปัจจุบัน (${fromStatus})`;
      return { kind: "invalid_status", status: fromStatus, message: msg };
    }

    if (
      payload.action === "qc_review" ||
      payload.action === "submit_report_review" ||
      payload.action === "approve"
    ) {
      const adminEditRes = await new sql.Request(tx)
        .input("planId", sql.BigInt, input.planId)
        .query<{ flags: string | null }>(`
          SELECT flags FROM dbo.unit_inspections
           WHERE plan_id = @planId AND status = 'COMPLETED' AND flags LIKE N'%"adminEditing"%'
        `);
      const nowCheck = new Date();
      const activeEdits = adminEditRes.recordset.filter((r) =>
        Boolean(parseAdminEditingFlag(r.flags, nowCheck)),
      ).length;
      if (activeEdits > 0) {
        await tx.rollback();
        return { kind: "admin_editing_pending", count: activeEdits };
      }
    }

    // ── 1. QC Head Review (QC_REVIEW / QC_IN_PROGRESS -> QA_PENDING) ────────
    if (payload.action === "qc_review") {
      const qcDone = Number(plan.qc_done_total ?? 0);
      const qcRequired = Number(plan.qc_required ?? 0);
      if (qcDone < qcRequired) {
        await tx.rollback();
        return { kind: "quota_not_met", done: qcDone, required: qcRequired, side: "QC" };
      }
      if (Number(plan.rework_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "rework_pending", count: Number(plan.rework_count) };
      }
      if (Number(plan.returns_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "returns_pending", count: Number(plan.returns_count) };
      }

      const reason = payload.remarks
        ? `QC Head ตรวจทานรายงานและส่งต่อ QA: ${payload.remarks}`
        : "QC Head ตรวจทานรายงาน QC เรียบร้อย — ส่งต่อฝ่าย QA";

      await new sql.Request(tx)
        .input("planId", sql.BigInt, input.planId)
        .input("fromStatus", sql.VarChar(16), fromStatus)
        .input("by", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), reason)
        .query(`
          UPDATE dbo.plans
             SET status = 'QA_PENDING',
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE id = @planId;

          UPDATE dbo.work_orders
             SET status = 'CLOSED',
                 submitted_at = COALESCE(submitted_at, SYSUTCDATETIME()),
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE plan_id = @planId AND type = 'QC' AND status IN ('IN_PROGRESS', 'SUBMITTED', 'RETURNED');

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, @fromStatus, 'QA_PENDING', @by, @reason);
        `);

      await tx.commit();
      return { kind: "done", action: "qc_review", planId: input.planId, planNo, fromStatus, toStatus: "QA_PENDING" };
    }

    // ── 2. Submit Report for QA Head Approval (QA_* -> REPORT_REVIEW) ───────
    if (payload.action === "submit_report_review") {
      const qaDone = Number(plan.qa_done ?? 0);
      const qaRequired = Number(plan.qa_required ?? 0);
      if (qaRequired > 0 && qaDone < qaRequired) {
        await tx.rollback();
        return { kind: "quota_not_met", done: qaDone, required: qaRequired, side: "QA" };
      }
      if (Number(plan.rework_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "rework_pending", count: Number(plan.rework_count) };
      }
      if (Number(plan.returns_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "returns_pending", count: Number(plan.returns_count) };
      }

      const reason = payload.remarks
        ? `ส่งรายงานเข้าขั้นตอนรออนุมัติ: ${payload.remarks}`
        : `ส่งรายงานเข้าขั้นตอนรออนุมัติ (QA สุ่มตรวจครบ ${qaDone}/${qaRequired} เครื่อง)`;

      await new sql.Request(tx)
        .input("planId", sql.BigInt, input.planId)
        .input("fromStatus", sql.VarChar(16), fromStatus)
        .input("by", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), reason)
        .query(`
          UPDATE dbo.plans
             SET status = 'REPORT_REVIEW',
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE id = @planId;

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, @fromStatus, 'REPORT_REVIEW', @by, @reason);
        `);

      await tx.commit();
      return {
        kind: "done",
        action: "submit_report_review",
        planId: input.planId,
        planNo,
        fromStatus,
        toStatus: "REPORT_REVIEW",
      };
    }

    // ── 3. Approve & Lock Report (REPORT_REVIEW / QA_* -> COMPLETED) ────────
    if (payload.action === "approve") {
      const qaDone = Number(plan.qa_done ?? 0);
      const qaRequired = Number(plan.qa_required ?? 0);
      if (qaRequired > 0 && qaDone < qaRequired) {
        await tx.rollback();
        return { kind: "quota_not_met", done: qaDone, required: qaRequired, side: "QA" };
      }
      if (Number(plan.rework_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "rework_pending", count: Number(plan.rework_count) };
      }
      if (Number(plan.returns_count ?? 0) > 0) {
        await tx.rollback();
        return { kind: "returns_pending", count: Number(plan.returns_count) };
      }

      const reason = payload.remarks
        ? `อนุมัติและล็อกรายงาน: ${payload.remarks}`
        : `QA Head อนุมัติและล็อกรายงานเรียบร้อย (${qaDone}/${qaRequired} เครื่อง)`;

      await new sql.Request(tx)
        .input("planId", sql.BigInt, input.planId)
        .input("fromStatus", sql.VarChar(16), fromStatus)
        .input("by", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), reason)
        .query(`
          UPDATE dbo.plans
             SET status = 'COMPLETED',
                 qa_confirmed_by = @by,
                 qa_confirmed_at = SYSUTCDATETIME(),
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE id = @planId;

          UPDATE dbo.work_orders
             SET status = 'CLOSED',
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE plan_id = @planId AND status IN ('IN_PROGRESS', 'SUBMITTED', 'RETURNED');

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, @fromStatus, 'COMPLETED', @by, @reason);
        `);

      await tx.commit();
      return { kind: "done", action: "approve", planId: input.planId, planNo, fromStatus, toStatus: "COMPLETED" };
    }

    // ── 4. Reopen Locked Report (COMPLETED -> REPORT_REVIEW with reason) ────
    if (payload.action === "reopen") {
      const reason = `เปิดรายงานใหม่: ${payload.reason}`;
      await new sql.Request(tx)
        .input("planId", sql.BigInt, input.planId)
        .input("by", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), reason.slice(0, 400))
        .query(`
          UPDATE dbo.plans
             SET status = 'REPORT_REVIEW',
                 qa_confirmed_by = NULL,
                 qa_confirmed_at = NULL,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE id = @planId AND status = 'COMPLETED';

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, 'COMPLETED', 'REPORT_REVIEW', @by, @reason);
        `);

      await tx.commit();
      return { kind: "done", action: "reopen", planId: input.planId, planNo, fromStatus, toStatus: "REPORT_REVIEW" };
    }

    // ── 5. Return Specific Unit for Correction (Mode ข — FR-RPT-05) ─────────
    const unitRes = await new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, payload.unitInspectionId)
      .input("planId", sql.BigInt, input.planId)
      .query<{
        id: string;
        work_order_id: string | null;
        role: string;
        serial_pump: string;
        status: string;
        flags: string | null;
      }>(`
        SELECT
          CAST(id AS VARCHAR(36)) AS id,
          CAST(work_order_id AS VARCHAR(36)) AS work_order_id,
          role,
          serial_pump,
          status,
          flags
        FROM dbo.unit_inspections WITH (UPDLOCK, ROWLOCK)
        WHERE id = @unitId AND plan_id = @planId
      `);

    const unit = unitRes.recordset[0];
    if (!unit) {
      await tx.rollback();
      return { kind: "unit_not_found" };
    }
    if (unit.status !== "COMPLETED") {
      await tx.rollback();
      return { kind: "unit_not_completed", status: String(unit.status) };
    }
    if (parseAdminEditingFlag(unit.flags)) {
      await tx.rollback();
      return { kind: "admin_editing_pending", count: 1 };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const dueAt = addBusinessDays(now, payload.dueBusinessDays).toISOString();
    const existingFlags = parseUnitFlags(unit.flags);
    const priorHistory = parseCorrectionHistory(unit.flags);
    const priorActive = parseReturnedForCorrection(unit.flags);

    // Hydrate existing saved answers + defects + photos into draft_json so the inspector opens the exact previous checklist
    const hydratedDraft = await buildHydratedDraftForUnit(tx, unit.id, nowIso);

    const draftColCheck = await new sql.Request(tx).query(`
      SELECT COL_LENGTH(N'dbo.unit_inspections', N'draft_json') AS has_draft
    `);
    const hasDraftCol = draftColCheck.recordset[0]?.has_draft != null;

    const correctionFlag: ReturnedCorrectionFlag = {
      reason: payload.reason,
      returnedBy: input.actorName,
      returnedById: input.actorId,
      returnedAt: nowIso,
      dueAt,
      previousPlanStatus: priorActive?.previousPlanStatus ?? fromStatus,
      revisionNo: priorHistory.length + 1,
    };

    const nextFlags: Record<string, unknown> = {
      ...existingFlags,
      returnedForCorrection: correctionFlag,
    };
    if (!hasDraftCol) {
      nextFlags.__draft = hydratedDraft;
      nextFlags.__draftUpdatedAt = nowIso;
    }

    const draftJson = JSON.stringify(hydratedDraft);
    const nextFlagsJson = JSON.stringify(nextFlags);

    await new sql.Request(tx)
      .input("unitId", sql.UniqueIdentifier, unit.id)
      .input("flags", sql.NVarChar(sql.MAX), nextFlagsJson)
      .input("draftJson", sql.NVarChar(sql.MAX), draftJson)
      .input("by", sql.BigInt, actorNum)
      .query(
        hasDraftCol
          ? `
              UPDATE dbo.unit_inspections
                 SET status = 'IN_PROGRESS',
                     draft_json = @draftJson,
                     draft_updated_at = SYSUTCDATETIME(),
                     flags = @flags,
                     updated_at = SYSUTCDATETIME(),
                     updated_by = @by
               WHERE id = @unitId
            `
          : `
              UPDATE dbo.unit_inspections
                 SET status = 'IN_PROGRESS',
                     flags = @flags,
                     updated_at = SYSUTCDATETIME(),
                     updated_by = @by
               WHERE id = @unitId
            `,
      );

    // Re-open the parent work order if it was already SUBMITTED/CLOSED so it surfaces in the inspector's /jobs queue
    if (unit.work_order_id) {
      await new sql.Request(tx)
        .input("woId", sql.UniqueIdentifier, unit.work_order_id)
        .input("by", sql.BigInt, actorNum)
        .query(`
          UPDATE dbo.work_orders
             SET status = 'IN_PROGRESS',
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE id = @woId AND status IN ('SUBMITTED', 'CLOSED', 'RETURNED')
        `);
    }

    const targetPlanStatus =
      unit.role === "QA"
        ? fromStatus === "REPORT_REVIEW" || fromStatus === "QA_PENDING"
          ? "QA_IN_PROGRESS"
          : fromStatus
        : fromStatus === "QC_REVIEW" || fromStatus === "QA_PENDING" || fromStatus === "REPORT_REVIEW"
          ? "QC_IN_PROGRESS"
          : fromStatus;

    const historyReason = `ตีกลับเครื่อง ${unit.serial_pump} (${unit.role}) ให้แก้ไข (กำหนด ${payload.dueBusinessDays} วันทำการ): ${payload.reason}`.slice(
      0,
      400,
    );

    await new sql.Request(tx)
      .input("planId", sql.BigInt, input.planId)
      .input("fromStatus", sql.VarChar(16), fromStatus)
      .input("toStatus", sql.VarChar(16), targetPlanStatus)
      .input("by", sql.BigInt, actorNum)
      .input("reason", sql.NVarChar(400), historyReason)
      .query(`
        UPDATE dbo.plans
           SET status = @toStatus,
               updated_at = SYSUTCDATETIME(),
               updated_by = @by
         WHERE id = @planId;

        INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
        VALUES (@planId, @fromStatus, @toStatus, @by, @reason);
      `);

    await tx.commit();
    return {
      kind: "done",
      action: "return_unit",
      planId: input.planId,
      planNo,
      fromStatus,
      toStatus: targetPlanStatus,
      serialPump: String(unit.serial_pump),
      dueAt,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}
