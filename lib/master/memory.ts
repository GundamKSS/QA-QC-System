import "server-only";
import { DEMO_INSPECTION_ITEMS, DEMO_DEFECTS_BY_ITEM } from "@/lib/inspections/store";
import { defaultDispositionForDefect } from "./model-checklist-types";
import { mockUsers } from "@/lib/auth/mock-users";
import { memoryPlans } from "@/lib/plans/runtime";
import { DEMO_MASTER } from "@/lib/plans/store";
import { STANDARD_AQL_TABLE, isValidAqlLevel } from "@/lib/qa/aql";
import { isSearchable, MASTERS, type MasterDef, type RefFilter } from "./registry";
import type { MasterValues } from "./form";
import type { MasterRow } from "./repo";
import type { ListOptions } from "./sql";
import { checklistMemory } from "./model-checklists";
import type { BrandSeverity, TemplateRole, InspectionTemplateData } from "@/lib/inspections/types";

type Tables = Record<string, Map<number, MasterRow>>;
const runtime = globalThis as typeof globalThis & { __qcheckMasters?: Tables };

function row(id: number, values: MasterValues, by: string | null = null): MasterRow {
  const now = new Date();
  return { id, values, labels: {}, isActive: true, createdAt: now, updatedAt: now, createdBy: by, updatedBy: by };
}

function seed(): Tables {
  const tables: Tables = Object.fromEntries(MASTERS.map(d => [d.table, new Map()]));
  function add(table: string, values: MasterValues, id = tables[table].size + 1) {
    tables[table].set(id, row(id, values));
  }
  for (const name of ["TRW", "PUMA"]) add("brands", { name, brand_group: name === "PUMA" ? name : "OTHER" });
  for (const v of DEMO_MASTER.vendors) add("vendors", { name: v.name, country: null }, v.id);
  for (const t of checklistMemory.templates) add("checklist_templates", {
    code: t.templateCode, name: t.templateName, role: t.role, scope: t.scope,
  }, t.templateId);
  for (const m of DEMO_MASTER.models) {
    add("pump_types", { code: m.pumpType.toUpperCase().replace("-", "_"), name: m.pumpType }, m.id);
    const template = (code: string | null, role: string) => {
      if (!code) return null;
      const id = m.id * 10 + (role === "QA" ? 2 : 1);
      add("checklist_templates", { code, name: code, role, scope: m.pumpType }, id);
      checklistMemory.templates.push({
        templateId: id, templateName: code, templateCode: code, role: role as TemplateRole, scope: m.pumpType,
        items: structuredClone(DEMO_INSPECTION_ITEMS), versionId: id, versionNo: 1, updatedAt: new Date().toISOString(),
        itemDefectRefs: Object.fromEntries(Object.entries(DEMO_DEFECTS_BY_ITEM).map(([key, defects]) =>
          [key, defects.map(({ defectId, part }) => ({ defectId, part }))])),
      });
      return id;
    };
    add("models", {
      code: m.code, description: m.description, brand_id: m.brandName === "PUMA" ? 2 : 1,
      pump_type_id: m.id, vendor_id: m.vendorId, origin: m.origin, is_scannable: false,
      qc_template_id: template(m.qcChecklist, "QC"), qa_template_id: template(m.qaChecklist, "QA"),
      pressure_start_bar: 8, pressure_stop_bar: 10, is_pressure_concession: false,
      default_aql_level: memoryPlans().demo.modelDefaults.get(m.id) ?? null, fg_code: null, barcode_pattern: null,
    }, m.id);
  }
  for (const d of checklistMemory.defects) add("defects", {
    ...defectValues(d), complexity: 1, is_claimable: true, cause_type_default: "UNKNOWN", name_en: null,
  }, d.defectId);
  for (const d of Object.values(DEMO_DEFECTS_BY_ITEM).flat()) add("defects", {
    code: d.code, name_th: d.nameTh, name_en: null, category: null, severity_puma: d.severity, severity_other: d.severity,
    is_concession: d.disposition === "CONCESSION", requires_value: false, value_hint: null, requires_video: !!d.requiresVideo,
    complexity: 1, is_claimable: true, cause_type_default: "UNKNOWN",
  }, d.defectId);
  add("fix_methods", { name: "เปลี่ยนอะไหล่" });
  for (const r of STANDARD_AQL_TABLE) add("aql_table", {
    level: r.level, lot_min: r.lotMin, lot_max: r.lotMax, code_letter: r.codeLetter, sample_size: r.sampleSize, ac: r.ac, re: r.re,
  });
  return tables;
}

function defectValues(d: typeof checklistMemory.defects[number]) {
  return { code: d.code, name_th: d.nameTh, category: d.category, severity_puma: d.severityPuma,
    severity_other: d.severityOther, is_concession: d.isConcession, requires_value: d.requiresValue,
    value_hint: d.valueHint, requires_video: d.requiresVideo };
}

export function tables() {
  if (!runtime.__qcheckMasters) {
    runtime.__qcheckMasters = seed();
    sync(runtime.__qcheckMasters);
  }
  return runtime.__qcheckMasters;
}

