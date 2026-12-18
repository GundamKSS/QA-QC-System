import { qcAssignmentsMetSql } from "@/lib/db/qc-assignment";
import "server-only";
import { createHash } from "node:crypto";
import type { AuditContext } from "@/lib/auth/audit";
import { insertAuditRow } from "@/lib/db/audit-log";
import { toAuditRow } from "@/lib/db/audit-row";
import { getPool, sql } from "@/lib/db/pool";
import {
  ADMIN_DECISION_LABELS,
  canChangeQcCorrectionResult,
  CORRECTION_ACTION,
  correctionDefectChanges,
  decisionToUnitOutcome,
  outcomeToAdminDecision,
  resolveUnitAdminStatus,
  type AdminDecisionKind,
  type AdminFlowSubmitInput,
  type AdminOrderFlag,
  type CorrectionData,
  type CorrectionInput,
  type CorrectionInspectorOption,
  type CorrectionItem,
} from "@/lib/inspections/correction";
import {
  correctionCaptures,
  correctionUnitResult,
  type CorrectionCapture,
  type CorrectionMedia,
} from "@/lib/inspections/correction-evidence";
import {
  defectRowKey,
  evalUnitResult,
  isItemDone,
  matchesDefect,
  missingEvidenceForItem,
  UNIT_PHOTO_SLOT_LABELS,
} from "@/lib/inspections/rules";
import { COMMON_STANDARD_DEFECTS } from "@/lib/inspections/standard-defects";
import { getInspectionStore } from "@/lib/inspections/runtime";
import type {
  InspectionRole,
  InspectionTemplateData,
  InspectionVideo,
  ItemAnswer,
  SelectedDefect,
  UnitAction,
  UnitResult,
  UnitWalkaroundPhoto,
} from "@/lib/inspections/types";
import { parseUnitFlags } from "@/lib/reports/workflow-rules";

type Connection = sql.ConnectionPool | sql.Transaction;
type Identity = { inspectionId: string; planId: number };
type Actor = { id: string; code: string; name: string };

type Header = {
  serialPump: string;
  serialMotor: string | null;
  role: InspectionRole;
  status: string;
  result: UnitResult;
  action: UnitAction | null;
  templateVersionId: number;
  workOrderId: string | null;
  woNo: string | null;
  roundNo: number;
  planNo: string;
  planStatus: string;
  inspectorId: string;
  inspectorName: string;
  flags: string | null;
  hasLaterQcInspection: boolean;
  hasLaterInspection: boolean;
  latestInspectionId: string | null;
  hasChildInspection: boolean;
  hasQaInspection: boolean;
};

type AnswerRow = Omit<
  CorrectionItem,
  "item" | "bindings" | "findings" | "naKeys" | "photos" | "video" | "defectVideos"
>;
type Finding = SelectedDefect & { id: string; itemResultId: string };

const rejected = <S extends 404 | 409 | 422>(status: S, message: string): { status: S; message: string } => ({
  status,
  message,
});
const NOT_FOUND = "ไม่พบรายการตรวจที่เสร็จแล้วในแผนนี้";
const STALE = "ข้อมูลผลตรวจมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุดก่อนแก้ไข";

function inspectionRequest(conn: Connection, { inspectionId, planId }: Identity) {
  return conn
    .request()
    .input("inspectionId", sql.UniqueIdentifier, inspectionId)
    .input("planId", sql.BigInt, planId);
}

async function readHeader(conn: Connection, identity: Identity, lock = false): Promise<Header | undefined> {
  const result = await inspectionRequest(conn, identity).query<Header>(`
    SELECT ui.serial_pump AS serialPump,
           ui.serial_motor AS serialMotor,
           ui.role,
           ui.status,
           ui.result,
           ui.action,
           ui.flags,
           ui.template_version_id AS templateVersionId,
           CAST(ui.work_order_id AS VARCHAR(36)) AS workOrderId,
           wo.wo_no AS woNo,
           ui.round_no AS roundNo,
           p.plan_no AS planNo,
           p.status AS planStatus,
           CAST(ui.inspector_id AS VARCHAR(20)) AS inspectorId,
           COALESCE(u.full_name, u.employee_code, N'ผู้ตรวจ') AS inspectorName,
           CAST(CASE WHEN EXISTS (
             SELECT 1 FROM dbo.unit_inspections later
              WHERE later.plan_id = ui.plan_id
                AND later.serial_pump = ui.serial_pump
                AND later.status <> 'CANCELLED'
                AND later.role = ui.role
                AND (later.cycle_no > ui.cycle_no
                     OR (later.cycle_no = ui.cycle_no AND later.round_no > ui.round_no))
           ) THEN 1 ELSE 0 END AS BIT) AS hasLaterInspection,
           CAST(CASE WHEN EXISTS (
             SELECT 1 FROM dbo.unit_inspections laterQc
              WHERE laterQc.plan_id = ui.plan_id
                AND laterQc.serial_pump = ui.serial_pump
                AND laterQc.status <> 'CANCELLED'
                AND laterQc.role = 'QC'
                AND (laterQc.cycle_no > ui.cycle_no
                     OR (laterQc.cycle_no = ui.cycle_no AND laterQc.round_no > ui.round_no))
           ) THEN 1 ELSE 0 END AS BIT) AS hasLaterQcInspection,
           (
             SELECT TOP (1) CAST(latest.id AS VARCHAR(36))
               FROM dbo.unit_inspections latest
              WHERE latest.plan_id = ui.plan_id
                AND latest.serial_pump = ui.serial_pump
                AND latest.role = ui.role
                AND latest.status = 'COMPLETED'
              ORDER BY latest.cycle_no DESC, latest.round_no DESC, latest.submitted_at DESC
           ) AS latestInspectionId,
           CAST(CASE WHEN EXISTS (
             SELECT 1 FROM dbo.unit_inspections child
              WHERE child.parent_inspection_id = ui.id
                AND child.status IN ('COMPLETED', 'IN_PROGRESS')
           ) THEN 1 ELSE 0 END AS BIT) AS hasChildInspection,
           CAST(CASE WHEN EXISTS (
             SELECT 1 FROM dbo.unit_inspections qa
              WHERE qa.plan_id = ui.plan_id
                AND qa.role = 'QA'
                AND qa.status <> 'CANCELLED'
           ) THEN 1 ELSE 0 END AS BIT) AS hasQaInspection
      FROM dbo.unit_inspections ui ${lock ? "WITH (UPDLOCK, HOLDLOCK)" : ""}
      JOIN dbo.plans p ON p.id = ui.plan_id
      LEFT JOIN dbo.work_orders wo ON wo.id = ui.work_order_id
      LEFT JOIN dbo.users u ON u.id = ui.inspector_id
     WHERE ui.id = @inspectionId AND ui.plan_id = @planId AND ui.role IN ('QC', 'QA')
  `);
  return result.recordset[0];
}

async function readAnswers(conn: Connection, identity: Identity, roundNo: number) {
  const answers = await inspectionRequest(conn, identity).query<AnswerRow>(`
    SELECT CAST(ir.id AS VARCHAR(36)) AS id,
           ir.item_id AS itemId,
           ci.seq,
           ci.title,
           ci.input_type AS inputType,
           ci.is_required AS isRequired,
           ir.status,
           ir.value,
           ir.remark
      FROM dbo.item_results ir
      JOIN dbo.checklist_items ci ON ci.id = ir.item_id
     WHERE ir.unit_inspection_id = @inspectionId
     ORDER BY ci.seq, ci.id
  `);
  const measured = await conn.request().query<{ present: number | null }>(`
    SELECT COL_LENGTH(N'dbo.item_defect_results', N'measured_value') AS present
  `);
  const hasMeasurement = measured.recordset[0]?.present != null;
  // Rework stores repair notes in the findings table too. Those rows document earlier defects
  // and must never appear as current NG selections or be removed by a checklist correction.
  const findings = await inspectionRequest(conn, identity).query<Finding>(`
    SELECT CAST(dr.id AS VARCHAR(36)) AS id,
           CAST(ir.id AS VARCHAR(36)) AS itemResultId,
           dr.item_defect_id AS itemDefectId,
           dr.defect_id AS defectId,
           d.code,
           d.name_th AS nameTh,
           b.part,
           dr.severity,
           dr.disposition_applied AS disposition,
           dr.cause_tag AS causeTag,
           dr.location_note AS locationNote,
           ${hasMeasurement ? "dr.measured_value" : "NULL"} AS measuredValue
      FROM dbo.item_defect_results dr
      JOIN dbo.item_results ir ON ir.id = dr.item_result_id
      JOIN dbo.defects d ON d.id = dr.defect_id
      LEFT JOIN dbo.item_defects b ON b.id = dr.item_defect_id
     WHERE ir.unit_inspection_id = @inspectionId
       ${roundNo > 1 ? "AND dr.fix_note IS NULL AND dr.fix_method_id IS NULL" : ""}
     ORDER BY dr.id
  `);
  return { answers: answers.recordset, findings: findings.recordset, hasMeasurement };
}

async function readAllItemMedia(conn: Connection, identity: Identity) {
  const result = await inspectionRequest(conn, identity).query<{
    id: string;
    itemResultId: string;
    kind: string;
    uri: string;
    findingId: string | null;
    defectId: number | null;
    part: string | null;
  }>(`
    SELECT CAST(m.id AS VARCHAR(36)) AS id,
           CAST(ir.id AS VARCHAR(36)) AS itemResultId,
           m.kind,
           m.storage_key AS uri,
           CAST(m.item_defect_result_id AS VARCHAR(36)) AS findingId,
           m.defect_id AS defectId,
           m.part
      FROM dbo.item_results ir
      JOIN dbo.media m ON m.owner_id = ir.id AND m.owner_type = 'INSPECTION_ITEM'
     WHERE ir.unit_inspection_id = @inspectionId
       AND m.status = 'ACTIVE'
     ORDER BY m.captured_at, m.id
  `);
  return result.recordset;
}

async function readHistory(conn: Connection, identity: Identity) {
  const result = await inspectionRequest(conn, identity)
    .input("entityId", sql.NVarChar(64), identity.inspectionId.toLowerCase())
    .input("action", sql.VarChar(64), CORRECTION_ACTION)
    .query<CorrectionData["history"][number]>(`
      SELECT TOP (30)
             CAST(a.id AS VARCHAR(20)) AS id,
             a.[at],
             COALESCE(JSON_VALUE(a.detail_json, '$.actorName'), a.actor_code, N'—') AS actor,
             details.reason,
             COALESCE(JSON_VALUE(a.detail_json, '$.itemTitle'), N'สรุปผลการตรวจ') AS itemTitle,
             JSON_VALUE(a.detail_json, '$.decision') AS decision
        FROM dbo.audit_logs a
       OUTER APPLY OPENJSON(CASE WHEN ISJSON(a.detail_json) = 1 THEN a.detail_json END)
         WITH (reason NVARCHAR(MAX) '$.reason') details
       WHERE a.entity_type = 'unit_inspections' AND a.entity_id = @entityId AND a.[action] = @action
       ORDER BY a.[at] DESC, a.id DESC
    `);
  return result.recordset;
}

