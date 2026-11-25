// Usage: node --env-file=.env.local tools/reset-transactions-and-checklists.mjs
// Clears all transactional inspection/plan/work-order data, plus Defect Master & Checklist Template Master.
// Keeps: users, devices, brands, pump_types, vendors, models (with qc/qa_template_id nulled), fix_methods, settings, AQL tables.

import sql from "mssql";

const env = process.env;
const database = env.DB_NAME?.trim() || "QCheck";
if (!/^[\w]+$/.test(database)) throw new Error("DB_NAME may only contain letters, digits and underscore");
const flag = (v, d) => (v ? ["1", "true", "on", "yes"].includes(v.toLowerCase()) : d);
const config = {
  server: env.DB_SERVER,
  port: env.DB_PORT ? Number(env.DB_PORT) : 1433,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database,
  options: {
    encrypt: flag(env.DB_ENCRYPT, true),
    trustServerCertificate: flag(env.DB_TRUST_CERT, false),
    useUTC: true,
  },
  connectionTimeout: 10_000,
  requestTimeout: 60_000,
};

if (!config.server || !config.user || !config.password) {
  console.error("DB_SERVER, DB_USER and DB_PASSWORD must be set in .env.local");
  process.exit(1);
}

const pool = await new sql.ConnectionPool(config).connect();
const tx = new sql.Transaction(pool);

const deleteTablesInOrder = [
  // 1. Transactional inspection & plan data
  "dbo.media",
  "dbo.item_defect_results",
  "dbo.item_results",
  "dbo.unit_inspections",
  "dbo.work_order_assignees",
  "dbo.work_orders",
  "dbo.plan_status_history",
  "dbo.plans",
  "dbo.receipt_docs",
  "dbo.doc_counters",
  "dbo.notification_reads",
  "dbo.master_snapshots",

  // 2. Defect Master & rules
  "dbo.item_defect_dispositions",
  "dbo.item_defects",
  "dbo.defect_dispositions",
  "dbo.defects",

  // 3. Checklist Template Master
  "dbo.header_fields",
  "dbo.checklist_items",
  "dbo.template_versions",
  "dbo.checklist_templates",
];

try {
  await tx.begin();

  // Break circular/external FKs before deleting Defect and Checklist Template masters
  await new sql.Request(tx).query(`
    IF OBJECT_ID(N'dbo.models', N'U') IS NOT NULL
      UPDATE dbo.models SET qc_template_id = NULL, qa_template_id = NULL WHERE qc_template_id IS NOT NULL OR qa_template_id IS NOT NULL;
    IF OBJECT_ID(N'dbo.checklist_templates', N'U') IS NOT NULL
      UPDATE dbo.checklist_templates SET current_version_id = NULL WHERE current_version_id IS NOT NULL;
  `);

  for (const table of deleteTablesInOrder) {
    const res = await new sql.Request(tx).query(`
      IF OBJECT_ID(N'${table}', N'U') IS NOT NULL
      BEGIN
        DELETE FROM ${table};
        SELECT @@ROWCOUNT AS deleted_count;
      END
      ELSE
      BEGIN
        SELECT -1 AS deleted_count;
      END
    `);
    const count = res.recordset?.[0]?.deleted_count ?? 0;
    if (count >= 0) {
      console.log(`Cleared ${table.padEnd(32)} : ${count} row(s)`);
    }
  }

  // Reset IDENTITY counters for cleared tables that have an identity column
  for (const table of deleteTablesInOrder) {
    await new sql.Request(tx).query(`
      IF OBJECT_ID(N'${table}', N'U') IS NOT NULL
         AND OBJECTPROPERTY(OBJECT_ID(N'${table}'), 'TableHasIdentity') = 1
      BEGIN
        DBCC CHECKIDENT ('${table}', RESEED, 0) WITH NO_INFOMSGS;
      END
    `);
  }

  // Reset defect code sequence (DEF00001)
  await new sql.Request(tx).query(`
    IF OBJECT_ID(N'dbo.seq_defect_code', N'SO') IS NOT NULL
      ALTER SEQUENCE dbo.seq_defect_code RESTART WITH 1;
  `);

  await tx.commit();
  console.log("\n✅ All transactional data, Defect Master, and Checklist Template Master cleared successfully.");
} catch (err) {
  await tx.rollback().catch(() => {});
  console.error("❌ Failed to clear data (transaction rolled back):", err);
  process.exit(1);
} finally {
  await pool.close();
}
