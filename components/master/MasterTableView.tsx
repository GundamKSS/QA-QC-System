"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { defaultValues, displayValue } from "@/lib/master/form";
import type { MasterDef } from "@/lib/master/registry";
import { masterTableHref, type MasterTableValues } from "@/lib/master/table-query";
import { MasterBack } from "./MasterBack";
import { MasterHero } from "./MasterHero";
import { MasterFilters } from "./MasterFilters";
import { MasterForm } from "./MasterForms";
import { MasterFormDialog } from "@/components/master/MasterFormDialog";
import { MasterRecords } from "./MasterRecords";
import { ModelChecklistConfiguratorView } from "./ModelChecklistConfiguratorView";
import { TemplateInspectOverviewModal } from "./TemplateDefectModals";
import { useMasterTable } from "./useMasterTable";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import "./master-table.css";

type Props = {
  def: MasterDef;
  /** Master Admin: may add, change and switch off rows (`master-edit`); everyone else who opens the page only looks. */
  canEdit: boolean;
  /** Admin / Master Admin / QC Head / QA Head may configure checklist steps & publish versions. */
  canEditChecklist?: boolean;
  /** What the address says (filters, open form, just-saved row), already parsed by the page. */
  values: MasterTableValues;
};

/**
 * One master table (FR-MD-01…09): the search form, the rows and, for Master Admin, the create / edit form. The
 * page checks the role and parses the address; the rows come from `GET /api/master/<table>` and load again by
 * themselves whenever the address changes or a form saves (a row switched on/off). The header, the search form
 * and the back link don't wait for the data.
 */
export function MasterTableView(props: Props) {
  const router = useRouter();
  const { def, values, canEdit, canEditChecklist } = props;
  const canConfigure = canEditChecklist ?? canEdit;
  const isTemplate = def.slug === "checklist-templates";
  const open = isTemplate && ((values.creating && canEdit) || (values.editId !== null && canConfigure));
  const listHref = (saved?: number) => masterTableHref(def.slug, values, saved ? { saved } : {});
  return (
    <>
      <MasterTableList {...props} values={isTemplate ? { ...values, creating: false, editId: null } : values} />
      {open && <ModelChecklistConfiguratorView
        key={values.creating ? "new" : values.editId}
        creating={values.creating && canEdit}
        initialTemplateId={values.editId ?? undefined}
        canEdit={canConfigure}
        dialogReturnHref={listHref()}
        onPublished={(id) => router.replace(listHref(id), { scroll: false })}
      />}
    </>
  );
}