/** Strips volatile `adminEditing` heartbeat metadata so session tracking never triggers false 409 conflicts. */
function stableFlagsForRevision(rawFlags: string | null): Record<string, unknown> {
  const flags = parseUnitFlags(rawFlags);
  const rest = { ...flags };
  delete rest.adminEditing;
  return rest;
}

function revisionOf(header: Header, data: Awaited<ReturnType<typeof readAnswers>>, historyId: string | undefined) {
  const stableHeader = { ...header, flags: stableFlagsForRevision(header.flags) };
  return createHash("sha256").update(JSON.stringify([stableHeader, data, historyId])).digest("hex");
}

function bindingsFor(template: InspectionTemplateData | null, itemId: number) {
  return template?.itemDefects[itemId] ?? [];
}

async function readQcInspectors(
  conn: Connection,
  header: Header,
  planId: number,
): Promise<CorrectionInspectorOption[]> {
  try {
    const res = await conn
      .request()
      .input("planId", sql.BigInt, planId)
      .input("serialPump", sql.NVarChar(64), header.serialPump)
      .input("headerWoId", sql.UniqueIdentifier, header.role === "QC" ? header.workOrderId : null)
      .input("headerInspectorId", sql.BigInt, header.role === "QC" && /^\d+$/.test(header.inspectorId) ? Number(header.inspectorId) : null)
      .query<{
        id: string;
        code: string;
        name: string;
        is_original: boolean;
        is_wo_assignee: boolean;
      }>(`
        DECLARE @qc_inspector_id BIGINT = COALESCE(
          @headerInspectorId,
          (
            SELECT TOP (1) qc_ui.inspector_id
              FROM dbo.unit_inspections qc_ui
             WHERE qc_ui.plan_id = @planId
               AND qc_ui.serial_pump = @serialPump
               AND qc_ui.role = 'QC'
               AND qc_ui.status <> 'CANCELLED'
             ORDER BY qc_ui.cycle_no DESC, qc_ui.round_no DESC
          )
        );
        DECLARE @qc_wo_id UNIQUEIDENTIFIER = COALESCE(
          @headerWoId,
          (
            SELECT TOP (1) qc_ui.work_order_id
              FROM dbo.unit_inspections qc_ui
             WHERE qc_ui.plan_id = @planId
               AND qc_ui.serial_pump = @serialPump
               AND qc_ui.role = 'QC'
               AND qc_ui.work_order_id IS NOT NULL
               AND qc_ui.status <> 'CANCELLED'
             ORDER BY qc_ui.cycle_no DESC, qc_ui.round_no DESC
          ),
          (
            SELECT TOP (1) w.id
              FROM dbo.work_orders w
             WHERE w.plan_id = @planId
               AND w.type = 'QC'
               AND w.status <> 'CANCELLED'
             ORDER BY w.seq DESC
          )
        );

        SELECT CAST(u.id AS VARCHAR(20)) AS id,
               u.employee_code AS code,
               COALESCE(NULLIF(LTRIM(RTRIM(u.full_name)), N''), u.employee_code) AS name,
               CAST(CASE WHEN u.id = @qc_inspector_id THEN 1 ELSE 0 END AS BIT) AS is_original,
               CAST(CASE WHEN EXISTS (
                 SELECT 1 FROM dbo.work_order_assignees wa
                  WHERE wa.work_order_id = @qc_wo_id AND wa.user_id = u.id
               ) THEN 1 ELSE 0 END AS BIT) AS is_wo_assignee
          FROM dbo.users u
         WHERE (
           u.is_active = 1
           AND EXISTS (
             SELECT 1 FROM dbo.user_roles ur
              WHERE ur.user_id = u.id AND ur.role IN ('QC_INSPECTOR', 'QC_HEAD')
           )
         ) OR u.id = @qc_inspector_id
         ORDER BY is_original DESC, is_wo_assignee DESC, name ASC
      `);
    return res.recordset.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      isOriginal: Boolean(r.is_original),
      isWorkOrderAssignee: Boolean(r.is_wo_assignee),
    }));
  } catch {
    return header.inspectorId
      ? [
          {
            id: header.inspectorId,
            code: header.inspectorId,
            name: header.inspectorName,
            isOriginal: true,
            isWorkOrderAssignee: true,
          },
        ]
      : [];
  }
}

export async function loadInspectionCorrection(identity: Identity): Promise<CorrectionData | null> {
  const conn = await getPool();
  const header = await readHeader(conn, identity);
  if (header?.status !== "COMPLETED") return null;
  const [data, itemMedia, history, template, overviewMedia, qcInspectors] = await Promise.all([
    readAnswers(conn, identity, header.roundNo),
    readAllItemMedia(conn, identity),
    readHistory(conn, identity),
    getInspectionStore().getTemplate(identity.planId, header.role, header.templateVersionId),
    readUnitMedia(conn, identity),
    readQcInspectors(conn, header, identity.planId),
  ]);
  const flags = parseUnitFlags(header.flags);
  const adminStatus = resolveUnitAdminStatus(header.flags, {
    hasChildInspection: header.hasChildInspection,
    action: header.action,
  });

  return {
    serialPump: header.serialPump,
    serialMotor: header.serialMotor,
    role: header.role,
    roundNo: header.roundNo,
    planNo: header.planNo,
    planStatus: header.planStatus,
    isReportLocked: header.planStatus === "COMPLETED",
    woNo: header.woNo,
    workOrderId: header.workOrderId,
    inspectorId: header.inspectorId,
    inspectorName: header.inspectorName,
    modelCode: template?.modelCode,
    modelDescription: template?.modelDescription ?? null,
    templateName: template?.template.name,
    templateVersionNo: template?.template.versionNo,
    pressureSpecs: {
      start: template?.pressureStartBar,
      stop: template?.pressureStopBar,
      isConcession: template?.isPressureConcession,
    },
    canEditMeasurements: data.hasMeasurement,
    templateItems: (template?.items ?? []).map((item) => ({
      ...item,
      defectBindings: bindingsFor(template, item.id),
    })),
    overview: {
      result: header.result,
      roundNo: header.roundNo,
      rules: template?.overviewRules,
      ...overviewMedia,
    },
    revision: revisionOf(header, data, history[0]?.id),
    canChangeStatus: canChangeQcCorrectionResult(header),
    canEdit: header.planStatus !== "CANCELLED",
    hasLaterInspection: header.hasLaterInspection,
    latestInspectionId:
      header.hasLaterInspection && header.latestInspectionId !== identity.inspectionId
        ? header.latestInspectionId
        : null,
    currentResult: header.result,
    currentAction: header.action,
    adminStatus,
    qcInspectors,
    history,
    items: data.answers
      .filter((row) => row.inputType !== "DISPLAY")
      .map((row) => {
        const bindings = bindingsFor(template, row.itemId);
        const baseItem = template?.items.find(({ id }) => id === row.itemId) ?? {
          id: row.itemId,
          seq: row.seq,
          title: row.title,
          inputType: row.inputType,
          isRequired: row.isRequired,
          topicCode: null,
          videoRule: "NONE" as const,
        };
        const item = { ...baseItem, defectBindings: bindings };
        const mediaRows = itemMedia.filter((m) => m.itemResultId.toLowerCase() === row.id.toLowerCase());
        const photos = mediaRows
          .filter((m) => m.kind === "PHOTO")
          .map((m) => ({
            id: m.id,
            uri: m.uri,
            timestamp: "",
            defectId: m.defectId ?? undefined,
            part: m.part,
            scope: m.defectId == null ? ("TOPIC" as const) : m.findingId == null ? ("PASS" as const) : undefined,
          }));
        const videos = mediaRows
          .filter((m) => m.kind === "VIDEO")
          .map((m) => ({
            id: m.id,
            uri: m.uri,
            durationSeconds: 0,
            defectId: m.defectId,
            part: m.part,
          }));
        const findings = data.findings
          .filter((finding) => finding.itemResultId.toLowerCase() === row.id.toLowerCase())
          .map((finding) => ({
            ...finding,
            photos: photos.filter((photo) => !photo.scope && matchesDefect(photo, finding)),
          }));
        return {
          ...row,
          item,
          bindings,
          findings,
          naKeys: readPointNaKeys(flags, row.id),
          photos,
          video: videos.find((v) => v.defectId == null) ?? null,
          defectVideos: videos.flatMap((v) =>
            v.defectId != null
              ? [
                  {
                    id: v.id,
                    uri: v.uri,
                    durationSeconds: 0,
                    defectId: v.defectId,
                    part: v.part,
                    itemDefectId: bindings.find(
                      (b) => b.defectId === v.defectId && (b.part ?? "") === (v.part ?? ""),
                    )?.itemDefectId,
                  },
                ]
              : [],
          ),
        };
      }),
  };
}

function readPointNaKeys(flags: Record<string, unknown>, itemResultId: string): string[] | undefined {
  const direct = flags[`correctionNa:${itemResultId}`] ?? flags[`correctionNa:${itemResultId.toLowerCase()}`];
  return Array.isArray(direct) ? direct.filter((key): key is string => typeof key === "string").sort() : undefined;
}

export async function loadCorrectionEvidence(identity: Identity, itemResultId: string): Promise<ItemAnswer | null> {
  const conn = await getPool();
  const header = await readHeader(conn, identity);
  if (header?.status !== "COMPLETED") return null;
  const result = await inspectionRequest(conn, identity)
    .input("itemResultId", sql.UniqueIdentifier, itemResultId)
    .query<{ id: string; kind: string; uri: string; findingId: string | null; defectId: number | null; part: string | null }>(`
      SELECT CAST(m.id AS VARCHAR(36)) AS id, m.kind, m.storage_key AS uri,
             CAST(m.item_defect_result_id AS VARCHAR(36)) AS findingId, m.defect_id AS defectId, m.part
        FROM dbo.item_results ir
        JOIN dbo.media m ON m.owner_id = ir.id AND m.owner_type = 'INSPECTION_ITEM'
       WHERE ir.id = @itemResultId AND ir.unit_inspection_id = @inspectionId AND m.status = 'ACTIVE'
       ORDER BY m.captured_at, m.id
    `);
  const photos = result.recordset
    .filter((media) => media.kind === "PHOTO")
    .map((media) => ({
      id: media.id,
      uri: media.uri,
      timestamp: "",
      defectId: media.defectId ?? undefined,
      part: media.part,
      scope: media.defectId == null ? ("TOPIC" as const) : media.findingId == null ? ("PASS" as const) : undefined,
    }));
  const videos = result.recordset
    .filter((media) => media.kind === "VIDEO")
    .map((media) => ({ uri: media.uri, durationSeconds: 0, defectId: media.defectId, part: media.part }));
  return {
    photos,
    video: videos.find((video) => video.defectId == null),
    defectVideos: videos.flatMap((video) => (video.defectId != null ? [{ ...video, defectId: video.defectId }] : [])),
  };
}

