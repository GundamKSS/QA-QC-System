"use client";

import { SearchSelect } from "@/components/ui/SearchSelect";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useApiAction } from "@/lib/api/client";
import { useConfirm } from "@/components/feedback/ConfirmDialogProvider";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { parseMasterForm, type MasterFormState, type MasterValues, type ToggleState } from "@/lib/master/form";
import type { MasterDef, MasterField } from "@/lib/master/registry";
import type { MasterFieldOptions } from "@/lib/master/table";

export type FieldOptions = MasterFieldOptions;

const inputClass = "h-11 min-w-0 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-500 aria-invalid:border-red-400";
const idle: MasterFormState = { status: "idle" };

/** Multi-side checkbox picker for checklist_templates.role (QC, QA, or BOTH). */
function TemplateRoleControl({
  name,
  initialValue,
  invalid,
  describedBy,
}: {
  name: string;
  initialValue: string;
  invalid: boolean;
  describedBy?: string;
}) {
  const [hasQc, setHasQc] = useState(initialValue === "QC" || initialValue === "BOTH");
  const [hasQa, setHasQa] = useState(initialValue === "QA" || initialValue === "BOTH");
  const value = hasQc && hasQa ? "BOTH" : hasQc ? "QC" : hasQa ? "QA" : "";

  return (
    <div
      role="group"
      aria-describedby={describedBy}
      className={`flex flex-wrap items-center gap-2 rounded-control border bg-carbon-900 p-1.5 ${
        invalid ? "border-red-400" : "border-carbon-600"
      }`}
    >
      <input type="hidden" name={name} value={value} />
      <label
        className={`flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
          hasQc
            ? "border-ember-500 bg-ember-500/15 text-ember-300 font-semibold"
            : "border-carbon-700 bg-carbon-800/70 text-ti-300 hover:border-carbon-500"
        }`}
      >
        <input
          type="checkbox"
          checked={hasQc}
          aria-invalid={invalid || undefined}
          onChange={(e) => setHasQc(e.target.checked)}
          className="size-4 accent-ember-500"
        />
        <span>ฝั่ง QC</span>
      </label>
      <label
        className={`flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
          hasQa
            ? "border-ember-500 bg-ember-500/15 text-ember-300 font-semibold"
            : "border-carbon-700 bg-carbon-800/70 text-ti-300 hover:border-carbon-500"
        }`}
      >
        <input
          type="checkbox"
          checked={hasQa}
          aria-invalid={invalid || undefined}
          onChange={(e) => setHasQa(e.target.checked)}
          className="size-4 accent-ember-500"
        />
        <span>ฝั่ง QA</span>
      </label>
    </div>
  );
}

function Control({ field, value, options, invalid, describedBy }: { field: MasterField; value: MasterValues[string]; options: FieldOptions; invalid: boolean; describedBy?: string }) {
  // Database-generated (e.g. DEF00001): shown for reference, no name so it is never submitted.
  if (field.generated) {
    return <input type="text" readOnly value={value === null ? "" : String(value)} placeholder="ออกให้เมื่อบันทึก" aria-describedby={describedBy} className={`${inputClass} cursor-default border-dashed text-ti-300`} />;
  }
  const common = { name: field.key, "aria-invalid": invalid || undefined, "aria-describedby": describedBy, required: field.required };
  switch (field.kind) {
    case "text":
      return <input {...common} type="text" maxLength={field.max} defaultValue={value === null ? "" : String(value)} autoComplete="off" className={inputClass} />;
    case "number":
      return <input {...common} type="number" inputMode="decimal" min={field.min} max={field.maxValue} step={field.step ?? 1} defaultValue={value === null ? "" : String(value)} className={inputClass} />;
    case "bool":
      return <input name={field.key} type="checkbox" defaultChecked={value === true} className="size-5 shrink-0 accent-ember-500" />;
    case "enum":
      return (
        <SearchSelect
          name={field.key}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          defaultValue={value === null ? "" : String(value)}
          className={inputClass}
          options={[
            { value: "", label: field.required ? "— เลือก —" : "— ไม่ระบุ —" },
            ...field.options.map((option) => ({ value: option.value, label: option.label })),
          ]}
        />
      );
    case "ref":
      return (
        <SearchSelect
          name={field.key}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          defaultValue={value === null ? "" : String(value)}
          className={inputClass}
          options={[
            { value: "", label: field.required ? "— เลือก —" : "— ไม่ระบุ —" },
            ...(options[field.key] ?? [])
              .filter((option) => option.isActive || option.value === value)
              .map((option) => ({ value: String(option.value), label: `${option.label}${option.isActive ? "" : " (ปิดใช้งาน)"}` })),
          ]}
        />
      );
  }
}

