/** Only completed first inspections count towards each QC inspector's minimum. */
export function qcAssignmentsMetSql(orderId: "w.id" | "@workOrderId") {
  return `NOT EXISTS (
    SELECT 1 FROM dbo.work_order_assignees a
    WHERE a.work_order_id = ${orderId}
      AND NOT EXISTS (
        SELECT 1 FROM dbo.unit_inspections i
        WHERE i.work_order_id = a.work_order_id AND i.inspector_id = a.user_id
          AND i.parent_inspection_id IS NULL AND i.status = 'COMPLETED' AND i.role = 'QC'
      )
  ) AND NOT EXISTS (
    SELECT 1 FROM dbo.unit_inspections draft
    WHERE draft.work_order_id = ${orderId} AND draft.status = 'IN_PROGRESS'
  )`;
}
