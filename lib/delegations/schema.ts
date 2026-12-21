import "server-only";
import type { sql } from "@/lib/db/pool";

/** SQL Server resolves column names before running a batch. Build the appropriate query
 * only after checking metadata, including during a rolling deployment of migration 042.
 * Never interpret a database error as an old schema. */
export async function delegationSchema(conn: sql.ConnectionPool | sql.Transaction) {
  const result = await conn.request().query<{ linked: number; ready: number }>(`
    SELECT CASE WHEN COL_LENGTH(N'dbo.work_orders', N'delegation_id') IS NOT NULL THEN 1 ELSE 0 END AS linked,
      CASE WHEN OBJECT_ID(N'dbo.work_order_delegations', N'U') IS NOT NULL
        AND COL_LENGTH(N'dbo.work_orders', N'dispatch_request') IS NOT NULL
        AND EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.work_orders')
          AND name=N'UX_delegated_dispatch' AND is_unique=1 AND is_disabled=0)
        THEN 1 ELSE 0 END AS ready`);
  const row = result.recordset[0];
  return { linked: row.linked === 1, ready: row.linked === 1 && row.ready === 1 };
}
