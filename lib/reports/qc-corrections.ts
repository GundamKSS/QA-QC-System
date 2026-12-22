import { isDemoMode } from "@/lib/db/config";
import "server-only";
import { getPool, sql } from "@/lib/db/pool";
import { CORRECTION_ACTION } from "@/lib/inspections/correction";
import type { ReportQcCorrection } from "@/lib/reports/types";

export async function loadReportQcCorrections(planIds: readonly number[]): Promise<ReportQcCorrection[]> {
  if (isDemoMode()) return [];
  if (!planIds.length) return [];
  const result = await (await getPool()).request()
    .input("plans", sql.NVarChar(sql.MAX), JSON.stringify(planIds))
    .input("action", sql.VarChar(64), CORRECTION_ACTION)
    .query<Omit<ReportQcCorrection, "at"> & { at: Date }>(`
      SELECT CAST(a.id AS VARCHAR(20)) AS id,
             a.[at],
             p.plan_no AS planNo,
             ui.serial_pump AS serialPump,
             ui.round_no AS roundNo,
             COALESCE(JSON_VALUE(a.detail_json, '$.actorName'), a.actor_code, N'—') AS actor,
             COALESCE(JSON_VALUE(a.detail_json, '$.itemTitle'), N'สรุปผลการตรวจ') AS itemTitle,
             details.reason,
             JSON_VALUE(a.detail_json, '$.decisionLabel') AS decisionLabel,
             JSON_VALUE(a.detail_json, '$.assignedInspectorName') AS assignedInspectorName
        FROM dbo.audit_logs a
        JOIN dbo.unit_inspections ui ON a.entity_id = LOWER(CONVERT(VARCHAR(36), ui.id))
        JOIN dbo.plans p ON p.id = ui.plan_id
        JOIN OPENJSON(@plans) WITH (id BIGINT '$') requested ON requested.id = p.id
       OUTER APPLY OPENJSON(CASE WHEN ISJSON(a.detail_json) = 1 THEN a.detail_json END)
         WITH (reason NVARCHAR(MAX) '$.reason') details
       WHERE a.entity_type = 'unit_inspections' AND a.[action] = @action
         AND details.reason IS NOT NULL
       ORDER BY a.[at] DESC, a.id DESC
    `);
  return result.recordset.map((entry) => ({ ...entry, at: entry.at.toISOString() }));
}