/** Create / edit form generated from the registry definition. Shows field errors from the server. */
export function MasterForm({ def, id, values, options, cancelHref, modal = false, onPendingChange }: { def: MasterDef; id: number | null; values: MasterValues; options: FieldOptions; cancelHref: string; modal?: boolean; onPendingChange?: (pending: boolean) => void }) {
  // A refusal that has no typed values (network down) keeps what was typed by reading it back from the sent form.
  const failed = (message: string, formData: FormData): MasterFormState => ({
    status: "error",
    message,
    values: parseMasterForm(def, (key) => { const value = formData.get(key); return typeof value === "string" ? value : null; }).values,
    at: Date.now(),
  });
  const { notify } = useDynamicIslandActions();
  const [state, action, pending] = useApiAction(id === null ? `/api/master/${def.slug}` : `/api/master/${def.slug}/${id}`, idle, failed, id === null ? "POST" : "PATCH");
  const base = useId();
  const current = state.status === "error" && state.values ? state.values : values;
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const title = id === null ? `เพิ่ม${def.singular}` : `แก้ไข${def.singular}`;
  const lastErrorAt = useRef<number | null>(null);
  useEffect(() => {
    onPendingChange?.(pending);
    if (pending) {
      notify({
        id: "master-save",
        tone: "loading",
        message: id === null ? `กำลังเพิ่ม${def.singular}…` : `กำลังบันทึก${def.singular}…`,
      });
    }
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange, id, def.singular, notify]);
  useEffect(() => {
    if (state.status === "error" && state.at !== lastErrorAt.current) {
      lastErrorAt.current = state.at;
      notify({
        id: "master-save",
        tone: "error",
        message: state.message,
      });
    }
  }, [state, notify]);
  return (
    // React resets a form after its action; re-keying restores what was typed when the server says no.
    <form key={state.status === "error" ? state.at : "initial"} action={action} aria-label={modal ? title : undefined} aria-labelledby={modal ? undefined : `${base}-t`} aria-busy={pending} className={modal ? "@container master-form--modal" : "@container min-w-0 space-y-5 app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-4 sm:p-5"}>
      {!modal && <h2 id={`${base}-t`} className="text-lg font-medium text-ti-50">{title}</h2>}
      <div className={modal ? "master-form-dialog-body" : "space-y-5"}>
      <div className="grid min-w-0 items-start gap-4 @min-[36rem]:grid-cols-2">
        {def.fields.map((field) => {
          const errorId = `${base}-${field.key}-e`;
          const helpId = `${base}-${field.key}-h`;
          const describedBy = [errors[field.key] ? errorId : "", field.help ? helpId : ""].filter(Boolean).join(" ") || undefined;
          const wide = field.wide ?? (field.kind === "text" && field.max > 150);
          const spanClass = wide ? "@min-[36rem]:col-span-2" : "";
          if (def.slug === "checklist-templates" && field.key === "role") {
            return (
              <fieldset key={field.key} className={`block min-w-0 space-y-1.5 text-sm text-ti-400 ${spanClass}`}>
                <legend>{field.label}{field.required && " *"}</legend>
                <TemplateRoleControl
                  name={field.key}
                  initialValue={current[field.key] === null || current[field.key] === undefined ? "" : String(current[field.key])}
                  invalid={Boolean(errors[field.key])}
                  describedBy={describedBy}
                />
                {field.help && <span id={helpId} className="block text-xs text-ti-500">{field.help}</span>}
                {errors[field.key] && <span id={errorId} className="block text-xs text-red-300">{errors[field.key]}</span>}
              </fieldset>
            );
          }
          return field.kind === "bool" ? (
            <div key={field.key} className={`min-w-0 space-y-1.5 text-sm text-ti-400 ${spanClass}`}>
              {!wide && <span className="hidden @min-[36rem]:block select-none" aria-hidden="true">&nbsp;</span>}
              <label className="flex h-11 min-w-0 cursor-pointer items-center gap-3 rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 transition-colors hover:border-carbon-500">
                <Control field={field} value={current[field.key] ?? null} options={options} invalid={false} describedBy={describedBy} />
                <span className="truncate">{field.label}</span>
              </label>
              {field.help && <span id={helpId} className="block text-xs text-ti-500">{field.help}</span>}
            </div>
          ) : (
            <label key={field.key} className={`block min-w-0 space-y-1.5 text-sm text-ti-400 ${spanClass}`}>
              <span className="block">{field.label}{field.required && " *"}</span>
              <Control field={field} value={current[field.key] ?? null} options={options} invalid={Boolean(errors[field.key])} describedBy={describedBy} />
              {field.help && <span id={helpId} className="block text-xs text-ti-500">{field.help}</span>}
              {field.kind === "ref" && !(options[field.key] ?? []).some((option) => option.isActive) && (
                <span className="block text-xs text-ember-400">ยังไม่มี{field.label}ที่ใช้งานอยู่ — เพิ่มที่หน้า{field.label}ก่อน</span>
              )}
              {errors[field.key] && <span id={errorId} className="block text-xs text-red-300">{errors[field.key]}</span>}
            </label>
          );
        })}
      </div>
      {state.status === "error" && <p role="alert" className="text-sm text-red-300">{state.message}</p>}
      </div>
      <div className={`flex flex-col gap-3 border-t border-carbon-700 pt-4 @min-[28rem]:flex-row ${modal ? "master-form-dialog-footer" : ""}`}>
        <button type="submit" disabled={pending} className="min-h-11 w-full rounded-control app-primary-action bg-ember-500 px-5 text-sm font-semibold text-carbon-900 transition-colors hover:bg-ember-400 disabled:opacity-60 @min-[28rem]:w-auto">
          {pending ? "กำลังบันทึก…" : "บันทึก"}
        </button>
        <Link href={cancelHref} scroll={false} aria-disabled={pending || undefined} onClick={(event) => { if (pending) event.preventDefault(); }} className="inline-flex min-h-11 w-full items-center justify-center rounded-control border border-ti-600 px-4 text-sm text-ti-200 hover:border-ti-400 aria-disabled:opacity-60 @min-[28rem]:w-auto">ยกเลิก</Link>
      </div>
    </form>
  );
}