const optional = (v: unknown) => typeof v === "string" ? v : null;
function sync(t: Tables) {
  const { demo } = memoryPlans();
  demo.masterModels = t.models;
  const active = (table: string) => [...t[table].values()].filter(r => r.isActive);
  const label = (table: string, id: unknown, key = "name") => optional(t[table].get(Number(id))?.values[key]);
  for (const { id, values, isActive } of t.vendors.values()) demo.vendors.set(id, { id, name: String(values.name), isActive });
  for (const { id, values: v, isActive } of t.models.values()) {
    demo.models.set(id, { id, code: String(v.code), isActive, fgCode: optional(v.fg_code), description: optional(v.description),
      vendorId: Number(v.vendor_id) || null, brandName: label("brands",v.brand_id) ?? "", pumpType: label("pump_types",v.pump_type_id),
      origin: v.origin === "DOMESTIC" ? "DOMESTIC" : "IMPORTED",
      qcChecklist: label("checklist_templates",v.qc_template_id,"code"), qaChecklist: label("checklist_templates",v.qa_template_id,"code") });
    if (isValidAqlLevel(v.default_aql_level)) demo.modelDefaults.set(id, v.default_aql_level);
    else demo.modelDefaults.delete(id);
  }
  demo.aqlRules = active("aql_table").flatMap(({ values: v }) => isValidAqlLevel(v.level) ? [{
    level: v.level, lotMin: Number(v.lot_min), lotMax: Number(v.lot_max), codeLetter: String(v.code_letter),
    sampleSize: Number(v.sample_size), ac: Number(v.ac), re: Number(v.re),
  }] : []);
  checklistMemory.models = active("models").map(({id, values: v}) => {
    const m = demo.models.get(id)!;
    return { modelId: id, modelCode: m.code, modelDescription: m.description, brandName: m.brandName, pumpTypeName: m.pumpType,
      templates: { QC: Number(v.qc_template_id) || null, QA: Number(v.qa_template_id) || null } };
  });
  checklistMemory.defects = active("defects").map(({id, values: v}) => ({
    defectId: id, code: String(v.code), nameTh: String(v.name_th), category: optional(v.category),
    severityPuma: v.severity_puma as BrandSeverity, severityOther: v.severity_other as BrandSeverity,
    isConcession: !!v.is_concession, requiresValue: !!v.requires_value, valueHint: optional(v.value_hint), requiresVideo: !!v.requires_video,
  }));
  for (const {id, values: v, isActive} of t.checklist_templates.values()) {
    const meta = { templateId: id, templateCode: String(v.code), templateName: String(v.name), role: v.role as TemplateRole, scope: optional(v.scope) };
    const old = checklistMemory.templates.find(x => x.templateId === id) ?? checklistMemory.disabled.get(id);
    if (old) Object.assign(old, meta);
    if (!isActive && old) {
      checklistMemory.disabled.set(id,old);
      checklistMemory.templates = checklistMemory.templates.filter(x => x.templateId !== id);
    } else if (isActive && (!old || checklistMemory.disabled.delete(id))) {
      checklistMemory.templates.push(old ?? { ...meta, items: [], itemDefectRefs: {}, versionId: 0, versionNo: 0, updatedAt: new Date().toISOString() });
    }
    checklistMemory.nextTemplateId = Math.max(checklistMemory.nextTemplateId,id);
  }
}

export function fromBuilder(by: string) {
  const t = tables();
  function update(r: MasterRow, values: MasterValues) {
    if (Object.keys(values).some(k => values[k] !== r.values[k])) {
      Object.assign(r.values, values);
      r.updatedBy = actor(by);
      r.updatedAt = new Date();
    }
  }
  for (const tpl of checklistMemory.templates) {
    const values = { code: tpl.templateCode, name: tpl.templateName, role: tpl.role, scope: tpl.scope };
    const existing = t.checklist_templates.get(tpl.templateId);
    if (!existing) t.checklist_templates.set(tpl.templateId,row(tpl.templateId,values,actor(by)));
    else update(existing, values);
  }
  for (const d of checklistMemory.defects) update(t.defects.get(d.defectId)!, defectValues(d));
  for (const m of checklistMemory.models) update(t.models.get(m.modelId)!, {
    qc_template_id: m.templates.QC, qa_template_id: m.templates.QA,
  });
  sync(t);
}

