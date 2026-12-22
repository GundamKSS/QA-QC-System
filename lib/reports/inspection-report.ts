import { isDemoMode } from "@/lib/db/config";
import { loadReportQcCorrections } from "@/lib/reports/qc-corrections";
import "server-only";
import { getPool, sql } from "@/lib/db/pool";
import { resolveUnitAdminStatus } from "@/lib/inspections/correction";
import { computeDefectSampleMetrics, REPORT_SLA_DAYS, type ValidatedDefectSummaryInput } from "@/lib/reports/metrics";
import { pendingReworkCountSql } from "@/lib/reports/pending-rework";
import {
  computeCorrectionOverdue,
  isReportLocked,
  parseCorrectionHistory,
  parseReturnedForCorrection,
} from "@/lib/reports/workflow-rules";
import type {
  InspectionReportData,
  InspectionReportDetails,
  InspectionReportOverview,
  ReportApproval,
  ReportDefectItem,
  ReportPhoto,
  ReportsListItem,
  ReportsListResponse,
  ReportUnitItem,
  ReportUnitPhoto,
} from "@/lib/reports/types";

// Match QA confirmation and report approval. Repair rounds belong to the history of the original sample.
const qaSampleSql = "ui.role = 'QA' AND ui.status = 'COMPLETED' AND ui.parent_inspection_id IS NULL";

function reportQaDecision(status: string, required: number, sampled: number, rejected: number): InspectionReportOverview["qaSummary"]["decision"] {
  if (sampled < required && status !== "COMPLETED") return "PENDING";
  return rejected > 0 ? "REJECT" : "ACCEPT";
}