async function readUnitMedia(conn: Connection, identity: Identity) {
  const result = await inspectionRequest(conn, identity).query<{
    id: string;
    kind: string;
    slot: UnitWalkaroundPhoto["slot"] | null;
    caption: string | null;
    uri: string;
    capturedAt: Date;
  }>(`
    SELECT CAST(id AS VARCHAR(36)) AS id,
           kind,
           CASE WHEN COL_LENGTH(N'dbo.media', N'photo_slot') IS NOT NULL THEN photo_slot ELSE NULL END AS slot,
           CASE WHEN COL_LENGTH(N'dbo.media', N'caption') IS NOT NULL THEN caption ELSE NULL END AS caption,
           storage_key AS uri,
           captured_at AS capturedAt
      FROM dbo.media
     WHERE owner_type = 'UNIT_INSPECTION'
       AND owner_id = @inspectionId
       AND status = 'ACTIVE'
       AND DATALENGTH(storage_key) > 0
     ORDER BY captured_at ASC, id ASC
  `);
  const unitPhotos: UnitWalkaroundPhoto[] = result.recordset.flatMap((r) =>
    r.kind === "PHOTO" && r.slot
      ? [
          {
            id: r.id,
            slot: r.slot,
            label: r.caption ?? UNIT_PHOTO_SLOT_LABELS[r.slot] ?? r.slot,
            uri: r.uri,
            timestamp: r.capturedAt instanceof Date ? r.capturedAt.toISOString() : "",
          },
        ]
      : [],
  );
  const videoRow = result.recordset.find((r) => r.kind === "VIDEO");
  const overviewVideo: InspectionVideo | null = videoRow
    ? { id: videoRow.id, uri: videoRow.uri, durationSeconds: 0 }
    : null;
  return {
    photoSlots: unitPhotos.map((p) => p.slot),
    hasVideo: Boolean(videoRow),
    unitPhotos,
    overviewVideo,
  };
}

/**
 * Marks a completed unit inspection as actively being edited by Admin (`กำลังแก้ไขโดย Admin`),
 * so Reports, QA Queue, and Plan details immediately display Phase 1 status and hold off approvals.
 */
export async function beginAdminCorrectionSession(
  identity: Identity,
  actor: Actor,
): Promise<{ status: 200 | 404 | 409; message: string }> {
  const pool = await getPool();
  const header = await readHeader(pool, identity);
  if (header?.status !== "COMPLETED") return rejected(404, NOT_FOUND);
  if (header.planStatus === "CANCELLED") {
    return rejected(409, "แผนนี้ถูกยกเลิกแล้ว ไม่สามารถแก้ไขเช็กลิสต์ได้");
  }
  const flags = parseUnitFlags(header.flags);
  const prevEditing =
    flags.adminEditing && typeof flags.adminEditing === "object" && !Array.isArray(flags.adminEditing)
      ? (flags.adminEditing as Record<string, unknown>)
      : null;
  const nowIso = new Date().toISOString();
  const nextFlags = {
    ...flags,
    adminEditing: {
      actorId: actor.id,
      actorName: actor.name,
      startedAt: typeof prevEditing?.startedAt === "string" ? prevEditing.startedAt : nowIso,
      updatedAt: nowIso,
    },
  };
  await inspectionRequest(pool, identity)
    .input("flags", sql.NVarChar(sql.MAX), JSON.stringify(nextFlags))
    .input("actor", sql.BigInt, Number(actor.id))
    .query(`
      UPDATE dbo.unit_inspections
         SET flags = @flags,
             updated_at = SYSUTCDATETIME(),
             updated_by = @actor
       WHERE id = @inspectionId AND plan_id = @planId
    `);
  return { status: 200, message: "เริ่มสถานะกำลังแก้ไขโดย Admin" };
}

/**
 * Clears `flags.adminEditing` when Admin exits or cancels editing without submitting changes.
 */
export async function cancelAdminCorrectionSession(
  identity: Identity,
  actor: Actor,
): Promise<{ status: 200 | 404; message: string }> {
  const pool = await getPool();
  const header = await readHeader(pool, identity);
  if (header?.status !== "COMPLETED") return rejected(404, NOT_FOUND);
  const flags = parseUnitFlags(header.flags);
  if (!("adminEditing" in flags)) {
    return { status: 200, message: "ยกเลิกสถานะกำลังแก้ไขแล้ว" };
  }
  const nextFlags = { ...flags };
  delete nextFlags.adminEditing;
  const serialized = Object.keys(nextFlags).length > 0 ? JSON.stringify(nextFlags) : null;
  await inspectionRequest(pool, identity)
    .input("flags", sql.NVarChar(sql.MAX), serialized)
    .input("actor", sql.BigInt, Number(actor.id))
    .query(`
      UPDATE dbo.unit_inspections
         SET flags = @flags,
             updated_at = SYSUTCDATETIME(),
             updated_by = @actor
       WHERE id = @inspectionId AND plan_id = @planId
    `);
  return { status: 200, message: "ยกเลิกสถานะกำลังแก้ไขแล้ว" };
}

/**
 * Resolves the target QC work order and chosen QC inspector when Admin orders a Rework.
 */
async function resolveReworkRouting(
  tx: sql.Transaction,
  header: Header,
  planId: number,
  requestedInspectorId: string | null | undefined,
): Promise<{
  qcWorkOrderId: string | null;
  qcWoNo: string | null;
  assignedInspectorId: string;
  assignedInspectorName: string;
}> {
  const res = await tx
    .request()
    .input("planId", sql.BigInt, planId)
    .input("serialPump", sql.NVarChar(64), header.serialPump)
    .input("headerWoId", sql.UniqueIdentifier, header.role === "QC" ? header.workOrderId : null)
    .input(
      "requestedInspector",
      sql.BigInt,
      requestedInspectorId && /^\d+$/.test(requestedInspectorId) ? Number(requestedInspectorId) : null,
    )
    .input(
      "fallbackInspector",
      sql.BigInt,
      /^\d+$/.test(header.inspectorId) ? Number(header.inspectorId) : null,
    )
    .query<{
      qc_wo_id: string | null;
      qc_wo_no: string | null;
      inspector_id: string | null;
      inspector_name: string | null;
    }>(`
      DECLARE @wo_id UNIQUEIDENTIFIER = COALESCE(
        @headerWoId,
        (
          SELECT TOP (1) qc_ui.work_order_id
            FROM dbo.unit_inspections qc_ui
           WHERE qc_ui.plan_id = @planId
             AND qc_ui.serial_pump = @serialPump
             AND qc_ui.role = 'QC'
             AND qc_ui.work_order_id IS NOT NULL
             AND qc_ui.status <> 'CANCELLED'
           ORDER BY qc_ui.cycle_no DESC, qc_ui.round_no DESC
        ),
        (
          SELECT TOP (1) w.id
            FROM dbo.work_orders w
           WHERE w.plan_id = @planId
             AND w.type = 'QC'
             AND w.status <> 'CANCELLED'
           ORDER BY w.seq DESC
        )
      );

      DECLARE @chosen_id BIGINT = COALESCE(
        (SELECT u.id FROM dbo.users u WHERE u.id = @requestedInspector AND u.is_active = 1),
        (
          SELECT TOP (1) qc_ui.inspector_id
            FROM dbo.unit_inspections qc_ui
           WHERE qc_ui.plan_id = @planId
             AND qc_ui.serial_pump = @serialPump
             AND qc_ui.role = 'QC'
             AND qc_ui.status <> 'CANCELLED'
           ORDER BY qc_ui.cycle_no DESC, qc_ui.round_no DESC
        ),
        (
          SELECT TOP (1) wa.user_id
            FROM dbo.work_order_assignees wa
           WHERE wa.work_order_id = @wo_id
           ORDER BY wa.slot ASC
        ),
        @fallbackInspector
      );

      SELECT CAST(@wo_id AS VARCHAR(36)) AS qc_wo_id,
             (SELECT wo_no FROM dbo.work_orders WHERE id = @wo_id) AS qc_wo_no,
             CAST(@chosen_id AS VARCHAR(20)) AS inspector_id,
             COALESCE(
               (SELECT COALESCE(NULLIF(LTRIM(RTRIM(full_name)), N''), employee_code) FROM dbo.users WHERE id = @chosen_id),
               N'ผู้ตรวจ QC'
             ) AS inspector_name
    `);

  const row = res.recordset[0];
  return {
    qcWorkOrderId: row?.qc_wo_id ? String(row.qc_wo_id) : header.workOrderId,
    qcWoNo: row?.qc_wo_no ? String(row.qc_wo_no) : header.woNo,
    assignedInspectorId: row?.inspector_id ? String(row.inspector_id) : header.inspectorId,
    assignedInspectorName: row?.inspector_name ? String(row.inspector_name) : header.inspectorName,
  };
}

/**
 * Synchronizes `dbo.work_orders` and `dbo.plans` after an Admin final decision:
 * - On REWORK: reopens the target QC work order to IN_PROGRESS and pulls the plan back to QC_IN_PROGRESS
 *   (recording `previousPlanStatus` so QA/Report approval is blocked until QC finishes Rework).
 * - On PASS / CONCESSION / REJECT: recalculates QC work order completion, and if the plan was COMPLETED
 *   (locked report), automatically unlocks it to REPORT_REVIEW with an audit trail entry.
 */
