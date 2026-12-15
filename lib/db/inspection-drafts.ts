import "server-only";
import type sql from "mssql";

export async function hasDraftColumns(conn: sql.ConnectionPool | sql.Transaction): Promise<boolean> {
  const check = await conn.request().query<{ has_draft_json: number | null }>(`
    SELECT COL_LENGTH(N'dbo.unit_inspections', N'draft_json') AS has_draft_json
  `);
  return check.recordset[0]?.has_draft_json != null;
}

/** In template updates, protect both current drafts and drafts saved before migration 036. */
export async function templateUpdateDraftGuard(conn: sql.ConnectionPool | sql.Transaction): Promise<string> {
  const hasDraftColumn = await hasDraftColumns(conn);
  return `
    ${hasDraftColumn ? "AND (ui.draft_json IS NULL OR LTRIM(RTRIM(ui.draft_json)) = N'')" : ""}
    AND (ui.flags IS NULL OR (
      CHARINDEX(N'"__draft"', ui.flags) = 0
      AND CHARINDEX(N'inspectionDraft', ui.flags) = 0
    ))
  `;
}