/** The plan, QC/QA totals and defect counts can render before the inspection log and evidence. */
export async function loadInspectionReportOverview(planId: number): Promise<InspectionReportOverview | null> {
  if (isDemoMode()) return (await import("./memory")).overview(planId);
  const pool = await getPool();

  const schemaCheck = await pool.request().query<{
    has_fg_code: number | null;
    has_summary_table: number | null;
  }>(`
    SELECT
      COL_LENGTH(N'dbo.models', N'fg_code') AS has_fg_code,
      OBJECT_ID(N'dbo.plan_defect_summaries', N'U') AS has_summary_table
  `);
  const hasFgCode = schemaCheck.recordset[0]?.has_fg_code != null;
  const hasSummaryTable = schemaCheck.recordset[0]?.has_summary_table != null;

  const planQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query(`
      ;WITH qa_rounds AS (
        SELECT ui.id AS sample_id, ui.id, ui.round_no, ui.result, ui.action, ui.submitted_at
        FROM dbo.unit_inspections ui
        WHERE ui.plan_id = @planId AND ${qaSampleSql}
        UNION ALL
        SELECT prior.sample_id, child.id, child.round_no, child.result, child.action, child.submitted_at
        FROM qa_rounds prior
        JOIN dbo.unit_inspections child ON child.parent_inspection_id = prior.id
        WHERE child.plan_id = @planId AND child.role = 'QA' AND child.status = 'COMPLETED'
          AND child.round_no > prior.round_no AND prior.action = 'REWORK'
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY sample_id ORDER BY round_no DESC, submitted_at DESC, id DESC
        ) AS position
        FROM qa_rounds
      )
      SELECT
        p.id,
        p.plan_no,
        p.status,
        CONVERT(VARCHAR(33), p.created_at, 126) AS created_at,
        CONVERT(VARCHAR(33), p.updated_at, 126) AS updated_at,
        rd.doc_no,
        rd.doc_type,
        rd.department,
        v.name AS vendor_name,
        v.country AS vendor_code,
        m.code AS model_code,
        ${hasFgCode ? "m.fg_code" : "CAST(NULL AS NVARCHAR(64)) AS fg_code"},
        m.description AS model_desc,
        b.name AS brand_name,
        b.brand_group,
        pt.name AS pump_type,
        p.lot_qty,
        COALESCE(p.qc_required, 0) AS qc_required,
        p.qc_done_total,
        COALESCE(p.qa_required, 5) AS qa_required,
        tally.*,
        qa.*,
        p.qa_confirmed_at,
        COALESCE(p.aql_level, 'II') AS aql_level
      FROM dbo.plans p
      JOIN dbo.models m ON m.id = p.model_id
      JOIN dbo.brands b ON b.id = m.brand_id
      LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
      LEFT JOIN dbo.receipt_docs rd ON rd.id = p.receipt_doc_id
      LEFT JOIN dbo.vendors v ON v.id = rd.vendor_id
      CROSS APPLY (
        SELECT
          COUNT(CASE WHEN ui.round_no = 1 THEN 1 END) AS first_round_count,
          COUNT(CASE WHEN ui.role = 'QC' AND ui.round_no = 1 THEN 1 END) AS qc_count,
          COUNT(CASE WHEN ui.role = 'QC' AND ui.round_no = 1 AND ui.result = 'PASS' THEN 1 END) AS qc_pass_count,
          COUNT(CASE WHEN ui.role = 'QC' AND ui.round_no = 1 AND (ui.result = 'CONCESSION' OR ui.action = 'CONCESSION') THEN 1 END) AS qc_concession_count,
          COUNT(CASE WHEN ui.role = 'QC' AND ui.round_no = 1 AND ui.action = 'REWORK' THEN 1 END) AS qc_rework_count,
          COUNT(CASE WHEN ui.role = 'QC' AND ui.round_no = 1 AND ui.action = 'REJECT' THEN 1 END) AS qc_reject_count
        FROM dbo.unit_inspections ui
        WHERE ui.plan_id = p.id
      ) tally
      CROSS JOIN (
        SELECT COUNT(*) AS qa_count,
          COUNT(CASE WHEN result = 'PASS' THEN 1 END) AS qa_pass_count,
          COUNT(CASE WHEN action = 'REWORK' THEN 1 END) AS qa_rework_count,
          COUNT(CASE WHEN id <> sample_id AND result = 'PASS' THEN 1 END) AS qa_repaired_count,
          COUNT(CASE WHEN action = 'REJECT' OR (result = 'NOT_PASSED' AND COALESCE(action, '') <> 'REWORK')
                     THEN 1 END) AS qa_reject_count
        FROM ranked WHERE position = 1
      ) qa
      WHERE p.id = @planId
      OPTION (MAXRECURSION 0)
    `);

  // One row per defect for the Excel QIR format and per-plan rework summary.
  const defectsQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query(`
      SELECT
        d.id AS defect_id,
        d.code AS defect_code,
        d.name_th AS defect_name,
        d.name_en AS defect_name_en,
        d.category,
        CASE MAX(CASE idr.severity WHEN 'CRITICAL' THEN 3 WHEN 'MAJOR' THEN 2 ELSE 1 END)
          WHEN 3 THEN 'CRITICAL'
          WHEN 2 THEN 'MAJOR'
          ELSE 'MINOR'
        END AS severity,
        MAX(idr.cause_tag) AS cause_tag,
        MAX(idr.disposition_applied) AS disposition_applied,
        MIN(ui.role) AS discovered_by_role,
        COUNT(DISTINCT UPPER(LTRIM(RTRIM(COALESCE(ui.serial_pump, CAST(ui.id AS NVARCHAR(36))))))) AS affected_units_count,
        ${
          hasSummaryTable
            ? `MAX(pds.fix_method) AS fix_method,
               MAX(pds.recommendation) AS recommendation,
               MAX(CAST(pds.material_cost AS FLOAT)) AS material_cost,
               MAX(CAST(pds.parts_cost AS FLOAT)) AS parts_cost,
               MAX(CAST(pds.labor_cost AS FLOAT)) AS labor_cost`
            : `CAST(NULL AS NVARCHAR(500)) AS fix_method,
               CAST(NULL AS NVARCHAR(500)) AS recommendation,
               CAST(NULL AS FLOAT) AS material_cost,
               CAST(NULL AS FLOAT) AS parts_cost,
               CAST(NULL AS FLOAT) AS labor_cost`
        }
      FROM dbo.item_defect_results idr
      JOIN dbo.item_results ir ON ir.id = idr.item_result_id
      JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
      JOIN dbo.defects d ON d.id = idr.defect_id
      ${
        hasSummaryTable
          ? "LEFT JOIN dbo.plan_defect_summaries pds ON pds.plan_id = @planId AND pds.defect_id = d.id AND pds.is_active = 1"
          : ""
      }
      WHERE ui.plan_id = @planId
      GROUP BY d.id, d.code, d.name_th, d.name_en, d.category
      ORDER BY COUNT(DISTINCT UPPER(LTRIM(RTRIM(COALESCE(ui.serial_pump, CAST(ui.id AS NVARCHAR(36))))))) DESC, d.code ASC
    `);

  // Read repair descriptions separately so multiple repairs cannot inflate defect counts.
  const fixesQuery = pool.request().input("planId", sql.BigInt, planId).query(`
    SELECT DISTINCT idr.defect_id,
      COALESCE(NULLIF(LTRIM(RTRIM(idr.fix_note)), N''), NULLIF(LTRIM(RTRIM(fm.name)), N'')) AS fix_method
    FROM dbo.item_defect_results idr
    JOIN dbo.item_results ir ON ir.id = idr.item_result_id
    JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
    LEFT JOIN dbo.fix_methods fm ON fm.id = idr.fix_method_id
    WHERE ui.plan_id = @planId AND ui.role = 'QC'
      AND ui.round_no > 1 AND ui.status = 'COMPLETED'
    ORDER BY idr.defect_id, fix_method
  `);
  const [planRes, defectsRes, fixesRes] = await Promise.all([planQuery, defectsQuery, fixesQuery]);
  const pRow = planRes.recordset[0];
  if (!pRow) return null;

  const repairMethods = new Map<number, Set<string>>();
  for (const row of fixesRes.recordset) {
    const method = String(row.fix_method ?? "").trim();
    if (!method) continue;
    const defectId = Number(row.defect_id);
    const methods = repairMethods.get(defectId) ?? new Set<string>();
    methods.add(method);
    repairMethods.set(defectId, methods);
  }

  const lotQty = Number(pRow.lot_qty ?? 1);
  const qaRequired = Number(pRow.qa_required);
  const totalInspected = Number(pRow.qc_count);
  const passCount = Number(pRow.qc_pass_count);
  const qaSampledCount = Number(pRow.qa_count);
  const qaRejectCount = Number(pRow.qa_reject_count);
  // A QC repair does not constitute QA approval. Reopening the report clears confirmation.
  const repairedCount = Number(pRow.qa_repaired_count ?? 0);
  const awaitingConfirmation = pRow.status === "COMPLETED" && pRow.qa_confirmed_at ? 0 : repairedCount;
  const pendingCount = Number(pRow.qa_rework_count ?? 0) + awaitingConfirmation;
  const sampleBase = totalInspected || Math.max(Number(pRow.first_round_count), Number(pRow.qc_done_total ?? 0), 1);

  const defectBreakdown: ReportDefectItem[] = defectsRes.recordset.map((row) => {
    const affectedUnitsCount = Number(row.affected_units_count);
    const sampleMetrics = computeDefectSampleMetrics({
      affectedUnitsCount,
      sampleCount: sampleBase,
      lotQty,
    });
    const reworkFixMethod = [...(repairMethods.get(Number(row.defect_id)) ?? [])].join(" / ") || null;
    const summaryFixMethod = String(row.fix_method ?? "").trim() || null;
    return {
      defectId: Number(row.defect_id),
      defectCode: String(row.defect_code),
      defectName: String(row.defect_name),
      defectNameEn: row.defect_name_en ? String(row.defect_name_en) : null,
      category: row.category ? String(row.category) : null,
      severity: (["CRITICAL", "MAJOR", "MINOR"].includes(row.severity) ? row.severity : "MAJOR") as "CRITICAL" | "MAJOR" | "MINOR",
      causeTag: row.cause_tag ? (row.cause_tag as "SUPPLIER" | "TRANSPORT" | "INTERNAL" | "UNKNOWN") : null,
      affectedUnitsCount,
      occurrenceRatePercent: sampleMetrics.occurrenceRatePercent,
      expectedLotCount: sampleMetrics.expectedLotCount,
      percentOfLot: Number(((affectedUnitsCount / Math.max(lotQty, 1)) * 100).toFixed(1)),
      dispositionApplied: String(row.disposition_applied ?? "REWORK"),
      discoveredByRole: row.discovered_by_role === "QA" ? "QA" : "QC",
      fixMethod: summaryFixMethod ?? reworkFixMethod,
      reworkFixMethod,
      recommendation: row.recommendation ? String(row.recommendation) : null,
      materialCost: row.material_cost != null ? Number(row.material_cost) : null,
      partsCost: row.parts_cost != null ? Number(row.parts_cost) : null,
      laborCost: row.labor_cost != null ? Number(row.labor_cost) : null,
    };
  });

  return {
    plan: {
      id: Number(pRow.id),
      planNo: String(pRow.plan_no),
      status: String(pRow.status),
      createdAt: String(pRow.created_at),
      updatedAt: String(pRow.updated_at),
      docNo: String(pRow.doc_no ?? "-"),
      docType: String(pRow.doc_type ?? "INVOICE"),
      department: pRow.department ? String(pRow.department) : null,
      vendorName: pRow.vendor_name ? String(pRow.vendor_name) : null,
      vendorCode: pRow.vendor_code ? String(pRow.vendor_code) : null,
      modelCode: String(pRow.model_code),
      fgCode: pRow.fg_code ? String(pRow.fg_code) : null,
      modelDescription: pRow.model_desc ? String(pRow.model_desc) : null,
      brandName: String(pRow.brand_name),
      brandGroup: String(pRow.brand_group ?? "OTHER"),
      pumpType: pRow.pump_type ? String(pRow.pump_type) : null,
      lotQty,
      qcRequired: Number(pRow.qc_required),
      qcDoneTotal: Number(pRow.qc_done_total ?? 0),
      qaRequired,
      qaDoneTotal: qaSampledCount,
      aqlLevel: String(pRow.aql_level),
      aqlSampleSize: qaRequired,
      aqlAcceptNum: 0,
      aqlRejectNum: 1,
    },
    qcSummary: {
      totalInspected,
      passCount,
      concessionCount: Number(pRow.qc_concession_count),
      reworkCount: Number(pRow.qc_rework_count),
      rejectCount: Number(pRow.qc_reject_count),
      firstTimePassRate: totalInspected > 0 ? Number(((passCount / totalInspected) * 100).toFixed(1)) : 100,
    },
    qaSummary: {
      totalSampled: qaSampledCount,
      passCount: Number(pRow.qa_pass_count ?? 0) - awaitingConfirmation,
      repairedCount,
      pendingCount,
      rejectCount: qaRejectCount,
      decision: pendingCount > 0 ? "PENDING" : reportQaDecision(pRow.status, qaRequired, qaSampledCount, qaRejectCount),
    },
    defectBreakdown,
  };
}