async function syncWorkOrderAndPlanAfterAdminDecision(
  tx: sql.Transaction,
  params: {
    planId: number;
    header: Header;
    decision: AdminDecisionKind;
    reason: string;
    actor: Actor;
    qcWorkOrderId: string | null;
    assignedInspectorName?: string | null;
  },
): Promise<{ nextPlanStatus: string; reopenedFromCompleted: boolean }> {
  const { planId, header, decision, reason, actor, qcWorkOrderId, assignedInspectorName } = params;
  const actorNum = Number(actor.id);
  const fromStatus = header.planStatus;
  let nextPlanStatus = fromStatus;
  let reopenedFromCompleted = false;

  if (decision === "REWORK") {
    if (qcWorkOrderId) {
      await tx
        .request()
        .input("woId", sql.UniqueIdentifier, qcWorkOrderId)
        .input("actor", sql.BigInt, actorNum)
        .query(`
          UPDATE dbo.work_orders
             SET status = 'IN_PROGRESS',
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @actor
           WHERE id = @woId
             AND status IN ('SUBMITTED', 'CLOSED', 'RETURNED')
        `);
    }

    if (
      ["QC_REVIEW", "QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW", "COMPLETED"].includes(fromStatus)
    ) {
      nextPlanStatus = "QC_IN_PROGRESS";
      reopenedFromCompleted = fromStatus === "COMPLETED";
      const assigneeNote = assignedInspectorName ? ` (มอบหมาย ${assignedInspectorName})` : "";
      const historyReason = `${
        reopenedFromCompleted ? "ปลดล็อกรายงานอัตโนมัติ · " : ""
      }Admin (${actor.name}) สั่งตรวจซ้ำ Rework เครื่อง ${header.serialPump}${assigneeNote}: ${reason}`.slice(
        0,
        400,
      );

      await tx
        .request()
        .input("planId", sql.BigInt, planId)
        .input("fromStatus", sql.VarChar(16), fromStatus)
        .input("toStatus", sql.VarChar(16), nextPlanStatus)
        .input("actor", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), historyReason)
        .query(`
          UPDATE dbo.plans
             SET status = @toStatus,
                 qa_confirmed_by = CASE WHEN status = 'COMPLETED' THEN NULL ELSE qa_confirmed_by END,
                 qa_confirmed_at = CASE WHEN status = 'COMPLETED' THEN NULL ELSE qa_confirmed_at END,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @actor
           WHERE id = @planId;

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, @fromStatus, @toStatus, @actor, @reason);
        `);
    }
  } else {
    if (header.workOrderId && header.role === "QC") {
      await tx
        .request()
        .input("workOrderId", sql.UniqueIdentifier, header.workOrderId)
        .input("actor", sql.BigInt, actorNum)
        .query(`
          UPDATE w
             SET status = nextStatus.status,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @actor
            FROM dbo.work_orders w
            CROSS APPLY (
              VALUES (
                CASE
                  WHEN w.qty_done >= w.qty_need AND ${qcAssignmentsMetSql("w.id")} AND NOT EXISTS (
                    SELECT 1 FROM dbo.unit_inspections ui
                     WHERE ui.work_order_id = w.id
                       AND ui.status = 'COMPLETED'
                       AND ui.result = 'NOT_PASSED'
                       AND ui.action = 'REWORK'
                       AND NOT EXISTS (
                         SELECT 1 FROM dbo.unit_inspections child
                          WHERE child.parent_inspection_id = ui.id
                            AND child.status IN ('COMPLETED', 'IN_PROGRESS')
                       )
                  ) THEN 'SUBMITTED'
                  ELSE 'IN_PROGRESS'
                END
              )
            ) nextStatus(status)
           WHERE w.id = @workOrderId
             AND w.type = 'QC'
             AND w.status IN ('SUBMITTED', 'IN_PROGRESS')
             AND w.status <> nextStatus.status;
        `);
    }

    if (fromStatus === "COMPLETED") {
      nextPlanStatus = "REPORT_REVIEW";
      reopenedFromCompleted = true;
      const historyReason = `ปลดล็อกรายงานอัตโนมัติ · Admin (${actor.name}) แก้ไขผลตรวจเครื่อง ${header.serialPump} (${ADMIN_DECISION_LABELS[decision]}): ${reason}`.slice(
        0,
        400,
      );

      await tx
        .request()
        .input("planId", sql.BigInt, planId)
        .input("actor", sql.BigInt, actorNum)
        .input("reason", sql.NVarChar(400), historyReason)
        .query(`
          UPDATE dbo.plans
             SET status = 'REPORT_REVIEW',
                 qa_confirmed_by = NULL,
                 qa_confirmed_at = NULL,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @actor
           WHERE id = @planId AND status = 'COMPLETED';

          INSERT INTO dbo.plan_status_history (plan_id, from_status, to_status, by_user_id, reason)
          VALUES (@planId, 'COMPLETED', 'REPORT_REVIEW', @actor, @reason);
        `);
    }
  }

  return { nextPlanStatus, reopenedFromCompleted };
}

function inferImageMime(uri: string): string {
  const lower = uri.slice(0, 32).toLowerCase();
  if (lower.startsWith("data:image/png")) return "image/png";
  if (lower.startsWith("data:image/webp")) return "image/webp";
  return "image/jpeg";
}

function base64BytesLength(dataUri: string): number {
  const comma = dataUri.indexOf(",");
  if (comma < 0) return 0;
  try {
    return Buffer.from(dataUri.slice(comma + 1), "base64").length;
  } catch {
    return 0;
  }
}

/**
 * Full-flow atomic Admin Checklist Correction + Final Decision engine (`submit_flow`).
 */
