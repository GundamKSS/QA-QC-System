import "server-only";

/**
 * Single source of truth for counting unresolved REWORK chains in a plan.
 * Shared by both the report display (`loadInspectionReportDetails`) and the
 * transactional review/approval gates (`executeReportWorkflow`).
 *
 * A rework chain remains pending — and blocks closing/approving the plan — when its
 * latest state is:
 * - waiting for re-inspection (COMPLETED + NOT_PASSED + REWORK with no COMPLETED child),
 * - re-inspection currently in progress (child is IN_PROGRESS, not yet COMPLETED), or
 * - re-inspection completed with another REWORK outcome (that latest child itself has no COMPLETED child).
 *
 * Only a COMPLETED child supersedes its parent REWORK; IN_PROGRESS and CANCELLED children do not.
 */
export function pendingReworkCountSql(planIdExpr: "p.id" | "@planId", alias?: string): string {
  const selectExpr = alias ? `COUNT(*) AS ${alias}` : "COUNT(*)";
  return `
    SELECT ${selectExpr}
      FROM dbo.unit_inspections ui
     WHERE ui.plan_id = ${planIdExpr}
       AND ui.status = 'COMPLETED'
       AND ui.result = 'NOT_PASSED'
       AND ui.action = 'REWORK'
       AND NOT EXISTS (
         SELECT 1 FROM dbo.unit_inspections child
          WHERE child.parent_inspection_id = ui.id
            AND child.status = 'COMPLETED'
       )
  `;
}