export async function loadInspectionReportDetails(planId: number): Promise<InspectionReportDetails | null> {
  if (isDemoMode()) return (await import("./memory")).details(planId);
  const pool = await getPool();
  const planRes = await pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query<{ model_code: string; status: string; created_at: string; qa_required: number; has_slot: number | null }>(`
      SELECT
        m.code AS model_code,
        p.status,
        CONVERT(VARCHAR(33), p.created_at, 126) AS created_at,
        COALESCE(p.qa_required, 5) AS qa_required,
        COL_LENGTH(N'dbo.media', N'photo_slot') AS has_slot
      FROM dbo.plans p
      JOIN dbo.models m ON m.id = p.model_id
      WHERE p.id = @planId
    `);
  const plan = planRes.recordset[0];
  if (!plan) return null;

  const unitsQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query(`
      SELECT
        CAST(ui.id AS VARCHAR(36)) AS id,
        ui.serial_pump,
        ui.serial_motor,
        ui.serial_supplier,
        ui.role,
        CASE WHEN ${qaSampleSql} THEN 1 ELSE 0 END AS is_qa_sample,
        ui.cycle_no,
        ui.round_no,
        ui.result,
        ui.status AS unit_status,
        ui.flags AS unit_flags,
        ui.action AS failure_decision,
        CAST(CASE WHEN EXISTS (
          SELECT 1 FROM dbo.unit_inspections child
           WHERE child.parent_inspection_id = ui.id
             AND child.status = 'COMPLETED'
        ) THEN 1 ELSE 0 END AS BIT) AS has_child,
        COALESCE(u.full_name, u.employee_code, 'ผู้ตรวจ') AS inspector_name,
        CONVERT(VARCHAR(33), ui.submitted_at, 126) AS completed_at,
        (
          SELECT STRING_AGG(d.name_th, N', ')
            FROM dbo.item_results ir
            JOIN dbo.item_defect_results idr ON idr.item_result_id = ir.id
            JOIN dbo.defects d ON d.id = idr.defect_id
           WHERE ir.unit_inspection_id = ui.id
        ) AS defects_list,
        (
          SELECT STRING_AGG(
            COALESCE(NULLIF(LTRIM(RTRIM(idr.fix_note)), N''), NULLIF(LTRIM(RTRIM(fm.name)), N'')),
            N' / '
          )
            FROM dbo.item_results ir
            JOIN dbo.item_defect_results idr ON idr.item_result_id = ir.id
            LEFT JOIN dbo.fix_methods fm ON fm.id = idr.fix_method_id
           WHERE ir.unit_inspection_id = ui.id
             AND (
               NULLIF(LTRIM(RTRIM(idr.fix_note)), N'') IS NOT NULL
               OR NULLIF(LTRIM(RTRIM(fm.name)), N'') IS NOT NULL
             )
        ) AS fix_notes
      FROM dbo.unit_inspections ui
      LEFT JOIN dbo.users u ON u.id = ui.inspector_id
      WHERE ui.plan_id = @planId
        AND (
          ui.status = 'COMPLETED'
          OR (ui.status = 'IN_PROGRESS' AND ui.flags LIKE N'%"returnedForCorrection"%')
        )
      ORDER BY ui.round_no ASC, ui.cycle_no ASC, ui.started_at ASC
    `);

  const photosQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query(`
      SELECT TOP (100)
        CAST(m.id AS VARCHAR(36)) AS id,
        CAST(ui.id AS VARCHAR(36)) AS unit_id,
        m.kind,
        ui.role,
        ui.round_no,
        ui.cycle_no,
        ui.serial_pump,
        ui.serial_motor,
        ci.seq AS item_seq,
        ci.topic_code,
        ci.title AS item_title,
        ir.remark AS item_remark,
        COALESCE(d.code, def_info.code) AS defect_code,
        COALESCE(d.name_th, def_info.name_th, CASE WHEN m.kind = 'VIDEO' AND m.defect_id IS NULL
          THEN N'ภาพรวมของหัวข้อ' ELSE N'พบข้อบกพร่อง' END) AS defect_name,
        COALESCE(m.part, def_info.part, def_info.location_note) AS part,
        COALESCE(def_info.severity, 'MAJOR') AS severity,
        def_info.disposition_applied,
        m.storage_key AS uri,
        m.mime,
        CONVERT(VARCHAR(33), m.captured_at, 126) AS captured_at,
        COALESCE(u.full_name, u.employee_code, N'ผู้ตรวจ') AS inspector_name
      FROM dbo.media m
      JOIN dbo.item_results ir ON ir.id = m.owner_id
      JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
      LEFT JOIN dbo.checklist_items ci ON ci.id = ir.item_id
      LEFT JOIN dbo.defects d ON d.id = m.defect_id
      OUTER APPLY (
        SELECT TOP (1)
          d2.code,
          d2.name_th,
          idr2.severity,
          idr2.disposition_applied,
          idf2.part,
          idr2.location_note
        FROM dbo.item_defect_results idr2
        JOIN dbo.defects d2 ON d2.id = idr2.defect_id
        LEFT JOIN dbo.item_defects idf2 ON idf2.id = idr2.item_defect_id
        WHERE (
          idr2.item_result_id = ir.id
          OR (
            ui.parent_inspection_id IS NOT NULL
            AND idr2.item_result_id IN (
              SELECT pir.id
              FROM dbo.item_results pir
              WHERE pir.unit_inspection_id = ui.parent_inspection_id
                AND pir.item_id = ir.item_id
            )
          )
        )
          AND (m.defect_id IS NULL OR idr2.defect_id = m.defect_id)
          AND (m.kind <> 'VIDEO' OR (m.defect_id IS NOT NULL AND ISNULL(idf2.part, '') = ISNULL(m.part, '')))
        ORDER BY
          CASE WHEN idr2.item_result_id = ir.id THEN 0 ELSE 1 END,
          CASE WHEN idr2.defect_id = m.defect_id THEN 0 ELSE 1 END
      ) def_info
      LEFT JOIN dbo.users u ON u.id = m.created_by
      WHERE ui.plan_id = @planId
        AND m.kind IN ('PHOTO', 'VIDEO')
        AND m.status = 'ACTIVE'
      ORDER BY ui.round_no ASC, ui.cycle_no ASC, ci.seq ASC, m.captured_at ASC
    `);

  // Unit walkaround photos are available after the photo-slot migration.
  const unitPhotosQuery = plan.has_slot == null ? null : pool
      .request()
      .input("planId", sql.BigInt, planId)
      .query(`
        SELECT TOP (200)
          CAST(m.id AS VARCHAR(36)) AS id,
          CAST(ui.id AS VARCHAR(36)) AS unit_id,
          ui.role,
          ui.round_no,
          ui.cycle_no,
          ui.serial_pump,
          ui.serial_motor,
          ui.result,
          COALESCE(m.photo_slot, 'FRONT') AS photo_slot,
          COALESCE(m.caption, m.photo_slot, N'ภาพตัวเครื่อง') AS caption,
          m.storage_key AS uri,
          m.mime,
          CONVERT(VARCHAR(33), m.captured_at, 126) AS captured_at,
          COALESCE(u.full_name, u.employee_code, N'ผู้ตรวจ') AS inspector_name
        FROM dbo.media m
        JOIN dbo.unit_inspections ui ON ui.id = m.owner_id
        LEFT JOIN dbo.users u ON u.id = m.created_by
        WHERE ui.plan_id = @planId
          AND m.owner_type = 'UNIT_INSPECTION'
          AND m.kind = 'PHOTO'
          AND m.status = 'ACTIVE'
        ORDER BY
          ui.started_at ASC,
          ui.round_no ASC,
          CASE m.photo_slot
            WHEN 'FRONT' THEN 1
            WHEN 'BACK' THEN 2
            WHEN 'LEFT' THEN 3
            WHEN 'RIGHT' THEN 4
            WHEN 'EXTRA_1' THEN 5
            WHEN 'EXTRA_2' THEN 6
            WHEN 'EXTRA_3' THEN 7
            ELSE 8
          END,
          m.captured_at ASC
      `);

  const historyQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query(`
      SELECT
        psh.id,
        psh.from_status,
        psh.to_status,
        psh.reason,
        CONVERT(VARCHAR(33), psh.at, 126) AS at,
        COALESCE(u.full_name, u.employee_code, 'เจ้าหน้าที่') AS user_name,
        COALESCE(u.employee_code, '') AS employee_code
      FROM dbo.plan_status_history psh
      LEFT JOIN dbo.users u ON u.id = psh.by_user_id
      WHERE psh.plan_id = @planId
      ORDER BY psh.id ASC
    `);

  const pendingReworkQuery = pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query<{ cnt: number }>(pendingReworkCountSql("@planId", "cnt"));

  const [unitsRes, photosRes, unitPhotosRes, historyRes, pendingReworkRes] = await Promise.all([
    unitsQuery,
    photosQuery,
    unitPhotosQuery,
    historyQuery,
    pendingReworkQuery,
  ]);

  const now = new Date();
  const inspectedUnits: ReportUnitItem[] = unitsRes.recordset.map((row) => {
    const unitStatus = (
      row.unit_status === "IN_PROGRESS" || row.unit_status === "CANCELLED" ? row.unit_status : "COMPLETED"
    ) as "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
    const activeReturn = unitStatus === "IN_PROGRESS" ? parseReturnedForCorrection(row.unit_flags) : null;
    const correctionHistory = parseCorrectionHistory(row.unit_flags);
    const correctionStatus = activeReturn
      ? {
          reason: activeReturn.reason,
          returnedBy: activeReturn.returnedBy,
          returnedAt: activeReturn.returnedAt,
          dueAt: activeReturn.dueAt,
          ...computeCorrectionOverdue(activeReturn.dueAt, now),
          revisionNo: activeReturn.revisionNo,
        }
      : null;

    const adminStatus = resolveUnitAdminStatus(
      row.unit_flags ? String(row.unit_flags) : null,
      {
        hasChildInspection: Boolean(row.has_child),
        action: row.failure_decision ? String(row.failure_decision) : null,
        now,
      },
    );

    return {
      id: String(row.id),
      serialPump: String(row.serial_pump ?? "-"),
      serialMotor: String(row.serial_motor ?? "-"),
      serialSupplier: row.serial_supplier ? String(row.serial_supplier) : null,
      role: row.role === "QA" ? "QA" : "QC",
      isQaSample: Boolean(row.is_qa_sample),
      cycleNo: Number(row.cycle_no ?? 1),
      roundNo: Number(row.round_no ?? 1),
      result: String(row.result ?? "IN_PROGRESS"),
      status: unitStatus,
      failureDecision: row.failure_decision ? String(row.failure_decision) : null,
      inspectorName: String(row.inspector_name),
      completedAt: row.completed_at ? String(row.completed_at) : null,
      defectsList: row.defects_list ? String(row.defects_list) : null,
      fixNotes: row.fix_notes ? String(row.fix_notes) : null,
      correctionStatus,
      adminStatus,
      revisionCount: correctionHistory.length,
    };
  });

  const modelCodeStr = plan.model_code;
  const defectPhotos: ReportPhoto[] = photosRes.recordset.map((row) => ({
    id: String(row.id),
    unitId: row.unit_id ? String(row.unit_id) : undefined,
    kind: row.kind === "VIDEO" ? "VIDEO" : "PHOTO",
    role: row.role === "QA" ? "QA" : "QC",
    roundNo: Number(row.round_no ?? 1),
    cycleNo: Number(row.cycle_no ?? 1),
    modelCode: modelCodeStr,
    serialPump: String(row.serial_pump ?? "-"),
    serialMotor: String(row.serial_motor ?? "-"),
    itemSeq: row.item_seq != null ? Number(row.item_seq) : null,
    topicCode: row.topic_code ? String(row.topic_code) : null,
    itemTitle: row.item_title ? String(row.item_title) : null,
    itemRemark: row.item_remark ? String(row.item_remark) : null,
    defectCode: row.defect_code ? String(row.defect_code) : null,
    defectName: String(row.defect_name),
    part: row.part ? String(row.part) : null,
    severity: (["CRITICAL", "MAJOR", "MINOR"].includes(row.severity) ? row.severity : "MAJOR") as "CRITICAL" | "MAJOR" | "MINOR",
    dispositionApplied: row.disposition_applied ? String(row.disposition_applied) : null,
    uri: String(row.uri),
    mime: String(row.mime ?? (row.kind === "VIDEO" ? "video/mp4" : "image/jpeg")),
    capturedAt: String(row.captured_at),
    inspectorName: String(row.inspector_name),
  }));

  const unitPhotos: ReportUnitPhoto[] = (unitPhotosRes?.recordset ?? []).map((row) => ({
    id: String(row.id),
    unitId: String(row.unit_id),
    role: row.role === "QA" ? "QA" : "QC",
    roundNo: Number(row.round_no ?? 1),
    cycleNo: Number(row.cycle_no ?? 1),
    modelCode: modelCodeStr,
    serialPump: String(row.serial_pump ?? "-"),
    serialMotor: row.serial_motor ? String(row.serial_motor) : null,
    result: String(row.result ?? "PASS"),
    slot: String(row.photo_slot),
    caption: String(row.caption),
    uri: String(row.uri),
    mime: String(row.mime ?? "image/jpeg"),
    capturedAt: String(row.captured_at),
    inspectorName: String(row.inspector_name),
  }));

  const primaryQcInspector = inspectedUnits.find((u) => u.role === "QC")?.inspectorName ?? "เจ้าหน้าที่ตรวจสอบ QC";
  const qcReviewEntry = historyRes.recordset.findLast((r) => r.to_status === "QA_PENDING" || r.to_status === "QA_IN_PROGRESS" || r.to_status === "QC_COMPLETED");
  const isCompletedStatus = plan.status === "COMPLETED";
  const qaApprovalEntry = isCompletedStatus
    ? historyRes.recordset.findLast((r) => r.to_status === "COMPLETED")
    : undefined;

  const approvals: ReportApproval[] = [
    {
      role: "PREPARED_BY",
      title: "ผู้ตรวจสอบคุณภาพ (QC Inspector)",
      name: primaryQcInspector,
      employeeCode: "QC Team",
      signedAt: plan.created_at,
      status: "APPROVED",
    },
    {
      role: "REVIEWED_BY",
      title: "หัวหน้าฝ่ายควบคุมคุณภาพ (QC Head)",
      name: qcReviewEntry?.user_name ?? "รอการตรวจทาน",
      employeeCode: qcReviewEntry?.employee_code ?? "-",
      signedAt: qcReviewEntry?.at ?? null,
      status: qcReviewEntry ? "APPROVED" : "PENDING",
    },
    {
      role: "APPROVED_BY",
      title: "หัวหน้าฝ่ายประกันคุณภาพ (QA Head)",
      name: qaApprovalEntry?.user_name ?? "รอการอนุมัติ",
      employeeCode: qaApprovalEntry?.employee_code ?? "-",
      signedAt: qaApprovalEntry?.at ?? null,
      status: qaApprovalEntry ? "APPROVED" : "PENDING",
    },
  ];

  const pendingReturnCount = inspectedUnits.filter((u) => Boolean(u.correctionStatus)).length;
  const pendingReworkCount = Number(pendingReworkRes?.recordset?.[0]?.cnt ?? 0);
  const pendingAdminEditCount = inspectedUnits.filter((u) => u.adminStatus?.phase === "EDITING").length;
  const pendingAdminReworkCount = inspectedUnits.filter(
    (u) => u.adminStatus?.phase === "REWORK_PENDING",
  ).length;
  const workflow = {
    isLocked: isReportLocked(plan.status),
    pendingReturnCount,
    pendingReworkCount,
    pendingAdminEditCount,
    pendingAdminReworkCount,
    history: historyRes.recordset
      .slice(-15)
      .reverse()
      .map((r) => ({
        id: Number(r.id),
        fromStatus: r.from_status ? String(r.from_status) : null,
        toStatus: String(r.to_status),
        at: String(r.at),
        actorName: String(r.user_name ?? "เจ้าหน้าที่"),
        employeeCode: String(r.employee_code ?? ""),
        reason: r.reason ? String(r.reason) : null,
      })),
  };

  return { inspectedUnits, defectPhotos, unitPhotos, approvals, workflow };
}

