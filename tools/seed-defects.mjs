#!/usr/bin/env node
/**
 * Seed Defect Master (dbo.defects) from tools/data/defects-seed.json.
 * Usage: node --env-file=.env.local tools/seed-defects.mjs
 *
 * Idempotent: skips any defect whose trimmed name_th already exists in dbo.defects.
 * Transactional: rolls back all inserts if any row fails.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function buildConfig() {
  return {
    server: process.env.DB_SERVER || 'localhost',
    port: Number(process.env.DB_PORT || 1433),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'QCheck',
    options: {
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_CERT !== 'false',
    },
  };
}

async function main() {
  const seedPath = path.join(__dirname, 'data', 'defects-seed.json');
  const raw = await fs.readFile(seedPath, 'utf8');
  const items = JSON.parse(raw);

  const pool = await sql.connect(buildConfig());
  try {
    const existingRes = await pool
      .request()
      .query('SELECT name_th FROM dbo.defects');
    const existing = new Set(
      existingRes.recordset.map((r) => String(r.name_th).trim())
    );

    const toInsert = items.filter((d) => !existing.has(d.name_th.trim()));
    if (toInsert.length === 0) {
      console.log(`All ${items.length} defects already exist. Nothing to insert.`);
      return;
    }

    const tx = new sql.Transaction(pool);
    await tx.begin();
    let inserted = 0;
    try {
      for (const d of toInsert) {
        const req = new sql.Request(tx);
        req.input('name_th', sql.NVarChar(200), d.name_th);
        req.input('category', sql.NVarChar(64), d.category ?? null);
        req.input('severity', sql.VarChar(8), d.severity);
        req.input('severity_puma', sql.VarChar(8), d.severity_puma);
        req.input('severity_other', sql.VarChar(8), d.severity_other);
        req.input('is_concession', sql.Bit, d.is_concession ? 1 : 0);
        req.input('requires_value', sql.Bit, d.requires_value ? 1 : 0);
        req.input('value_hint', sql.NVarChar(200), d.value_hint ?? null);

        await req.query(`
          INSERT INTO dbo.defects (
            name_th,
            category,
            severity,
            severity_puma,
            severity_other,
            is_concession,
            requires_value,
            value_hint
          )
          VALUES (
            @name_th,
            @category,
            @severity,
            @severity_puma,
            @severity_other,
            @is_concession,
            @requires_value,
            @value_hint
          );
        `);
        inserted++;
      }
      await tx.commit();
      console.log(
        `Inserted ${inserted} defects (skipped ${items.length - inserted} existing).`
      );
    } catch (err) {
      await tx.rollback();
      throw err;
    }

    const summary = await pool.request().query(`
      SELECT
        COUNT(*) AS total_count,
        MIN(code) AS min_code,
        MAX(code) AS max_code,
        SUM(CASE WHEN is_concession = 1 THEN 1 ELSE 0 END) AS concession_count,
        SUM(CASE WHEN requires_value = 1 THEN 1 ELSE 0 END) AS requires_value_count
      FROM dbo.defects;
    `);
    console.table(summary.recordset);
  } finally {
    await pool.close();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