const toggleIdle: ToggleState = { status: "idle" };
const toggleFailed = (message: string): ToggleState => ({ status: "error", message });

export function ToggleActive({ slug, id, active, label, className = "" }: { slug: string; id: number; active: boolean; label: string; className?: string }) {
  const { notify } = useDynamicIslandActions();
  const confirm = useConfirm();
  const [state, action, pending] = useApiAction(`/api/master/${slug}/${id}/active`, toggleIdle, toggleFailed);
  const wasPending = useRef(false);
  const targetActiveRef = useRef(!active);
  const formRef = useRef<HTMLFormElement>(null);
  const confirmedRef = useRef(false);

  useEffect(() => {
    if (pending && !wasPending.current) {
      targetActiveRef.current = !active;
      notify({
        id: `master-toggle-${id}`,
        tone: "loading",
        message: active ? "กำลังปิดใช้งาน…" : "กำลังเปิดใช้งาน…",
        detail: label,
      });
    } else if (!pending && wasPending.current) {
      if (state.status === "error") {
        notify({
          id: `master-toggle-${id}`,
          tone: "error",
          message: state.message,
          detail: label,
        });
      } else {
        notify({
          id: `master-toggle-${id}`,
          tone: "success",
          message: targetActiveRef.current ? "เปิดใช้งานแล้ว" : "ปิดใช้งานแล้ว",
          detail: label,
        });
      }
    }
    wasPending.current = pending;
  }, [pending, state, active, id, label, notify]);
  return (
    <form
      ref={formRef}
      action={action}
      className="min-w-0"
      onSubmit={(event) => {
        if (active && !confirmedRef.current) {
          event.preventDefault();
          void confirm({
            title: "ปิดใช้งานรายการนี้?",
            subject: label,
            description: "รายการเดิมที่อ้างถึงยังอยู่ แต่จะเลือกใช้ใหม่ไม่ได้",
            confirmLabel: "ปิดใช้งาน",
            tone: "danger",
          }).then((ok) => {
            if (!ok) return;
            confirmedRef.current = true;
            formRef.current?.requestSubmit();
          });
          return;
        }
        confirmedRef.current = false;
      }}
    >
      <input type="hidden" name="active" value={active ? "0" : "1"} />
      <button type="submit" disabled={pending} aria-busy={pending} aria-label={`${pending ? "กำลังเปลี่ยนสถานะ" : active ? "ปิดใช้งาน" : "เปิดใช้งาน"} ${label}`} className={`inline-flex min-h-11 max-w-full items-center justify-center rounded-control border border-ti-600 px-3 text-xs text-ti-200 hover:border-ti-400 disabled:opacity-50 ${className}`}>
        {pending ? "กำลังเปลี่ยน…" : active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
      </button>
      {state.status === "error" && <span role="alert" className="mt-2 block text-xs text-red-300">{state.message}</span>}
    </form>
  );
}
