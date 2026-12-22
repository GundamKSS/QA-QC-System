import "server-only";
import { isDemoMode } from "@/lib/db/config";
import { getPool, sql } from "@/lib/db/pool";
import { MAX_EMAIL_PLANS, type ReportEmailPlanSizeEstimate } from "@/lib/reports/email";

/**
 * Queries exact per-plan defect count, inspected unit count, and decoded photo byte totals
 * in a single round-trip so the email modal can calculate real-time attachment sizes (< 25 MB).
 */
export async function loadReportEmailSizeEstimates(
  planIds: readonly number[],
): Promise<ReportEmailPlanSizeEstimate[]> {
  const uniqueIds = Array.from(
    new Set(planIds.filter((id) => Number.isInteger(id) && id > 0)),
  ).slice(0, MAX_EMAIL_PLANS);

  if (uniqueIds.length === 0) return [];

  if (isDemoMode()) {
    const { overview, details } = await import("./memory");
    return uniqueIds.flatMap(planId => {
      const report = overview(planId);
      const data = details(planId);
      if (!report || !data) return [];
      const photos = [...data.unitPhotos ?? [], ...data.defectPhotos];
      return [{
        planId, planNo: report.plan.planNo, defectCount: report.defectBreakdown.length,
        unitCount: data.inspectedUnits.length, photoCount: photos.length,
        photoBytes: photos.reduce((bytes, photo) => bytes + Buffer.byteLength(photo.uri.split(",")[1] ?? "", "base64"), 0),
      }];
    });
  }

  const pool = await getPool();
  const req = pool.request();
  const placeholders = uniqueIds.map((id, idx) => {
    const param = `p${idx}`;
    req.input(param, sql.BigInt, id);
    return `@${param}`;
  });

  const result = await req.query<{
    plan_id: number;
    plan_no: string;
    defect_count: number;
    unit_count: number;
    photo_count: number;
    photo_bytes: number;
  }>(`
    SELECT
      p.id AS plan_id,
      p.plan_no,
      (
        SELECT COUNT(DISTINCT idr.defect_id)
        FROM dbo.item_defect_results idr
        JOIN dbo.item_results ir ON ir.id = idr.item_result_id
        JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
        WHERE ui.plan_id = p.id
      ) AS defect_count,
      (
        SELECT COUNT(1)
        FROM dbo.unit_inspections ui
        WHERE ui.plan_id = p.id
          AND (ui.status = 'COMPLETED' OR (ui.status = 'IN_PROGRESS' AND ui.flags LIKE N'%"returnedForCorrection"%'))
      ) AS unit_count,
      (
        ISNULL((
          SELECT COUNT(1)
          FROM dbo.media m
          JOIN dbo.item_results ir ON ir.id = m.owner_id
          JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
          WHERE ui.plan_id = p.id AND COALESCE(m.kind, 'PHOTO') = 'PHOTO'
        ), 0)
        +
        ISNULL((
          SELECT COUNT(1)
          FROM dbo.media m
          JOIN dbo.unit_inspections ui ON ui.id = m.owner_id
          WHERE ui.plan_id = p.id AND m.owner_type = 'UNIT_INSPECTION' AND COALESCE(m.kind, 'PHOTO') = 'PHOTO'
        ), 0)
      ) AS photo_count,
      (
        ISNULL((
          SELECT SUM(
            CASE
              WHEN ISNULL(m.bytes, 0) > 0 THEN CAST(m.bytes AS BIGINT)
              ELSE CAST(ISNULL(DATALENGTH(m.storage_key), 0) AS BIGINT) * 3 / 8
            END
          )
          FROM dbo.media m
          JOIN dbo.item_results ir ON ir.id = m.owner_id
          JOIN dbo.unit_inspections ui ON ui.id = ir.unit_inspection_id
          WHERE ui.plan_id = p.id AND COALESCE(m.kind, 'PHOTO') = 'PHOTO'
        ), 0)
        +
        ISNULL((
          SELECT SUM(
            CASE
              WHEN ISNULL(m.bytes, 0) > 0 THEN CAST(m.bytes AS BIGINT)
              ELSE CAST(ISNULL(DATALENGTH(m.storage_key), 0) AS BIGINT) * 3 / 8
            END
          )
          FROM dbo.media m
          JOIN dbo.unit_inspections ui ON ui.id = m.owner_id
          WHERE ui.plan_id = p.id AND m.owner_type = 'UNIT_INSPECTION' AND COALESCE(m.kind, 'PHOTO') = 'PHOTO'
        ), 0)
      ) AS photo_bytes
    FROM dbo.plans p
    WHERE p.id IN (${placeholders.join(", ")})
  `);

  const byId = new Map<number, ReportEmailPlanSizeEstimate>();
  for (const row of result.recordset) {
    byId.set(Number(row.plan_id), {
      planId: Number(row.plan_id),
      planNo: String(row.plan_no),
      defectCount: Number(row.defect_count ?? 0),
      unitCount: Number(row.unit_count ?? 0),
      photoCount: Number(row.photo_count ?? 0),
      photoBytes: Number(row.photo_bytes ?? 0),
    });
  }

  return uniqueIds
    .map((id) => byId.get(id))
    .filter((item): item is ReportEmailPlanSizeEstimate => item !== undefined);
}