/** Keeps the original complete response for callers that do not request a report section. */
export async function loadInspectionReport(planId: number, showCorrections = false): Promise<InspectionReportData | null> {
  const [overview, details, qcCorrections] = await Promise.all([
    loadInspectionReportOverview(planId),
    loadInspectionReportDetails(planId),
    showCorrections ? loadReportQcCorrections([planId]) : undefined,
  ]);
  if (!overview || !details) return null;

  return {
    ...overview,
    ...details,
    ...(qcCorrections && { qcCorrections }),
    qaSummary: {
      ...overview.qaSummary,
      sampledSerials: details.inspectedUnits
        .filter((unit) => unit.isQaSample ?? (unit.role === "QA"))
        .map((unit) => unit.serialPump)
        .filter(Boolean),
    },
  };
}

export type ReportFilterParams = {
  q?: string;
  status?: string;
  vendorId?: number;
  modelId?: number;
  pumpTypeId?: number;
  dateFrom?: string;
  dateTo?: string;
  overdueOnly?: boolean;
  limit?: number;
  offset?: number;
};

/**
 * Loads the list of reports across all plans with filtering & search (Screen S15 index / docs/02 FR-RPT-08).
 */
export async function loadReportsList(filters: ReportFilterParams = {}): Promise<ReportsListResponse> {
  if (isDemoMode()) return (await import("./memory")).list(filters);
  const pool = await getPool();

  const whereConditions: string[] = ["1=1"];
  const req = pool.request();
  const trimmedQ = filters.q?.trim() ?? "";
  const hasSearch = trimmedQ.length > 0;

  if (hasSearch) {
    const search = `%${trimmedQ}%`;
    req.input("search", sql.NVarChar(100), search);
    whereConditions.push(`(
      p.plan_no LIKE @search
      OR rd.doc_no LIKE @search
      OR m.code LIKE @search
      OR v.name LIKE @search
      OR EXISTS (
        SELECT 1 FROM dbo.unit_inspections ui
         WHERE ui.plan_id = p.id
           AND (
             ui.serial_pump LIKE @search
             OR ui.serial_motor LIKE @search
             OR ui.serial_supplier LIKE @search
           )
      )
    )`);
  }

  if (filters.status && filters.status !== "ALL") {
    if (filters.status === "QA" || filters.status === "QA_IN_PROGRESS") {
      whereConditions.push("p.status IN ('QA_PENDING', 'QA_IN_PROGRESS', 'REPORT_REVIEW')");
    } else if (filters.status === "QC" || filters.status === "QC_IN_PROGRESS") {
      whereConditions.push("p.status IN ('ASSIGNED', 'QC_IN_PROGRESS', 'QC_REVIEW')");
    } else if (filters.status === "OVERDUE") {
      req.input("slaDaysStatus", sql.Int, REPORT_SLA_DAYS);
      whereConditions.push(
        "p.status NOT IN ('COMPLETED', 'CANCELLED') AND DATEDIFF(day, p.created_at, SYSUTCDATETIME()) > @slaDaysStatus",
      );
    } else {
      req.input("status", sql.VarChar(24), filters.status);
      whereConditions.push("p.status = @status");
    }
  }

  if (filters.overdueOnly) {
    req.input("slaDaysOnly", sql.Int, REPORT_SLA_DAYS);
    whereConditions.push(
      "p.status NOT IN ('COMPLETED', 'CANCELLED') AND DATEDIFF(day, p.created_at, SYSUTCDATETIME()) > @slaDaysOnly",
    );
  }

  if (filters.vendorId) {
    req.input("vendorId", sql.Int, filters.vendorId);
    whereConditions.push("rd.vendor_id = @vendorId");
  }

  if (filters.modelId) {
    req.input("modelId", sql.Int, filters.modelId);
    whereConditions.push("p.model_id = @modelId");
  }

  if (filters.pumpTypeId) {
    req.input("pumpTypeId", sql.Int, filters.pumpTypeId);
    whereConditions.push("m.pump_type_id = @pumpTypeId");
  }

  if (filters.dateFrom) {
    req.input("dateFrom", sql.VarChar(10), filters.dateFrom);
    whereConditions.push("DATEADD(hour, 7, p.created_at) >= CAST(@dateFrom AS DATETIME2)");
  }

  if (filters.dateTo) {
    req.input("dateTo", sql.VarChar(10), filters.dateTo);
    whereConditions.push("DATEADD(hour, 7, p.created_at) < DATEADD(day, 1, CAST(@dateTo AS DATETIME2))");
  }

  const whereClause = whereConditions.join(" AND ");
  const matchedSerialsExpr = hasSearch
    ? `(
        SELECT STRING_AGG(ms.serial_pump, N'||')
          FROM (
            SELECT DISTINCT TOP (3) ui.serial_pump
              FROM dbo.unit_inspections ui
             WHERE ui.plan_id = p.id
               AND ui.serial_pump IS NOT NULL
               AND (
                 ui.serial_pump LIKE @search
                 OR ui.serial_motor LIKE @search
                 OR ui.serial_supplier LIKE @search
               )
             ORDER BY ui.serial_pump
          ) ms
      )`
    : "CAST(NULL AS NVARCHAR(MAX))";

  const query = `
    SELECT
      p.id,
      p.plan_no,
      rd.doc_no,
      rd.doc_type,
      rd.vendor_id,
      v.name AS vendor_name,
      p.model_id,
      m.code AS model_code,
      b.name AS brand_name,
      m.pump_type_id,
      pt.name AS pump_type,
      p.lot_qty,
      p.qc_done_total,
      COALESCE(p.qc_required, 0) AS qc_required,
      (
        SELECT COUNT(*)
          FROM dbo.unit_inspections ui
         WHERE ui.plan_id = p.id AND ${qaSampleSql}
      ) AS qa_done_total,
      COALESCE(p.qa_required, 5) AS qa_required,
      p.status,
      CONVERT(VARCHAR(33), p.created_at, 126) AS created_at,
      DATEDIFF(day, p.created_at, SYSUTCDATETIME()) AS age_days,
      CONVERT(VARCHAR(33), (
        SELECT TOP (1) psh.at
          FROM dbo.plan_status_history psh
         WHERE psh.plan_id = p.id AND psh.to_status IN ('QA_PENDING', 'QA_IN_PROGRESS', 'COMPLETED')
         ORDER BY psh.id DESC
      ), 126) AS qc_completed_at,
      (
        SELECT COUNT(DISTINCT idr.id)
          FROM dbo.unit_inspections ui
          JOIN dbo.item_results ir ON ir.unit_inspection_id = ui.id
          JOIN dbo.item_defect_results idr ON idr.item_result_id = ir.id
         WHERE ui.plan_id = p.id
      ) AS defects_count,
      (
        SELECT COUNT(*)
          FROM dbo.unit_inspections ui
         WHERE ui.plan_id = p.id
           AND ui.status = 'COMPLETED'
           AND ui.flags LIKE N'%"adminEditing"%'
           AND DATEDIFF(minute, ui.updated_at, SYSUTCDATETIME()) <= 240
      ) AS admin_editing_count,
      (
        SELECT COUNT(*)
          FROM dbo.unit_inspections ui
         WHERE ui.plan_id = p.id
           AND ui.status = 'COMPLETED'
           AND ui.result = 'NOT_PASSED'
           AND ui.action = 'REWORK'
           AND ui.flags LIKE N'%"adminOrder"%'
           AND NOT EXISTS (
             SELECT 1 FROM dbo.unit_inspections child
              WHERE child.parent_inspection_id = ui.id
                AND child.status = 'COMPLETED'
           )
      ) AS admin_rework_count,
      ${matchedSerialsExpr} AS matched_serials
    FROM dbo.plans p
    JOIN dbo.models m ON m.id = p.model_id
    JOIN dbo.brands b ON b.id = m.brand_id
    LEFT JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
    LEFT JOIN dbo.receipt_docs rd ON rd.id = p.receipt_doc_id
    LEFT JOIN dbo.vendors v ON v.id = rd.vendor_id
    WHERE ${whereClause}
    ORDER BY p.updated_at DESC
  `;

  const [countsRes, listRes, vendorsRes, modelsRes, pumpTypesRes] = await Promise.all([
    pool
      .request()
      .input("slaDaysCount", sql.Int, REPORT_SLA_DAYS)
      .query(`
        SELECT
          COUNT(*) AS all_count,
          COUNT(CASE WHEN p.status = 'COMPLETED' THEN 1 END) AS completed_count,
          COUNT(CASE WHEN p.status IN ('QA_PENDING', 'QA_IN_PROGRESS', 'REPORT_REVIEW') THEN 1 END) AS qa_pending_count,
          COUNT(CASE WHEN p.status IN ('ASSIGNED', 'QC_IN_PROGRESS', 'QC_REVIEW') THEN 1 END) AS qc_in_progress_count,
          COUNT(CASE WHEN p.status NOT IN ('COMPLETED', 'CANCELLED') AND DATEDIFF(day, p.created_at, SYSUTCDATETIME()) > @slaDaysCount THEN 1 END) AS overdue_count
        FROM dbo.plans p
      `),
    req.query(query),
    pool.request().query(`
      SELECT DISTINCT v.id, v.name
        FROM dbo.plans p
        JOIN dbo.receipt_docs rd ON rd.id = p.receipt_doc_id
        JOIN dbo.vendors v ON v.id = rd.vendor_id
       ORDER BY v.name ASC
    `),
    pool.request().query(`
      SELECT DISTINCT m.id, m.code, b.name AS brand_name
        FROM dbo.plans p
        JOIN dbo.models m ON m.id = p.model_id
        JOIN dbo.brands b ON b.id = m.brand_id
       ORDER BY m.code ASC
    `),
    pool.request().query(`
      SELECT DISTINCT pt.id, pt.name
        FROM dbo.plans p
        JOIN dbo.models m ON m.id = p.model_id
        JOIN dbo.pump_types pt ON pt.id = m.pump_type_id
       ORDER BY pt.name ASC
    `),
  ]);

  const countsRow = countsRes.recordset[0] ?? {};

  const reports: ReportsListItem[] = listRes.recordset.map((row) => {
    const matchedRaw = row.matched_serials ? String(row.matched_serials) : "";
    const matchedSerials = matchedRaw ? matchedRaw.split("||").filter(Boolean) : undefined;
    return {
      id: Number(row.id),
      planNo: String(row.plan_no),
      docNo: String(row.doc_no ?? "-"),
      docType: String(row.doc_type ?? "INVOICE"),
      vendorId: row.vendor_id !== null && row.vendor_id !== undefined ? Number(row.vendor_id) : null,
      vendorName: row.vendor_name ? String(row.vendor_name) : null,
      modelId: Number(row.model_id),
      modelCode: String(row.model_code),
      brandName: String(row.brand_name),
      pumpTypeId: row.pump_type_id !== null && row.pump_type_id !== undefined ? Number(row.pump_type_id) : null,
      pumpType: row.pump_type ? String(row.pump_type) : null,
      lotQty: Number(row.lot_qty ?? 0),
      qcDoneTotal: Number(row.qc_done_total ?? 0),
      qcRequired: Number(row.qc_required ?? 0),
      qaDoneTotal: Number(row.qa_done_total ?? 0),
      qaRequired: Number(row.qa_required ?? 5),
      status: String(row.status),
      createdAt: String(row.created_at),
      qcCompletedAt: row.qc_completed_at ? String(row.qc_completed_at) : null,
      defectsCount: Number(row.defects_count ?? 0),
      ageDays: Number(row.age_days ?? 0),
      ...(Number(row.admin_editing_count ?? 0) > 0
        ? { adminEditingCount: Number(row.admin_editing_count) }
        : {}),
      ...(Number(row.admin_rework_count ?? 0) > 0
        ? { adminReworkCount: Number(row.admin_rework_count) }
        : {}),
      ...(matchedSerials && matchedSerials.length > 0 ? { matchedSerials } : {}),
    };
  });

  return {
    reports,
    total: reports.length,
    counts: {
      all: Number(countsRow.all_count ?? 0),
      completed: Number(countsRow.completed_count ?? 0),
      qaPending: Number(countsRow.qa_pending_count ?? 0),
      qcInProgress: Number(countsRow.qc_in_progress_count ?? 0),
      overdue: Number(countsRow.overdue_count ?? 0),
    },
    options: {
      vendors: vendorsRes.recordset.map((r) => ({ id: Number(r.id), name: String(r.name) })),
      models: modelsRes.recordset.map((r) => ({ id: Number(r.id), code: String(r.code), brandName: String(r.brand_name) })),
      pumpTypes: pumpTypesRes.recordset.map((r) => ({ id: Number(r.id), name: String(r.name) })),
    },
  };
}

