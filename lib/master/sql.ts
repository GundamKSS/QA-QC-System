import type { MasterDef, MasterField, RefFilter } from "./registry";
import { isEditable, isSearchable } from "./registry";
import type { MasterValues } from "./form";

/** A query parameter described without importing the driver, so the builders stay pure and testable. */
export type Param = { name: string; kind: "nvarchar" | "int" | "bigint" | "bit" | "decimal"; value: string | number | boolean | null };
export type Query = { text: string; params: Param[] };

export type ListOptions = { q?: string; status?: "all" | "active" | "inactive"; level?: string; page?: number; pageSize?: number };

const paramKind = (field: MasterField): Param["kind"] =>
  field.kind === "bool"
    ? "bit"
    : field.kind === "number"
      ? (field.step && field.step < 1 ? "decimal" : "int")
      : field.kind === "ref"
        ? "int"
        : "nvarchar";

/** Aliases for the joined reference tables: r0, r1, … in field order. */
function refs(def: MasterDef) {
  return def.fields.filter((field): field is Extract<MasterField, { kind: "ref" }> => field.kind === "ref").map((field, index) => ({ field, alias: `r${index}` }));
}

const columns = (def: MasterDef) => def.fields.map((field) => `t.${field.key}`).join(", ");

function where(def: MasterDef, { q, status = "all", level }: ListOptions, params: Param[]): string {
  const clauses: string[] = [];
  if (status === "active") clauses.push("t.is_active = 1");
  if (status === "inactive") clauses.push("t.is_active = 0");
  if (level && def.fields.some((field) => field.key === "level" && field.kind === "enum")) {
    params.push({ name: "level", kind: "nvarchar", value: level });
    clauses.push("t.level = @level");
  }
  const term = (q ?? "").trim();
  const searchable = def.fields.filter(isSearchable);
  if (term && searchable.length > 0) {
    // Escape LIKE wildcards so a search for "50%" matches "50%", not everything.
    params.push({ name: "q", kind: "nvarchar", value: `%${term.replace(/[\\%_[]/g, (char) => `\\${char}`)}%` });
    clauses.push(`(${searchable.map((field) => `t.${field.key} LIKE @q ESCAPE '\\'`).join(" OR ")})`);
  }
  return clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "";
}

const FROM = (def: MasterDef) =>
  ` FROM dbo.${def.table} t LEFT JOIN dbo.users cu ON cu.id = t.created_by LEFT JOIN dbo.users uu ON uu.id = t.updated_by` +
  refs(def).map(({ field, alias }) => ` LEFT JOIN dbo.${field.ref.table} ${alias} ON ${alias}.id = t.${field.key}`).join("");

const SELECT = (def: MasterDef) =>
  `SELECT t.id, ${columns(def)}, t.is_active, t.created_at, t.updated_at, cu.employee_code AS created_by_code, cu.full_name AS created_by_name, uu.employee_code AS updated_by_code, uu.full_name AS updated_by_name` +
  refs(def).map(({ field, alias }) => `, ${alias}.${field.ref.labelColumn} AS ${field.key}__label`).join("");

export function buildList(def: MasterDef, options: ListOptions = {}): Query {
  const params: Param[] = [];
  const clause = where(def, options, params);
  const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 200);
  const offset = (Math.max(options.page ?? 1, 1) - 1) * pageSize;
  params.push({ name: "offset", kind: "int", value: offset }, { name: "limit", kind: "int", value: pageSize });
  return { text: `${SELECT(def)}${FROM(def)}${clause} ORDER BY ${def.orderBy}, t.id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`, params };
}

export function buildCount(def: MasterDef, options: ListOptions = {}): Query {
  const params: Param[] = [];
  return { text: `SELECT COUNT(*) AS total FROM dbo.${def.table} t${where(def, options, params)}`, params };
}

export function buildGet(def: MasterDef, id: number): Query {
  return { text: `${SELECT(def)}${FROM(def)} WHERE t.id = @id`, params: [{ name: "id", kind: "int", value: id }] };
}

const editable = (def: MasterDef) => def.fields.filter(isEditable);

const fieldParams = (def: MasterDef, values: MasterValues): Param[] =>
  editable(def).map((field) => ({ name: `f_${field.key}`, kind: paramKind(field), value: values[field.key] ?? null }));

/** `by` is a users.id (or null when the actor has no row), see db/actor.ts. */
export function buildInsert(def: MasterDef, values: MasterValues, by: string | null): Query {
  const names = editable(def).map((field) => field.key);
  return {
    text: `INSERT INTO dbo.${def.table} (${names.join(", ")}, created_by, updated_by) OUTPUT inserted.id VALUES (${names.map((name) => `@f_${name}`).join(", ")}, @by, @by)`,
    params: [...fieldParams(def, values), { name: "by", kind: "bigint", value: by }],
  };
}

export function buildUpdate(def: MasterDef, id: number, values: MasterValues, by: string | null): Query {
  const sets = editable(def).map((field) => `${field.key} = @f_${field.key}`).join(", ");
  return {
    text: `UPDATE dbo.${def.table} SET ${sets}, updated_at = SYSUTCDATETIME(), updated_by = @by WHERE id = @id`,
    params: [...fieldParams(def, values), { name: "id", kind: "int", value: id }, { name: "by", kind: "bigint", value: by }],
  };
}