function matches(v: MasterValues, filter?: RefFilter) {
  return !filter || (filter.values ?? [filter.value]).includes(String(v[filter.column]));
}
export function options(table: string, column: string, filter?: RefFilter) {
  return [...tables()[table].values()].filter(r => matches(r.values,filter))
    .map(r => ({ value: r.id, label: String(r.values[column]), isActive: r.isActive }))
    .sort((a,b) => a.label.localeCompare(b.label,"th"));
}
export function get(def: MasterDef, id: number) {
  const t = tables();
  const r = t[def.table].get(id);
  if (!r) return null;
  const copy = structuredClone(r);
  for (const f of def.fields) if (f.kind === "ref") {
    copy.labels[f.key] = optional(t[f.ref.table].get(Number(r.values[f.key]))?.values[f.ref.labelColumn]);
  }
  return copy;
}
export function counts(def: MasterDef) {
  const rows = [...tables()[def.table].values()];
  return { total: rows.length, active: rows.filter(r => r.isActive).length };
}
export function list(def: MasterDef, args: ListOptions) {
  const term = args.q?.trim().toLowerCase();
  const rows = [...tables()[def.table].values()].filter(r =>
    (!args.status || args.status === "all" || r.isActive === (args.status === "active")) &&
    (!args.level || def.table !== "aql_table" || r.values.level === args.level) &&
    (!term || def.fields.some(f => isSearchable(f) && String(r.values[f.key] ?? "").toLowerCase().includes(term))));
  const keys = def.orderBy.split(", ").map(s => s.slice(2));
  rows.sort((a,b) => {
    for (const key of keys) {
      const diff = String(a.values[key]).localeCompare(String(b.values[key]),"th",{ numeric: true });
      if (diff) return diff;
    }
    return a.id-b.id;
  });
  const size = args.pageSize ?? 50, start = ((args.page ?? 1)-1)*size;
  return { total: rows.length, rows: rows.slice(start,start+size).map(r => get(def,r.id)!) };
}

function invalid(number = 547): never {
  throw Object.assign(new Error("Master constraint"), { number });
}
function actor(by: string | null) {
  return mockUsers.find(u => u.id === by)?.fullName ?? by;
}
export function write(def: MasterDef, id: number | null, input: MasterValues, by: string | null) {
  const t = tables(), rows = t[def.table];
  const old = id === null ? null : rows.get(id);
  if (id !== null && !old) invalid();
  const key = id ?? Math.max(0,...rows.keys()) + 1;
  const v = { ...old?.values, ...input };
  if (def.table === "defects") v.code = old?.values.code ?? "DEF" + String(key).padStart(5,"0");
  for (const f of def.fields) if (f.kind === "ref" && v[f.key] != null) {
    const target = t[f.ref.table].get(Number(v[f.key]));
    if (!target || !matches(target.values,f.ref.filter)) invalid();
  }
  if (def.table === "aql_table" && (Number(v.lot_max)<Number(v.lot_min) || Number(v.re)<=Number(v.ac))) invalid();
  const unique = def.table === "aql_table" ? ["level","lot_min"] : [v.code == null ? "name" : "code"];
  if ([...rows.values()].some(r => r.id !== key && unique.every(k => String(r.values[k]).toLowerCase() === String(v[k]).toLowerCase()))) invalid(2627);
  rows.set(key, old ? { ...old, values: v, updatedAt: new Date(), updatedBy: actor(by) } : row(key,v,actor(by)));
  sync(t);
  return key;
}
export function toggle(def: MasterDef, id: number, active: boolean, by: string | null) {
  const t = tables();
  const r = t[def.table].get(id);
  if (!r) invalid();
  Object.assign(r, { isActive: active, updatedBy: actor(by), updatedAt: new Date() });
  sync(t);
}

export function inspectionTemplate(modelId: number, data: InspectionTemplateData) {
  const t = tables();
  const v = t.models.get(modelId)?.values;
  if (!v) return data;
  const id = data.template.role === "QC" ? v.qc_template_id : v.qa_template_id;
  const template = checklistMemory.templates.find(item => item.templateId === id);
  data.pressureStartBar = typeof v.pressure_start_bar === "number" ? v.pressure_start_bar : null;
  data.pressureStopBar = typeof v.pressure_stop_bar === "number" ? v.pressure_stop_bar : null;
  data.isPressureConcession = !!v.is_pressure_concession;
  data.brandGroup = t.brands.get(Number(v.brand_id))?.values.brand_group === "PUMA" ? "PUMA" : "OTHER";
  if (!template?.items.length) return data;
  data.template = { id: template.templateId, name: template.templateName, code: template.templateCode, role: data.template.role,
    versionId: template.versionId, versionNo: template.versionNo };
  data.items = template.items;
  data.overviewRules = template.overviewRules;
  data.itemDefects = {};
  for (const item of data.items) {
    data.itemDefects[item.id] = (template.itemDefectRefs[item.id] ?? []).flatMap(ref => {
      const defect = checklistMemory.defects.find(d => d.defectId === ref.defectId);
      if (!defect) return [];
      const severity = data.brandGroup === "PUMA" ? defect.severityPuma : defect.severityOther;
      if (severity === "NA") return [];
      const original = DEMO_DEFECTS_BY_ITEM[item.id]?.find(d => d.defectId === defect.defectId);
      const disposition = original?.disposition === "CHOOSE" && original.severity === severity && !defect.isConcession
        ? "CHOOSE" : defaultDispositionForDefect(severity, defect.isConcession);
      return [{ ...defect, ...ref, severity, disposition }];
    });
  }
  return data;
}