export async function submitAdminCorrectionFlow(
  identity: Identity,
  input: AdminFlowSubmitInput,
  actor: Actor,
  context: AuditContext,
): Promise<{
  status: 200 | 404 | 409 | 422;
  message: string;
  nextPlanStatus?: string;
  reworkOpened?: boolean;
  assignedInspectorName?: string | null;
  qcWoNo?: string | null;
}> {
  const pool = await getPool();
  const original = await readHeader(pool, identity);
  if (original?.status !== "COMPLETED") return rejected(404, NOT_FOUND);
  const template = await getInspectionStore().getTemplate(
    identity.planId,
    original.role,
    original.templateVersionId,
  );

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    if (original.workOrderId) {
      await tx
        .request()
        .input("workOrderId", sql.UniqueIdentifier, original.workOrderId)
        .query("SELECT id FROM dbo.work_orders WITH (UPDLOCK, HOLDLOCK) WHERE id = @workOrderId");
    }
    await inspectionRequest(tx, identity).query(
      "SELECT id FROM dbo.plans WITH (UPDLOCK, HOLDLOCK) WHERE id = @planId",
    );

    const header = await readHeader(tx, identity, true);
    if (header?.status !== "COMPLETED") {
      await tx.rollback();
      return rejected(404, NOT_FOUND);
    }
    if (header.planStatus === "CANCELLED") {
      await tx.rollback();
      return rejected(409, "แผนนี้ถูกยกเลิกแล้ว ไม่สามารถแก้ไขเช็กลิสต์ได้");
    }

    const data = await readAnswers(tx, identity, header.roundNo);
    const history = await readHistory(tx, identity);
    if (
      original.templateVersionId !== header.templateVersionId ||
      original.workOrderId !== header.workOrderId ||
      revisionOf(header, data, history[0]?.id) !== input.revision
    ) {
      await tx.rollback();
      return rejected(409, STALE);
    }

    const mappedDecision = decisionToUnitOutcome(input.decision);
    const currentDecision = outcomeToAdminDecision(header.result, header.action);
    const changesOutcome =
      mappedDecision.result !== header.result || mappedDecision.action !== header.action;

    if (changesOutcome && !canChangeQcCorrectionResult(header)) {
      await tx.rollback();
      return rejected(
        409,
        "รอบตรวจนี้มีรอบตรวจใหม่กว่าทับแล้ว กรุณาแก้ไขผลการตัดสินใจที่รอบตรวจล่าสุดของ Serial นี้",
      );
    }

    const flags = parseUnitFlags(header.flags);
    delete flags.adminEditing;

    const changedTitles: string[] = [];
    const beforeItemsSummary: Record<string, unknown>[] = [];
    const afterItemsSummary: Record<string, unknown>[] = [];

    for (const submitted of input.items) {
      const savedRow = data.answers.find(
        (a) => a.id.toLowerCase() === submitted.itemResultId.toLowerCase(),
      );
      if (!savedRow || savedRow.inputType === "DISPLAY") continue;

      const bindings = bindingsFor(template, savedRow.itemId);
      const currentFindings = data.findings.filter(
        (f) => f.itemResultId.toLowerCase() === savedRow.id.toLowerCase(),
      );
      const allowedNaKeys = bindings.map(defectRowKey);
      const originalNaKeys =
        readPointNaKeys(flags, savedRow.id) ??
        (savedRow.status === "NA" ? [...allowedNaKeys].sort() : []);
      const nextNaKeys = submitted.naKeys ?? originalNaKeys;
      const changedNaKeys = JSON.stringify(nextNaKeys) !== JSON.stringify(originalNaKeys);

      if (submitted.status !== "NA" && savedRow.inputType === "NUMBER" && submitted.value) {
        if (!Number.isFinite(Number(submitted.value))) {
          await tx.rollback();
          return rejected(422, `หัวข้อที่ ${savedRow.seq}: กรุณากรอกค่าที่เป็นตัวเลข`);
        }
      }

      const activeSubmittedDefects = submitted.status === "FAIL" ? submitted.defects : [];
      if (
        submitted.naKeys &&
        bindings.some(
          (binding, idx) =>
            nextNaKeys.includes(defectRowKey(binding, idx)) &&
            activeSubmittedDefects.some(
              (df) =>
                (df.itemDefectId != null && binding.itemDefectId === df.itemDefectId) ||
                df.defectId === binding.defectId,
            ),
        )
      ) {
        await tx.rollback();
        return rejected(422, `หัวข้อที่ ${savedRow.seq}: จุดตรวจเดียวกันเลือก NG และ N/A พร้อมกันไม่ได้`);
      }

      // Resolve defect metadata from template bindings or dbo.defects
      const resolvedDefects: SelectedDefect[] = [];
      for (const df of activeSubmittedDefects) {
        const matchedBinding =
          (df.itemDefectId != null
            ? bindings.find((b) => b.itemDefectId === df.itemDefectId)
            : undefined) ?? bindings.find((b) => b.defectId === df.defectId);

        if (matchedBinding) {
          resolvedDefects.push({
            ...matchedBinding,
            measuredValue: df.measuredValue ?? null,
            locationNote: df.locationNote ?? matchedBinding.locationNote ?? null,
            causeTag: df.causeTag ?? matchedBinding.causeTag ?? null,
          });
        } else {
          const standard = COMMON_STANDARD_DEFECTS.find((s) => s.defectId === df.defectId);
          const dbDef = await tx
            .request()
            .input("defId", sql.Int, df.defectId)
            .query<{ id: number; code: string; nameTh: string }>(
              "SELECT id, code, name_th AS nameTh FROM dbo.defects WHERE id = @defId",
            );
          const defRow = dbDef.recordset[0];
          if (defRow) {
            resolvedDefects.push({
              defectId: defRow.id,
              itemDefectId: null,
              code: defRow.code,
              nameTh: defRow.nameTh,
              part: null,
              severity: standard?.severity ?? "MAJOR",
              disposition: standard?.disposition ?? "REWORK",
              measuredValue: df.measuredValue ?? null,
              locationNote: df.locationNote ?? null,
              causeTag: df.causeTag ?? null,
            });
          }
        }
      }

      const beforeTopicSnap = {
        status: savedRow.status,
        value: savedRow.value ?? null,
        remark: savedRow.remark ?? null,
        naKeys: originalNaKeys,
        defects: currentFindings.map((f) => ({
          itemDefectId: f.itemDefectId ?? null,
          defectId: f.defectId,
          measuredValue: f.measuredValue ?? null,
        })),
      };
      const afterTopicSnap = {
        status: submitted.status,
        value: submitted.value ?? null,
        remark: submitted.remark ?? null,
        naKeys: nextNaKeys,
        defects: resolvedDefects.map((f) => ({
          itemDefectId: f.itemDefectId ?? null,
          defectId: f.defectId,
          measuredValue: f.measuredValue ?? null,
        })),
      };

      const hasNewPhotos = Boolean(
        submitted.photos?.some((p) => p.uri.startsWith("data:image/")),
      );
      const hasNewVideo = Boolean(
        (submitted.video && submitted.video.uri.startsWith("data:video/")) ||
          submitted.defectVideos?.some((dv) => dv.uri.startsWith("data:video/")),
      );
      const topicChanged =
        JSON.stringify(beforeTopicSnap) !== JSON.stringify(afterTopicSnap) ||
        hasNewPhotos ||
        hasNewVideo;

      if (!topicChanged) continue;

      if (
        (submitted.status !== savedRow.status ||
          JSON.stringify(beforeTopicSnap.defects) !== JSON.stringify(afterTopicSnap.defects) ||
          changedNaKeys) &&
        !canChangeQcCorrectionResult(header)
      ) {
        await tx.rollback();
        return rejected(
          409,
          "รอบตรวจนี้มีรอบตรวจใหม่กว่าทับแล้ว จึงแก้ได้เฉพาะค่าที่กรอกและหมายเหตุ",
        );
      }

      changedTitles.push(`${savedRow.seq}. ${savedRow.title}`);
      beforeItemsSummary.push({ seq: savedRow.seq, title: savedRow.title, ...beforeTopicSnap });
      afterItemsSummary.push({ seq: savedRow.seq, title: savedRow.title, ...afterTopicSnap });

      if (changedNaKeys) {
        flags[`correctionNa:${savedRow.id}`] = nextNaKeys;
      }

      await tx
        .request()
        .input("id", sql.UniqueIdentifier, savedRow.id)
        .input("actor", sql.BigInt, Number(actor.id))
        .input("status", sql.VarChar(10), submitted.status)
        .input("value", sql.NVarChar(500), submitted.value ?? null)
        .input("remark", sql.NVarChar(500), submitted.remark ?? null)
        .query(`
          UPDATE dbo.item_results
             SET status = @status,
                 value = @value,
                 remark = @remark,
                 updated_at = SYSUTCDATETIME(),
                 updated_by = @actor
           WHERE id = @id
        `);

      // Detach finding links on existing active media before replacing current findings
      // (preserving rework repair-note rows where fix_note / fix_method_id is present).
      await tx
        .request()
        .input("itemResultId", sql.UniqueIdentifier, savedRow.id)
        .query(`
          UPDATE m
             SET m.item_defect_result_id = NULL
            FROM dbo.media m
            JOIN dbo.item_defect_results dr ON dr.id = m.item_defect_result_id
           WHERE dr.item_result_id = @itemResultId
             ${header.roundNo > 1 ? "AND dr.fix_note IS NULL AND dr.fix_method_id IS NULL" : ""};

          DELETE FROM dbo.item_defect_results
           WHERE item_result_id = @itemResultId
             ${header.roundNo > 1 ? "AND fix_note IS NULL AND fix_method_id IS NULL" : ""};
        `);

      const insertedFindings: { finding: SelectedDefect; id: string }[] = [];
      for (const finding of resolvedDefects) {
        const insertReq = tx
          .request()
          .input("item", sql.UniqueIdentifier, savedRow.id)
          .input("actor", sql.BigInt, Number(actor.id))
          .input("binding", sql.Int, finding.itemDefectId ?? null)
          .input("defect", sql.Int, finding.defectId)
          .input("disposition", sql.VarChar(10), finding.disposition)
          .input("severity", sql.VarChar(8), finding.severity)
          .input("cause", sql.VarChar(16), finding.causeTag ?? null)
          .input("locationNote", sql.NVarChar(200), finding.locationNote ?? null);

        const inserted = data.hasMeasurement
          ? await insertReq
              .input("value", sql.NVarChar(100), finding.measuredValue ?? null)
              .query<{ id: string }>(`
                INSERT INTO dbo.item_defect_results (
                  item_result_id, item_defect_id, defect_id, disposition_applied,
                  severity, cause_tag, location_note, measured_value, created_by, updated_by
                )
                OUTPUT CAST(INSERTED.id AS VARCHAR(36)) AS id
                VALUES (
                  @item, @binding, @defect, @disposition,
                  @severity, @cause, @locationNote, @value, @actor, @actor
                )
              `)
          : await insertReq.query<{ id: string }>(`
              INSERT INTO dbo.item_defect_results (
                item_result_id, item_defect_id, defect_id, disposition_applied,
                severity, cause_tag, location_note, created_by, updated_by
              )
              OUTPUT CAST(INSERTED.id AS VARCHAR(36)) AS id
              VALUES (
                @item, @binding, @defect, @disposition,
                @severity, @cause, @locationNote, @actor, @actor
              )
            `);
        insertedFindings.push({ finding, id: inserted.recordset[0].id });
      }

      // Persist newly uploaded / captured photos for this topic
      if (submitted.photos) {
        const keptMediaIds = new Set(
          submitted.photos.filter((p) => !p.uri.startsWith("data:")).map((p) => p.uri.toLowerCase()),
        );
        const existingItemPhotos = await tx
          .request()
          .input("ownerId", sql.UniqueIdentifier, savedRow.id)
          .query<{ id: string }>(`
            SELECT CAST(id AS VARCHAR(36)) AS id
              FROM dbo.media
             WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @ownerId AND kind = 'PHOTO' AND status = 'ACTIVE'
          `);
        for (const row of existingItemPhotos.recordset) {
          if (!keptMediaIds.has(row.id.toLowerCase())) {
            await tx
              .request()
              .input("mediaId", sql.UniqueIdentifier, row.id)
              .input("actor", sql.BigInt, Number(actor.id))
              .query(`
                UPDATE dbo.media
                   SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
                 WHERE id = @mediaId
              `);
          }
        }
        for (const ph of submitted.photos) {
          if (!ph.uri.startsWith("data:image/")) continue;
          const matchedFindingId =
            ph.defectId != null && ph.scope !== "PASS"
              ? insertedFindings.find(
                  ({ finding }) =>
                    finding.defectId === ph.defectId && (finding.part ?? "") === (ph.part ?? ""),
                )?.id ?? null
              : null;
          await tx
            .request()
            .input("ownerId", sql.UniqueIdentifier, savedRow.id)
            .input("uri", sql.NVarChar(sql.MAX), ph.uri)
            .input("mime", sql.VarChar(64), inferImageMime(ph.uri))
            .input("bytes", sql.BigInt, base64BytesLength(ph.uri))
            .input("defectId", sql.Int, ph.defectId ?? null)
            .input("part", sql.NVarChar(100), ph.part ?? null)
            .input("findingId", sql.UniqueIdentifier, matchedFindingId)
            .input("actor", sql.BigInt, Number(actor.id))
            .query(`
              INSERT INTO dbo.media (
                owner_type, owner_id, kind, storage_key, mime, bytes,
                defect_id, part, item_defect_result_id, capture_mode, created_by, updated_by
              )
              VALUES (
                'INSPECTION_ITEM', @ownerId, 'PHOTO', @uri, @mime, @bytes,
                @defectId, @part, @findingId, 'FILE_UPLOAD', @actor, @actor
              )
            `);
        }
      }

      // Persist newly uploaded / captured topic video
      if (submitted.video && submitted.video.uri.startsWith("data:video/")) {
        await tx
          .request()
          .input("ownerId", sql.UniqueIdentifier, savedRow.id)
          .input("uri", sql.NVarChar(sql.MAX), submitted.video.uri)
          .input(
            "mime",
            sql.VarChar(64),
            submitted.video.uri.startsWith("data:video/mp4") ? "video/mp4" : "video/webm",
          )
          .input("bytes", sql.BigInt, base64BytesLength(submitted.video.uri))
          .input("actor", sql.BigInt, Number(actor.id))
          .query(`
            UPDATE dbo.media
               SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
             WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @ownerId
               AND kind = 'VIDEO' AND defect_id IS NULL AND status = 'ACTIVE';

            INSERT INTO dbo.media (
              owner_type, owner_id, kind, storage_key, mime, bytes, created_by, updated_by
            )
            VALUES (
              'INSPECTION_ITEM', @ownerId, 'VIDEO', @uri, @mime, @bytes, @actor, @actor
            );
          `);
      }

      if (submitted.defectVideos) {
        for (const dv of submitted.defectVideos) {
          if (!dv.uri.startsWith("data:video/")) continue;
          const findingId =
            insertedFindings.find(
              ({ finding }) =>
                finding.defectId === dv.defectId && (finding.part ?? "") === (dv.part ?? ""),
            )?.id ?? null;
          await tx
            .request()
            .input("ownerId", sql.UniqueIdentifier, savedRow.id)
            .input("uri", sql.NVarChar(sql.MAX), dv.uri)
            .input(
              "mime",
              sql.VarChar(64),
              dv.uri.startsWith("data:video/mp4") ? "video/mp4" : "video/webm",
            )
            .input("bytes", sql.BigInt, base64BytesLength(dv.uri))
            .input("defectId", sql.Int, dv.defectId)
            .input("part", sql.NVarChar(100), dv.part ?? null)
            .input("findingId", sql.UniqueIdentifier, findingId)
            .input("actor", sql.BigInt, Number(actor.id))
            .query(`
              UPDATE dbo.media
                 SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
               WHERE owner_type = 'INSPECTION_ITEM' AND owner_id = @ownerId
                 AND kind = 'VIDEO' AND defect_id = @defectId
                 AND ISNULL(part, '') = ISNULL(@part, '') AND status = 'ACTIVE';

              INSERT INTO dbo.media (
                owner_type, owner_id, kind, storage_key, mime, bytes,
                defect_id, part, item_defect_result_id, created_by, updated_by
              )
              VALUES (
                'INSPECTION_ITEM', @ownerId, 'VIDEO', @uri, @mime, @bytes,
                @defectId, @part, @findingId, @actor, @actor
              );
            `);
        }
      }
    }

    // Persist newly uploaded / captured unit walkaround photos
    let unitPhotosChanged = false;
    for (const up of input.unitPhotos) {
      if (!up.uri.startsWith("data:image/")) continue;
      unitPhotosChanged = true;
      await tx
        .request()
        .input("ownerId", sql.UniqueIdentifier, identity.inspectionId)
        .input("slot", sql.VarChar(32), up.slot)
        .input("caption", sql.NVarChar(200), up.label || UNIT_PHOTO_SLOT_LABELS[up.slot])
        .input("uri", sql.NVarChar(sql.MAX), up.uri)
        .input("mime", sql.VarChar(64), inferImageMime(up.uri))
        .input("bytes", sql.BigInt, base64BytesLength(up.uri))
        .input("actor", sql.BigInt, Number(actor.id))
        .query(`
          UPDATE dbo.media
             SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
           WHERE owner_type = 'UNIT_INSPECTION' AND owner_id = @ownerId
             AND kind = 'PHOTO' AND ISNULL(photo_slot, '') = @slot AND status = 'ACTIVE';

          INSERT INTO dbo.media (
            owner_type, owner_id, kind, storage_key, mime, bytes,
            photo_slot, caption, capture_mode, created_by, updated_by
          )
          VALUES (
            'UNIT_INSPECTION', @ownerId, 'PHOTO', @uri, @mime, @bytes,
            @slot, @caption, 'FILE_UPLOAD', @actor, @actor
          );
        `);
    }

    if (input.overviewVideo && input.overviewVideo.uri.startsWith("data:video/")) {
      unitPhotosChanged = true;
      await tx
        .request()
        .input("ownerId", sql.UniqueIdentifier, identity.inspectionId)
        .input("uri", sql.NVarChar(sql.MAX), input.overviewVideo.uri)
        .input(
          "mime",
          sql.VarChar(64),
          input.overviewVideo.uri.startsWith("data:video/mp4") ? "video/mp4" : "video/webm",
        )
        .input("bytes", sql.BigInt, base64BytesLength(input.overviewVideo.uri))
        .input("actor", sql.BigInt, Number(actor.id))
        .query(`
          UPDATE dbo.media
             SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
           WHERE owner_type = 'UNIT_INSPECTION' AND owner_id = @ownerId
             AND kind = 'VIDEO' AND status = 'ACTIVE';

          INSERT INTO dbo.media (
            owner_type, owner_id, kind, storage_key, mime, bytes, created_by, updated_by
          )
          VALUES (
            'UNIT_INSPECTION', @ownerId, 'VIDEO', @uri, @mime, @bytes, @actor, @actor
          );
        `);
    }

    // Even if checklist answers weren't changed, Admin may explicitly issue a Rework or override decision!
    const existingAdminOrder = flags.adminOrder as AdminOrderFlag | undefined;
    const routingChanged =
      input.decision === "REWORK" &&
      input.assignedInspectorId &&
      existingAdminOrder?.assignedInspectorId !== input.assignedInspectorId;

    if (
      changedTitles.length === 0 &&
      !unitPhotosChanged &&
      !changesOutcome &&
      !(input.decision === "REWORK" && existingAdminOrder?.kind !== "REWORK") &&
      !routingChanged
    ) {
      await tx.rollback();
      return rejected(422, "ยังไม่มีข้อมูลหรือผลการตัดสินใจที่เปลี่ยนแปลง");
    }

    // Resolve QC routing if Admin ordered REWORK
    let reworkRouting: Awaited<ReturnType<typeof resolveReworkRouting>> | null = null;
    if (input.decision === "REWORK") {
      reworkRouting = await resolveReworkRouting(
        tx,
        header,
        identity.planId,
        input.assignedInspectorId,
      );
    }

    const syncOutcome = await syncWorkOrderAndPlanAfterAdminDecision(tx, {
      planId: identity.planId,
      header,
      decision: input.decision,
      reason: input.reason,
      actor,
      qcWorkOrderId: reworkRouting?.qcWorkOrderId ?? header.workOrderId,
      assignedInspectorName: reworkRouting?.assignedInspectorName ?? null,
    });

    const nowIso = new Date().toISOString();
    const adminOrder: AdminOrderFlag = {
      kind: input.decision,
      orderedBy: actor.name,
      orderedById: actor.id,
      orderedAt: nowIso,
      reason: input.reason,
      ...(reworkRouting
        ? {
            assignedInspectorId: reworkRouting.assignedInspectorId,
            assignedInspectorName: reworkRouting.assignedInspectorName,
            qcWorkOrderId: reworkRouting.qcWorkOrderId,
            qcWoNo: reworkRouting.qcWoNo,
            previousPlanStatus:
              header.planStatus === "COMPLETED" ? "REPORT_REVIEW" : header.planStatus,
          }
        : {}),
      reopenedFromCompleted: syncOutcome.reopenedFromCompleted,
    };
    flags.adminOrder = adminOrder;

    // Evaluate suggested_action from current checklist answers
    let suggestedAction: UnitAction | null = mappedDecision.action;
    if (template) {
      const answersMap: Record<number, ItemAnswer> = {};
      for (const it of input.items) {
        answersMap[it.itemId] = {
          status: it.status,
          value: it.value,
          defects:
            it.status === "FAIL"
              ? it.defects.map((d) => ({
                  defectId: d.defectId,
                  itemDefectId: d.itemDefectId,
                  code: "",
                  nameTh: "",
                  severity: "MAJOR",
                  disposition: "REWORK",
                }))
              : [],
        };
      }
      suggestedAction = evalUnitResult(template.items, answersMap, { role: header.role }).suggestedAction;
    }

    await inspectionRequest(tx, identity)
      .input("actor", sql.BigInt, Number(actor.id))
      .input("result", sql.VarChar(16), mappedDecision.result)
      .input("action", sql.VarChar(10), mappedDecision.action)
      .input("suggested", sql.VarChar(10), suggestedAction)
      .input("flags", sql.NVarChar(sql.MAX), JSON.stringify(flags))
      .query(`
        UPDATE dbo.unit_inspections
           SET result = @result,
               action = @action,
               suggested_action = @suggested,
               flags = @flags,
               updated_at = SYSUTCDATETIME(),
               updated_by = @actor
         WHERE id = @inspectionId
      `);

    const itemTitleSummary =
      changedTitles.length === 0
        ? `คำสั่งตัดสินใจโดย Admin (${ADMIN_DECISION_LABELS[input.decision]})`
        : changedTitles.length <= 2
          ? changedTitles.join(", ")
          : `${changedTitles[0]} และอีก ${changedTitles.length - 1} หัวข้อ`;

    await insertAuditRow(
      toAuditRow(
        {
          action: CORRECTION_ACTION,
          userId: actor.id,
          employeeCode: actor.code,
          entity: { type: "unit_inspections", id: identity.inspectionId.toLowerCase() },
          reason: input.reason,
          before: {
            decision: currentDecision,
            result: header.result,
            action: header.action,
            planStatus: header.planStatus,
            items: beforeItemsSummary,
          },
          after: {
            decision: input.decision,
            result: mappedDecision.result,
            action: mappedDecision.action,
            planStatus: syncOutcome.nextPlanStatus,
            items: afterItemsSummary,
          },
          detail: {
            planId: identity.planId,
            itemTitle: itemTitleSummary,
            actorName: actor.name,
            decision: input.decision,
            decisionLabel: ADMIN_DECISION_LABELS[input.decision],
            changedTopicCount: changedTitles.length,
            assignedInspectorId: reworkRouting?.assignedInspectorId ?? null,
            assignedInspectorName: reworkRouting?.assignedInspectorName ?? null,
            qcWoNo: reworkRouting?.qcWoNo ?? null,
            reopenedFromCompleted: syncOutcome.reopenedFromCompleted,
            qaReview:
              header.role === "QA" ||
              header.hasQaInspection ||
              ["QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW", "COMPLETED"].includes(
                header.planStatus,
              ),
          },
        },
        context,
      ),
      tx,
    );

    await tx.commit();

    const successMessage =
      input.decision === "REWORK"
        ? `บันทึกและเปิดใบงานตรวจซ้ำ Rework ให้ ${reworkRouting?.assignedInspectorName ?? "ฝ่าย QC"} เรียบร้อยแล้ว`
        : `บันทึกการแก้ไขเช็กลิสต์ (${ADMIN_DECISION_LABELS[input.decision]}) เรียบร้อยแล้ว`;

    return {
      status: 200,
      message: successMessage,
      nextPlanStatus: syncOutcome.nextPlanStatus,
      reworkOpened: input.decision === "REWORK",
      assignedInspectorName: reworkRouting?.assignedInspectorName ?? null,
      qcWoNo: reworkRouting?.qcWoNo ?? null,
    };
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  }
}