/** Disable instead of delete (FR-MD-13): rows are referenced by past inspections. */
export function buildSetActive(def: MasterDef, id: number, active: boolean, by: string | null): Query {
  return {
    text: `UPDATE dbo.${def.table} SET is_active = @active, updated_at = SYSUTCDATETIME(), updated_by = @by WHERE id = @id`,
    params: [{ name: "active", kind: "bit", value: active }, { name: "id", kind: "int", value: id }, { name: "by", kind: "bigint", value: by }],
  };
}

export function buildOptions(table: string, labelColumn: string, filter?: RefFilter): Query {
  if (filter) {
    if (filter.values && filter.values.length > 0) {
      const params: Param[] = filter.values.map((value, idx) => ({
        name: `filterVal${idx}`,
        kind: "nvarchar",
        value,
      }));
      const placeholders = params.map((p) => `@${p.name}`).join(", ");
      return {
        text: `SELECT id, ${labelColumn} AS label, is_active FROM dbo.${table} WHERE ${filter.column} IN (${placeholders}) ORDER BY ${labelColumn}`,
        params,
      };
    }
    if (filter.value !== undefined) {
      return {
        text: `SELECT id, ${labelColumn} AS label, is_active FROM dbo.${table} WHERE ${filter.column} = @filterVal ORDER BY ${labelColumn}`,
        params: [{ name: "filterVal", kind: "nvarchar", value: filter.value }],
      };
    }
  }
  return { text: `SELECT id, ${labelColumn} AS label, is_active FROM dbo.${table} ORDER BY ${labelColumn}`, params: [] };
}

const SEVERITY_RANK: Record<string, number> = { MINOR: 1, MAJOR: 2, CRITICAL: 3 };

/** Derives legacy single `defects.severity` from PUMA & Other severities (ignoring NA). */
export function deriveDefectSeverity(
  puma: unknown,
  other: unknown,
): "MINOR" | "MAJOR" | "CRITICAL" {
  const candidates = [puma, other].filter(
    (v): v is "MINOR" | "MAJOR" | "CRITICAL" =>
      v === "MINOR" || v === "MAJOR" || v === "CRITICAL",
  );
  if (candidates.length === 0) return "MINOR";
  return candidates.reduce((best, cur) =>
    (SEVERITY_RANK[cur] ?? 0) > (SEVERITY_RANK[best] ?? 0) ? cur : best,
  );
}

export function buildCounts(def: MasterDef): Query {
  return { text: `SELECT COUNT(*) AS total, ISNULL(SUM(CAST(is_active AS INT)), 0) AS active FROM dbo.${def.table}`, params: [] };
}

/** Active plan statuses that have not yet finished and should follow model/template updates. */
export const ACTIVE_PLAN_STATUSES_SQL = "('OPEN', 'ASSIGNED', 'QC_IN_PROGRESS', 'QA_PENDING', 'QA_IN_PROGRESS', 'ON_HOLD')";

/** Syncs active plans' pinned QC/QA template versions to match the model's current templates. */
export function buildSyncModelPlanTemplates(modelId: number): Query {
  return {
    text: `UPDATE p
   SET p.qc_template_version_id = qct.current_version_id,
       p.qa_template_version_id = qat.current_version_id,
       p.updated_at = SYSUTCDATETIME()
  FROM dbo.plans p
  JOIN dbo.models m ON m.id = p.model_id
  LEFT JOIN dbo.checklist_templates qct ON qct.id = m.qc_template_id
  LEFT JOIN dbo.checklist_templates qat ON qat.id = m.qa_template_id
 WHERE p.model_id = @modelId
   AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
   AND (
     ISNULL(p.qc_template_version_id, -1) <> ISNULL(qct.current_version_id, -1)
     OR ISNULL(p.qa_template_version_id, -1) <> ISNULL(qat.current_version_id, -1)
   )`,
    params: [{ name: "modelId", kind: "int", value: modelId }],
  };
}

/**
 * Syncs unstarted IN_PROGRESS inspections (0 item_results AND no saved draft) on active plans
 * to the model's newly linked template version. Inspections with an active draft are intentionally
 * left untouched so the runner UI can notify the inspector and migrate/reset safely.
 */
export function buildSyncUnstartedInspections(modelId: number): Query {
  return {
    text: `UPDATE ui
   SET ui.template_version_id = CASE WHEN ui.role = 'QA' THEN qat.current_version_id ELSE qct.current_version_id END,
       ui.updated_at = SYSUTCDATETIME()
  FROM dbo.unit_inspections ui
  JOIN dbo.plans p ON p.id = ui.plan_id
  JOIN dbo.models m ON m.id = p.model_id
  LEFT JOIN dbo.checklist_templates qct ON qct.id = m.qc_template_id
  LEFT JOIN dbo.checklist_templates qat ON qat.id = m.qa_template_id
 WHERE p.model_id = @modelId
   AND p.status IN ${ACTIVE_PLAN_STATUSES_SQL}
   AND ui.status = 'IN_PROGRESS'
   AND NOT EXISTS (SELECT 1 FROM dbo.item_results ir WHERE ir.unit_inspection_id = ui.id)
   AND (ui.draft_json IS NULL OR LTRIM(RTRIM(ui.draft_json)) = N'')
   AND (ui.flags IS NULL OR (ui.flags NOT LIKE N'%inspectionDraft%' AND ui.flags NOT LIKE N'%"__draft"%'))
   AND (CASE WHEN ui.role = 'QA' THEN qat.current_version_id ELSE qct.current_version_id END) IS NOT NULL
   AND ui.template_version_id <> (CASE WHEN ui.role = 'QA' THEN qat.current_version_id ELSE qct.current_version_id END)`,
    params: [{ name: "modelId", kind: "int", value: modelId }],
  };
}