function MasterTableList({ def, canEdit, canEditChecklist, values }: Props) {
  const { notify } = useDynamicIslandActions();
  const [previewTemplateId, setPreviewTemplateId] = useState<number | null>(null);
  const [formPending, setFormPending] = useState(false);
  const { data, loading, error, reload } = useMasterTable(def.slug, values);
  const { q, status, page, editId, creating, saved } = values;
  const isAqlTable = def.slug === "aql-table";
  const activeAqlLevel = isAqlTable ? (values.level ?? "NORMAL") : undefined;
  const path = `/master/${def.slug}`;
  const clearHref = isAqlTable && values.level ? `${path}?level=${values.level}` : path;
  const link = (changes: Record<string, string | number | null> = {}) => masterTableHref(def.slug, values, changes);
  const filtered = Boolean(q) || status !== "all";

  const rows = data?.rows ?? [];
  const pageSize = data?.pageSize ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  const savedRow = saved !== null ? rows.find((row) => row.id === saved) : undefined;
  const savedLabel = savedRow ? displayValue(def.fields[0], savedRow.values[def.fields[0].key]) : undefined;
  const announcedSaved = useRef<string | null>(null);

  useEffect(() => {
    if (saved === null) {
      announcedSaved.current = null;
      return;
    }
    const key = `${def.slug}:${saved}`;
    if (announcedSaved.current === key) return;
    announcedSaved.current = key;
    notify({
      id: "master-save",
      tone: "success",
      message: `บันทึก${def.singular}แล้ว`,
      detail: savedLabel,
    });
  }, [def.slug, def.singular, saved, savedLabel, notify]);
  // A form is drawn only from data that has what it needs (the options, the row being edited), and stays while a
  // reload runs, so switching a row on/off in the list under an open form doesn't wipe what was typed.
  const options = data?.options ?? null;
  const editing = canEdit && editId !== null && data?.editing?.id === editId ? data.editing : null;
  const editMissing = canEdit && editId !== null && !loading && data !== null && data.editing === null;
  const formReady = options !== null && (creating || editing !== null);


  const activeFilterCount = (q ? 1 : 0) + (status !== "all" ? 1 : 0);
  const filterSummary =
    q || (status === "active" ? "ใช้งาน" : status === "inactive" ? "ปิดใช้งาน" : undefined);

  return (
    <div className="master-page"><div className="master-content">
      <PageIsland
        back={{ href: "/master", label: "ข้อมูลหลัก" }}
        title={def.label}
        statusBadge={
          activeFilterCount > 0
            ? { label: filterSummary || `กรอง ${activeFilterCount}`, tone: "warning" }
            : data
              ? { label: `${data.total.toLocaleString("th-TH")} รายการ`, tone: "neutral" }
              : undefined
        }
        hideExpandButton
        expandIcon="search"
        expandLabel={`ค้นหาและกรอง${def.singular}`}
        activeFilterCount={activeFilterCount}
        filterSummary={filterSummary}
        primaryAction={
          canEdit && !creating && (editId === null || editMissing)
            ? {
                label: `เพิ่ม${def.singular}`,
                shortLabel: "เพิ่ม",
                href: link({ new: "1" }),
                scroll: false,
                ariaHaspopup: "dialog",
                icon: "plus",
              }
            : undefined
        }
        expandedContent={
          <MasterFilters
            key={`island-${def.slug}`}
            slug={def.slug}
            singular={def.singular}
            q={q}
            status={status}
            level={activeAqlLevel}
            variant="island"
            clearHref={filtered ? clearHref : undefined}
          />
        }
      />
      <MasterBack />
      <MasterHero>
        <header className="master-header">
          <div className="master-title-block">
            <p className="master-eyebrow" lang="en">Master data</p>
            <div className="master-title-line"><h1 id="master-title">{def.label}</h1>{data && <span className="master-count">{data.total.toLocaleString("th-TH")} รายการ</span>}</div>
            <p className="master-description">{def.description}</p>
          </div>
          {canEdit && !creating && (editId === null || editMissing) && (
            <Link href={link({ new: "1" })} scroll={false} aria-haspopup="dialog" className="app-primary-action bg-ember-500 text-carbon-900 hover:bg-ember-400 master-add"><span aria-hidden="true" className="text-xl font-normal">+</span>เพิ่ม{def.singular}</Link>
          )}
        </header>

        <MasterFilters key={def.slug} slug={def.slug} singular={def.singular} q={q} status={status} level={activeAqlLevel} />
      </MasterHero>

      {saved !== null && <p role="status" className="rounded-control border border-green-500/40 bg-carbon-800 px-3 py-2 text-sm text-green-300">บันทึกแล้ว{savedRow ? ` — ${displayValue(def.fields[0], savedRow.values[def.fields[0].key])}` : ""}</p>}

      {canEdit && (creating || editId !== null) && (
        <MasterFormDialog key={JSON.stringify([def.slug, creating, editId])} ready={formReady && !loading} failed={Boolean(error) || (editMissing && !creating)} title={`${creating ? "เพิ่ม" : "แก้ไข"}${def.singular}`} cancelHref={link()} pending={formPending}>
          {creating && options && <MasterForm key="new" def={def} id={null} values={activeAqlLevel ? { ...defaultValues(def), level: activeAqlLevel } : defaultValues(def)} options={options} cancelHref={link()} modal onPendingChange={setFormPending} />}
          {!creating && editing && options && <MasterForm key={`edit-${editing.id}`} def={def} id={editing.id} values={editing.values} options={options} cancelHref={link()} modal onPendingChange={setFormPending} />}
          {editMissing && !creating && <div className="master-form-dialog-message"><Alert>ไม่พบรายการที่จะแก้ไข</Alert></div>}
          {error && <div className="master-form-dialog-message"><LoadError message={error} onRetry={reload} /></div>}
        </MasterFormDialog>
      )}


      {error && <LoadError message={error} onRetry={reload} />}

      {data === null ? (
        !error && <CardsSkeleton label="กำลังโหลดรายการ" />
      ) : (
        <div role={isAqlTable ? "tabpanel" : undefined} id={isAqlTable ? "aql-level-panel" : undefined} aria-label={isAqlTable ? "เกณฑ์ AQL ตามระดับที่เลือก" : undefined} aria-busy={loading} className={`grid min-w-0 gap-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="master-result-bar">
            <p>{rows.length > 0 ? <>แสดง <strong>{(data.page - 1) * pageSize + 1}–{(data.page - 1) * pageSize + rows.length}</strong> จาก <strong>{data.total.toLocaleString("th-TH")}</strong> รายการ</> : "0 รายการ"}</p>
            {filtered && <Link href={clearHref} className="master-clear">ล้างตัวกรอง</Link>}
          </div>

          {rows.length === 0 ? (
            <div className="app-panel master-empty">
              <span className="master-empty-icon" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M4 9h16M9 9v11" /></svg></span>
              <h2>{filtered ? "ไม่พบรายการที่ตรงกับเงื่อนไข" : `ยังไม่มี${def.singular}`}</h2>
              <p>{filtered ? "ลองค้นหาด้วยคำอื่น หรือเปลี่ยนตัวกรองสถานะ" : canEdit ? `กด “เพิ่ม${def.singular}” เพื่อเริ่มบันทึกข้อมูล` : "รายการจะแสดงที่นี่เมื่อมีการเพิ่มข้อมูล"}</p>
              {filtered && <Link href={clearHref} className="master-clear">แสดงรายการทั้งหมด</Link>}
            </div>
          ) : (
            <MasterRecords
              def={def}
              rows={rows}
              canEdit={canEdit}
              saved={saved}
              editHref={(id) => link({ edit: id })}
              canConfigureTemplate={def.slug === "checklist-templates" && (canEditChecklist ?? canEdit)}
              onPreviewTemplate={
                def.slug === "checklist-templates"
                  ? (id) => setPreviewTemplateId(id)
                  : undefined
              }
            />
          )}

          {pages > 1 && (
            <nav aria-label="หน้ารายการข้อมูลหลัก" className="master-pagination">
              {page > 1 ? <Link href={link({ page: page - 1 })}>← ก่อนหน้า</Link> : <span />}
              <span>หน้า {data.page} / {pages}</span>
              {page < pages ? <Link href={link({ page: page + 1 })}>ถัดไป →</Link> : <span />}
            </nav>
          )}
        </div>
      )}
      {def.slug === "checklist-templates" && previewTemplateId !== null && (
        <TemplateInspectOverviewModal
          templateId={previewTemplateId}
          
          onClose={() => setPreviewTemplateId(null)}
        />
      )}
    </div></div>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-control border border-red-500/50 bg-carbon-800 px-3 py-2 text-sm text-red-300">{children}</p>;
}