async function readEvidence(
  tx: sql.Transaction,
  identity: Identity,
  itemResultId: string,
  bindings: readonly SelectedDefect[],
) {
  const result = await inspectionRequest(tx, identity)
    .input("itemResultId", sql.UniqueIdentifier, itemResultId)
    .query<{
      id: string;
      ownerType: string;
      kind: string;
      findingId: string | null;
      defectId: number | null;
      part: string | null;
      slot: UnitWalkaroundPhoto["slot"] | null;
    }>(`
      SELECT CAST(id AS VARCHAR(36)) AS id, owner_type AS ownerType, kind,
             CAST(item_defect_result_id AS VARCHAR(36)) AS findingId, defect_id AS defectId, part,
             CASE WHEN COL_LENGTH(N'dbo.media', N'photo_slot') IS NOT NULL THEN photo_slot ELSE NULL END AS slot
        FROM dbo.media
       WHERE status = 'ACTIVE' AND DATALENGTH(storage_key) > 0
         AND ((owner_type = 'INSPECTION_ITEM' AND owner_id = @itemResultId)
           OR (owner_type = 'UNIT_INSPECTION' AND owner_id = @inspectionId))
    `);
  const itemMedia = result.recordset.filter((row) => row.ownerType === "INSPECTION_ITEM");
  const unitMedia = result.recordset.filter((row) => row.ownerType === "UNIT_INSPECTION");
  const answer: ItemAnswer = {
    photos: itemMedia
      .filter((row) => row.kind === "PHOTO")
      .map((row) => ({
        uri: row.id,
        timestamp: "",
        defectId: row.defectId ?? undefined,
        part: row.part,
        scope: row.defectId != null && row.findingId == null ? "PASS" : undefined,
      })),
    defectVideos: itemMedia
      .filter((row) => row.kind === "VIDEO" && row.defectId != null)
      .map((row) => ({
        uri: row.id,
        durationSeconds: 0,
        defectId: row.defectId!,
        part: row.part,
        itemDefectId: bindings.find(
          (binding) => binding.defectId === row.defectId && (binding.part ?? "") === (row.part ?? ""),
        )?.itemDefectId,
      })),
  };
  const video = itemMedia.find((row) => row.kind === "VIDEO" && row.defectId == null);
  if (video) answer.video = { uri: video.id, durationSeconds: 0 };
  const photos = unitMedia.flatMap((row) =>
    row.kind === "PHOTO" && row.slot
      ? [{ slot: row.slot, uri: row.id, timestamp: "", label: row.slot }]
      : [],
  );
  return { answer, photos, overviewVideo: unitMedia.some((row) => row.kind === "VIDEO") };
}

