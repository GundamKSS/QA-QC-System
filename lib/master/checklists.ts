import "server-only";
import { masterBySlug } from "./registry";
import { getMaster, listMaster, poolDb } from "./repo";
import { loadModelChecklistPayload } from "./model-checklists";
import { normalizeTemplateRole } from "./model-checklist-types";
import { MASTER_PAGE_SIZE } from "./table-query";

const templates = masterBySlug("checklist-templates")!;

export async function loadChecklistList(q: string, page: number) {
  const { rows, total } = await listMaster(poolDb(), templates, {
    status: "active", q, page, pageSize: MASTER_PAGE_SIZE,
  });
  return {
    total, page, pageSize: MASTER_PAGE_SIZE,
    rows: rows.map(({ id, values }) => ({
      id, code: String(values.code), name: String(values.name),
      role: normalizeTemplateRole(values.role), scope: typeof values.scope === "string" ? values.scope : null,
    })),
  };
}

export type ChecklistList = Awaited<ReturnType<typeof loadChecklistList>>;

/** The editor can fall back to the first template. Never show that fallback for a stale link. */
export async function loadChecklistPreview(id: number) {
  const row = await getMaster(poolDb(), templates, id);
  if (!row?.isActive) return null;
  const data = await loadModelChecklistPayload({ templateId: id });
  const selected = data.templates.find(t => t.templateId === id);
  if (!selected || data.selectedTemplateId !== id) return null;
  const { templateId, templateCode, templateName, role } = selected;
  return {
    templates: [{ templateId, templateCode, templateName, role }],
    selectedTemplateId: id,
    activeVersionNo: data.activeVersionNo,
    items: data.items.map(({ id, seq, title, helpText }) => ({ id, seq, title, helpText })),
    itemDefects: data.itemDefects,
  };
}

export type ChecklistPreview = NonNullable<Awaited<ReturnType<typeof loadChecklistPreview>>>;