export async function savePlanDefectSummaries(
  planId: number,
  items: ValidatedDefectSummaryInput[],
  actorId: string,
): Promise<{ kind: "saved"; planNo: string } | { kind: "not_found" } | { kind: "locked"; planNo: string }> {
  if (isDemoMode()) return (await import("./memory")).save(planId, items);
  const pool = await getPool();
  const planCheck = await pool
    .request()
    .input("planId", sql.BigInt, planId)
    .query<{ plan_no: string; status: string }>("SELECT plan_no, status FROM dbo.plans WHERE id = @planId");
  const planRow = planCheck.recordset[0];
  if (!planRow) return { kind: "not_found" };
  if (isReportLocked(String(planRow.status))) {
    return { kind: "locked", planNo: String(planRow.plan_no) };
  }

  if (items.length === 0) {
    return { kind: "saved", planNo: String(planRow.plan_no) };
  }

  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
  try {
    for (const item of items) {
      await new sql.Request(tx)
        .input("planId", sql.BigInt, planId)
        .input("defectId", sql.Int, item.defectId)
        .input("fixMethod", sql.NVarChar(500), item.fixMethod)
        .input("recommendation", sql.NVarChar(500), item.recommendation)
        .input("materialCost", sql.VarChar(24), item.materialCost !== null ? item.materialCost.toFixed(2) : null)
        .input("partsCost", sql.VarChar(24), item.partsCost !== null ? item.partsCost.toFixed(2) : null)
        .input("laborCost", sql.VarChar(24), item.laborCost !== null ? item.laborCost.toFixed(2) : null)
        .input("by", sql.BigInt, actorId)
        .query(`
          UPDATE dbo.plan_defect_summaries WITH (UPDLOCK, HOLDLOCK)
             SET fix_method = @fixMethod,
                 recommendation = @recommendation,
                 material_cost = CASE WHEN @materialCost IS NULL THEN NULL ELSE CAST(@materialCost AS DECIMAL(12,2)) END,
                 parts_cost = CASE WHEN @partsCost IS NULL THEN NULL ELSE CAST(@partsCost AS DECIMAL(12,2)) END,
                 labor_cost = CASE WHEN @laborCost IS NULL THEN NULL ELSE CAST(@laborCost AS DECIMAL(12,2)) END,
                 is_active = 1,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @by
           WHERE plan_id = @planId AND defect_id = @defectId;

          IF @@ROWCOUNT = 0
          BEGIN
              INSERT INTO dbo.plan_defect_summaries (
                plan_id, defect_id, fix_method, recommendation,
                material_cost, parts_cost, labor_cost,
                is_active, created_by, updated_by
              )
              VALUES (
                @planId, @defectId, @fixMethod, @recommendation,
                CASE WHEN @materialCost IS NULL THEN NULL ELSE CAST(@materialCost AS DECIMAL(12,2)) END,
                CASE WHEN @partsCost IS NULL THEN NULL ELSE CAST(@partsCost AS DECIMAL(12,2)) END,
                CASE WHEN @laborCost IS NULL THEN NULL ELSE CAST(@laborCost AS DECIMAL(12,2)) END,
                1, @by, @by
              );
          END
        `);
    }
    await tx.commit();
    return { kind: "saved", planNo: String(planRow.plan_no) };
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  }
}