export async function saveInspectionCorrection(
  identity: Identity,
  input: CorrectionInput,
  actor: Actor,
  context: AuditContext,
) {
  const pool = await getPool();
  const original = await readHeader(pool, identity);
  if (original?.status !== "COMPLETED") return rejected(404, NOT_FOUND);
  const template = await getInspectionStore().getTemplate(
    identity.planId,
    original.role,
    original.templateVersionId,
  );
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const result = await applyCorrection(tx, identity, input, actor, context, original, template);
    if (result.status === 200) await tx.commit();
    else await tx.rollback();
    return result;
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

async function applyCorrection(
  tx: sql.Transaction,
  identity: Identity,
  input: CorrectionInput,
  actor: Actor,
  context: AuditContext,
  original: Header,
  template: InspectionTemplateData | null,
) {
  if (original.workOrderId) {
    await tx
      .request()
      .input("workOrderId", sql.UniqueIdentifier, original.workOrderId)
      .query("SELECT id FROM dbo.work_orders WITH (UPDLOCK, HOLDLOCK) WHERE id = @workOrderId");
  }
  await inspectionRequest(tx, identity).query(
    "SELECT id FROM dbo.plans WITH (UPDLOCK, HOLDLOCK) WHERE id = @planId",
  );
  const header = await readHeader(tx, identity, true);
  if (header?.status !== "COMPLETED") return rejected(404, NOT_FOUND);
  if (header.planStatus === "CANCELLED") {
    return rejected(409, "แผนนี้ถูกยกเลิกแล้ว ไม่สามารถแก้ไขเช็กลิสต์ได้");
  }
  const data = await readAnswers(tx, identity, header.roundNo);
  const history = await readHistory(tx, identity);
  if (
    original.templateVersionId !== header.templateVersionId ||
    original.workOrderId !== header.workOrderId ||
    revisionOf(header, data, history[0]?.id) !== input.revision
  ) {
    return rejected(409, STALE);
  }
  const row = data.answers.find((answer) => answer.id.toLowerCase() === input.itemId.toLowerCase());
  if (!row || row.inputType === "DISPLAY") return rejected(404, "ไม่พบหัวข้อเช็กลิสต์นี้");

  const currentFindings = data.findings.filter(
    (finding) => finding.itemResultId.toLowerCase() === row.id.toLowerCase(),
  );
  const bindings = bindingsFor(template, row.itemId);
  const item = template?.items.find((candidate) => candidate.id === row.itemId);
  const flags = parseUnitFlags(header.flags);
  const allowedNaKeys = bindings.map(defectRowKey);
  const originalNaKeys =
    readPointNaKeys(flags, row.id) ?? (row.status === "NA" ? [...allowedNaKeys].sort() : []);
  const nextNaKeys = input.naKeys ?? originalNaKeys;
  const changedNaKeys = JSON.stringify(nextNaKeys) !== JSON.stringify(originalNaKeys);
  if (nextNaKeys.some((key) => !allowedNaKeys.includes(key)) && changedNaKeys) {
    return rejected(422, "จุดที่เลือก N/A ไม่ตรงกับแบบตรวจ");
  }
  const additions = Object.entries(input.newFindings);
  const changesResult =
    input.status !== row.status ||
    additions.length > 0 ||
    input.unboundDefectId !== undefined ||
    input.removedFindings.length > 0 ||
    changedNaKeys ||
    Boolean(input.decision);
  if (changesResult && !canChangeQcCorrectionResult(header)) {
    return rejected(409, "รายการนี้มีรอบตรวจใหม่กว่าทับแล้ว จึงแก้ได้เฉพาะค่าที่กรอกและหมายเหตุ");
  }
  if (
    [...Object.keys(input.measurements), ...input.removedFindings].some(
      (id) => !currentFindings.some((finding) => finding.id.toLowerCase() === id.toLowerCase()),
    ) ||
    (!data.hasMeasurement &&
      (Object.keys(input.measurements).length || additions.length || input.unboundDefectId))
  ) {
    return rejected(422, "ค่าที่วัดได้ไม่ตรงกับอาการในหัวข้อนี้");
  }
  if (input.status !== "FAIL" && additions.length) {
    return rejected(422, "เลือกอาการได้เมื่อหัวข้อไม่ผ่าน");
  }

  const clearsFindings = input.status !== row.status && input.status !== "FAIL";
  const removed = currentFindings.filter(
    (finding) =>
      clearsFindings ||
      input.removedFindings.some((rem) => rem.toLowerCase() === finding.id.toLowerCase()),
  );
  const updatedFindings = currentFindings
    .filter((finding) => !removed.includes(finding))
    .map((finding) => ({
      ...finding,
      measuredValue:
        input.measurements[finding.id] === undefined
          ? finding.measuredValue
          : input.measurements[finding.id] || null,
    }));
  const newFindings: SelectedDefect[] = [];
  for (const [bindingId, value] of additions) {
    const binding = bindings.find((candidate) => candidate.itemDefectId === Number(bindingId));
    if (!binding || currentFindings.some((finding) => matchesDefect(finding, binding))) {
      return rejected(422, "อาการที่เลือกไม่ตรงกับแบบตรวจของหัวข้อนี้");
    }
    newFindings.push({ ...binding, measuredValue: value || null });
  }
  if (input.unboundDefectId !== undefined) {
    const standard = COMMON_STANDARD_DEFECTS.find(({ defectId }) => defectId === input.unboundDefectId);
    if (
      input.status !== "FAIL" ||
      bindings.length ||
      !standard ||
      currentFindings.some(({ defectId }) => defectId === standard.defectId)
    ) {
      return rejected(422, "อาการที่เลือกไม่ตรงกับจุดตรวจ");
    }
    const defect = await tx
      .request()
      .input("id", sql.Int, standard.defectId)
      .query<{ code: string; nameTh: string }>(
        "SELECT code, name_th AS nameTh FROM dbo.defects WHERE id = @id AND is_active = 1",
      );
    if (!defect.recordset[0]) return rejected(422, "อาการที่เลือกไม่มีในข้อมูลหลัก");
    newFindings.push({ ...standard, ...defect.recordset[0], part: null });
  }
  const nextFindings = [...updatedFindings, ...newFindings];
  if (
    input.naKeys &&
    bindings.some(
      (binding, index) =>
        nextNaKeys.includes(defectRowKey(binding, index)) &&
        nextFindings.some((finding) => matchesDefect(finding, binding)),
    )
  ) {
    return rejected(422, "จุดตรวจเดียวกันเลือก NG และ N/A พร้อมกันไม่ได้");
  }
  if (
    nextFindings.some((finding) => {
      const changed = !("id" in finding) || Object.hasOwn(input.measurements, String(finding.id));
      return (
        changed &&
        !finding.measuredValue?.trim() &&
        bindings.some((binding) => matchesDefect(finding, binding) && binding.requiresValue)
      );
    })
  ) {
    return rejected(422, "กรุณากรอกค่าที่วัดได้ของอาการที่กำหนดให้กรอก");
  }

  const defectChanges = correctionDefectChanges(
    bindings,
    { status: row.status, defects: currentFindings, naDefectKeys: originalNaKeys },
    { status: input.status, defects: nextFindings, naDefectKeys: nextNaKeys },
  );
  const defectReasons = input.defectReasons;
  if (
    defectReasons &&
    (Object.keys(defectReasons).length !== defectChanges.length ||
      defectChanges.some(({ key }) => !defectReasons[key]))
  ) {
    return rejected(422, "กรุณาระบุเหตุผลของ Defect ที่แก้ไขทุกจุด");
  }
  const defectCorrections =
    defectReasons && defectChanges.map((point) => ({ ...point, reason: defectReasons[point.key] }));
  const reason =
    defectCorrections?.map(({ label, reason: r }) => `${label}: ${r}`).join("\n") ||
    input.reason ||
    "แก้ไขข้อมูลหัวข้อ";

  const value = input.value || null;
  const remark = input.remark === undefined ? row.remark : input.remark || null;
  if (input.status !== "NA" && (value !== row.value || input.status !== row.status)) {
    if (row.isRequired && row.inputType !== "PASS_FAIL" && !value) {
      return rejected(422, "กรุณากรอกค่าของหัวข้อนี้");
    }
    if (row.inputType === "NUMBER" && value && !Number.isFinite(Number(value))) {
      return rejected(422, "กรุณากรอกค่าที่เป็นตัวเลข");
    }
  }
  let result = header.result;
  let action = header.action;
  let suggestedAction: UnitAction | null | undefined;
  let captures: CorrectionCapture[] = [];
  if (changesResult) {
    if (!template || !item) return rejected(409, "ไม่พบแบบตรวจเวอร์ชันที่ใช้กับหัวข้อนี้");
    const evidence = await readEvidence(tx, identity, row.id, bindings);
    const nextAnswer: ItemAnswer = {
      ...evidence.answer,
      status: input.status,
      value,
      defects: nextFindings,
      naDefectKeys: nextNaKeys,
    };
    nextAnswer.photos = nextAnswer.photos?.filter(
      (photo) => photo.scope || !removed.some((finding) => matchesDefect(photo, finding)),
    );
    const validationItem = { ...item, defectBindings: bindings };
    const answers: Record<number, ItemAnswer> = Object.fromEntries(
      data.answers.map((saved) => [
        saved.itemId,
        {
          status: saved.status,
          defects: data.findings.filter(
            (finding) => finding.itemResultId.toLowerCase() === saved.id.toLowerCase(),
          ),
        },
      ]),
    );
    answers[row.itemId] = nextAnswer;
    const isRework = header.roundNo > 1;
    result = correctionUnitResult(template.items, answers, header.roundNo);
    action = result === "NOT_PASSED" ? (input.decision ?? header.action) : null;
    suggestedAction = isRework
      ? action
      : evalUnitResult(template.items, answers, { role: header.role }).suggestedAction;
    if (result === "NOT_PASSED" && !action) {
      return rejected(422, "เลือกส่งซ่อมหรือคัดออกสำหรับผลตรวจที่ไม่ผ่าน");
    }

    captures = correctionCaptures(
      validationItem,
      { status: row.status, defects: currentFindings, naDefectKeys: originalNaKeys },
      nextAnswer,
      {
        result: header.result,
        roundNo: header.roundNo,
        rules: template.overviewRules,
        photoSlots: evidence.photos.map(({ slot }) => slot),
        hasVideo: evidence.overviewVideo,
      },
      result,
    );
    for (const capture of captures) {
      const media = input.media[capture.key];
      if (!media) continue;
      if (capture.unit) continue;
      if (media.photo) {
        nextAnswer.photos = [
          ...(nextAnswer.photos ?? []).filter((photo) =>
            capture.binding ? !matchesDefect(photo, capture.binding) : photo.defectId != null,
          ),
          {
            uri: media.photo,
            timestamp: "",
            defectId: capture.binding?.defectId,
            part: capture.binding?.part,
            scope: capture.pass ? "PASS" : undefined,
          },
        ];
      }
      if (media.video && capture.binding) {
        nextAnswer.defectVideos = [
          ...(nextAnswer.defectVideos ?? []),
          { ...media.video, defectId: capture.binding.defectId, part: capture.binding.part },
        ];
      } else if (media.video) {
        nextAnswer.video = media.video;
      }
    }
    if (!isItemDone(validationItem, nextAnswer)) {
      const missing = missingEvidenceForItem(validationItem, nextAnswer);
      const previousMissing = missingEvidenceForItem(validationItem, {
        ...evidence.answer,
        status: row.status,
        value: row.value,
        defects: currentFindings,
        naDefectKeys: originalNaKeys,
      });
      const remaining = missing.filter(
        (entry) => !previousMissing.includes(entry) && !entry.includes("ถ่ายรูป") && !entry.includes("วิดีโอ"),
      );
      if (remaining.length) return rejected(422, remaining.join(" · "));
    }
  }
  if (Object.keys(input.media).some((key) => !captures.some((capture) => capture.key === key))) {
    return rejected(422, "หลักฐานที่ส่งมาไม่ตรงกับจุดที่แก้ไข");
  }

  const snapshot = (
    status: string,
    savedValue: string | null,
    savedRemark: string | null,
    findings: readonly SelectedDefect[],
    unitResult: UnitResult,
    unitAction: UnitAction | null,
  ) => ({
    status,
    value: savedValue,
    remark: savedRemark,
    result: unitResult,
    action: unitAction,
    findings: findings.map((finding) => ({
      defectId: finding.defectId,
      itemDefectId: finding.itemDefectId,
      name: finding.nameTh,
      part: finding.part,
      measuredValue: finding.measuredValue ?? null,
    })),
  });
  const before = {
    ...snapshot(row.status, row.value, row.remark, currentFindings, header.result, header.action),
    naPoints: originalNaKeys,
  };
  const after = {
    ...snapshot(input.status, value, remark, nextFindings, result, action),
    naPoints: nextNaKeys,
  };
  if (changedNaKeys) flags[`correctionNa:${row.id}`] = nextNaKeys;
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return rejected(422, "ยังไม่มีข้อมูลที่เปลี่ยนแปลง");
  }

  await tx
    .request()
    .input("id", sql.UniqueIdentifier, row.id)
    .input("actor", sql.BigInt, actor.id)
    .input("status", sql.VarChar(10), input.status)
    .input("value", sql.NVarChar(500), value)
    .input("remark", sql.NVarChar(500), remark)
    .query(`
      UPDATE dbo.item_results SET status = @status, value = @value, remark = @remark,
             updated_at = SYSUTCDATETIME(), updated_by = @actor WHERE id = @id
    `);
  for (const finding of removed) {
    await tx
      .request()
      .input("id", sql.UniqueIdentifier, finding.id)
      .input("actor", sql.BigInt, actor.id)
      .query(`
      UPDATE dbo.media SET item_defect_result_id = NULL, status = 'ARCHIVED',
             updated_at = SYSUTCDATETIME(), updated_by = @actor
       WHERE item_defect_result_id = @id;
      DELETE FROM dbo.item_defect_results WHERE id = @id;
    `);
  }
  for (const finding of updatedFindings) {
    if (!Object.hasOwn(input.measurements, finding.id)) continue;
    await tx
      .request()
      .input("id", sql.UniqueIdentifier, finding.id)
      .input("actor", sql.BigInt, actor.id)
      .input("value", sql.NVarChar(100), finding.measuredValue ?? null)
      .query(`
        UPDATE dbo.item_defect_results SET measured_value = @value, updated_at = SYSUTCDATETIME(),
               updated_by = @actor WHERE id = @id
      `);
  }
  const findingIds: { finding: SelectedDefect; id: string }[] = updatedFindings.map((finding) => ({
    finding,
    id: finding.id,
  }));
  for (const finding of newFindings) {
    const inserted = await tx
      .request()
      .input("item", sql.UniqueIdentifier, row.id)
      .input("actor", sql.BigInt, actor.id)
      .input("binding", sql.Int, finding.itemDefectId ?? null)
      .input("defect", sql.Int, finding.defectId)
      .input("disposition", sql.VarChar(10), finding.disposition)
      .input("severity", sql.VarChar(8), finding.severity)
      .input("cause", sql.VarChar(16), finding.causeTag ?? null)
      .input("value", sql.NVarChar(100), finding.measuredValue ?? null)
      .query(`
        INSERT dbo.item_defect_results (item_result_id, item_defect_id, defect_id, disposition_applied,
          severity, cause_tag, measured_value, created_by, updated_by)
        OUTPUT INSERTED.id
        VALUES (@item, @binding, @defect, @disposition, @severity, @cause, @value, @actor, @actor)
      `);
    findingIds.push({ finding, id: inserted.recordset[0].id });
  }
  await saveCorrectionMedia(tx, captures, input.media, identity.inspectionId, row.id, actor.id, findingIds);

  const effectiveDecision = outcomeToAdminDecision(result, action);
  const reworkRouting =
    effectiveDecision === "REWORK" ? await resolveReworkRouting(tx, header, identity.planId, null) : null;
  const syncOutcome = await syncWorkOrderAndPlanAfterAdminDecision(tx, {
    planId: identity.planId,
    header,
    decision: effectiveDecision,
    reason,
    actor,
    qcWorkOrderId: reworkRouting?.qcWorkOrderId ?? header.workOrderId,
    assignedInspectorName: reworkRouting?.assignedInspectorName ?? null,
  });

  delete flags.adminEditing;
  flags.adminOrder = {
    kind: effectiveDecision,
    orderedBy: actor.name,
    orderedById: actor.id,
    orderedAt: new Date().toISOString(),
    reason,
    ...(reworkRouting
      ? {
          assignedInspectorId: reworkRouting.assignedInspectorId,
          assignedInspectorName: reworkRouting.assignedInspectorName,
          qcWorkOrderId: reworkRouting.qcWorkOrderId,
          qcWoNo: reworkRouting.qcWoNo,
          previousPlanStatus: header.planStatus === "COMPLETED" ? "REPORT_REVIEW" : header.planStatus,
        }
      : {}),
    reopenedFromCompleted: syncOutcome.reopenedFromCompleted,
  } satisfies AdminOrderFlag;

  await inspectionRequest(tx, identity)
    .input("actor", sql.BigInt, actor.id)
    .input("result", sql.VarChar(16), result)
    .input("action", sql.VarChar(10), action)
    .input("flags", sql.NVarChar(sql.MAX), JSON.stringify(flags))
    .input("evaluated", sql.Bit, suggestedAction !== undefined)
    .input("suggested", sql.VarChar(10), suggestedAction ?? null)
    .query(`
      UPDATE dbo.unit_inspections SET result = @result, action = @action, flags = @flags,
             suggested_action = CASE WHEN @evaluated = 1 THEN @suggested ELSE suggested_action END,
             updated_at = SYSUTCDATETIME(), updated_by = @actor WHERE id = @inspectionId
    `);

  await insertAuditRow(
    toAuditRow(
      {
        action: CORRECTION_ACTION,
        userId: actor.id,
        employeeCode: actor.code,
        entity: { type: "unit_inspections", id: identity.inspectionId.toLowerCase() },
        reason,
        before,
        after,
        detail: {
          planId: identity.planId,
          itemId: row.itemId,
          itemTitle: row.title,
          actorName: actor.name,
          decision: effectiveDecision,
          defectCorrections,
          qaReview:
            header.role === "QA" ||
            header.hasQaInspection ||
            ["QA_PENDING", "QA_IN_PROGRESS", "REPORT_REVIEW", "COMPLETED"].includes(header.planStatus),
          evidenceCount: captures.reduce(
            (count, capture) => count + Number(capture.photo) + Number(capture.video),
            0,
          ),
        },
      },
      context,
    ),
    tx,
  );
  return { status: 200, message: "บันทึกการแก้ไขเช็กลิสต์แล้ว" };
}

