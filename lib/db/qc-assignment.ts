/** Count completed first inspections against assignments while called units remain. */
export function qcAssignmentsMetSql(orderId: "w.id" | "@workOrderId") {
  return `NOT EXISTS (
    SELECT 1 FROM dbo.work_order_assignees a
    JOIN dbo.work_orders assignment_order ON assignment_order.id = a.work_order_id
    WHERE a.work_order_id = ${orderId}
      AND (
        SELECT COUNT(*) FROM dbo.unit_inspections i
        WHERE i.work_order_id = a.work_order_id AND i.inspector_id = a.user_id
          AND i.parent_inspection_id IS NULL AND i.status = 'COMPLETED' AND i.role = 'QC'
      ) < CASE WHEN assignment_order.qty_done < assignment_order.called_qty THEN ISNULL(a.target_qty, 1) ELSE 1 END
  ) AND NOT EXISTS (
    SELECT 1 FROM dbo.unit_inspections draft
    WHERE draft.work_order_id = ${orderId} AND draft.status = 'IN_PROGRESS'
  )`;
}