async function saveCorrectionMedia(
  tx: sql.Transaction,
  captures: CorrectionCapture[],
  media: CorrectionMedia,
  inspectionId: string,
  itemResultId: string,
  actorId: string,
  findingIds: { finding: SelectedDefect; id: string }[],
) {
  for (const capture of captures) {
    const payload = media[capture.key];
    const binding = capture.binding;
    const findingId =
      binding && !capture.pass
        ? findingIds.find(({ finding }) => matchesDefect(finding, binding))?.id
        : null;
    for (const [kind, uri] of [
      ["PHOTO", payload?.photo],
      ["VIDEO", payload?.video?.uri],
    ] as const) {
      if (!uri || (kind === "PHOTO" ? !capture.photo : !capture.video)) continue;
      await tx
        .request()
        .input("ownerType", sql.VarChar(24), capture.unit ? "UNIT_INSPECTION" : "INSPECTION_ITEM")
        .input("ownerId", sql.UniqueIdentifier, capture.unit ? inspectionId : itemResultId)
        .input("kind", sql.VarChar(10), kind)
        .input("uri", sql.NVarChar(sql.MAX), uri)
        .input(
          "mime",
          sql.VarChar(64),
          kind === "PHOTO"
            ? inferImageMime(uri)
            : uri.startsWith("data:video/mp4")
              ? "video/mp4"
              : "video/webm",
        )
        .input("bytes", sql.BigInt, base64BytesLength(uri))
        .input("binding", sql.Int, binding?.defectId ?? null)
        .input("part", sql.NVarChar(100), binding?.part ?? null)
        .input("finding", sql.UniqueIdentifier, findingId ?? null)
        .input("slot", sql.VarChar(32), capture.slot ?? null)
        .input("caption", sql.NVarChar(200), capture.slot ? UNIT_PHOTO_SLOT_LABELS[capture.slot] : null)
        .input("actor", sql.BigInt, actorId)
        .query(`
          UPDATE dbo.media
             SET status = 'ARCHIVED', updated_at = SYSUTCDATETIME(), updated_by = @actor
           WHERE owner_type = @ownerType AND owner_id = @ownerId AND kind = @kind AND status = 'ACTIVE'
             AND ISNULL(defect_id, 0) = ISNULL(@binding, 0)
             AND ISNULL(part, '') = ISNULL(@part, '') AND ISNULL(photo_slot, '') = ISNULL(@slot, '');
          INSERT INTO dbo.media (owner_type, owner_id, kind, storage_key, mime, bytes, defect_id, part,
            item_defect_result_id, photo_slot, caption, created_by, updated_by)
          VALUES (@ownerType, @ownerId, @kind, @uri, @mime, @bytes, @binding, @part, @finding, @slot, @caption, @actor, @actor)
        `);
    }
  }
}
