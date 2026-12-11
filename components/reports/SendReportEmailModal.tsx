"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import {
  calculateReportEmailAttachmentBytes,
  formatAttachmentSize,
  MAX_EMAIL_ATTACHMENT_BYTES,
  MAX_EMAIL_PLANS,
  parseEmailRecipients,
  type ReportEmailBundleMode,
  type ReportEmailPlanSizeEstimate,
} from "@/lib/reports/email";
import type { ReportEmailRecipientSuggestion } from "@/app/api/reports/recipients/route";

export type EmailReportTarget = {
  id: number;
  planNo: string;
  modelCode: string;
  docLabel?: string;
};

type SelectedRecipient = {
  email: string;
  label?: string;
};

function MailSendIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M22 2 11 13" />
      <path d="m22 2-7 20-4-9-9-4 20-7Z" />
    </svg>
  );
}

function MailDispatchStage({
  phase,
  stepIndex,
  targetCount,
  recipientCount,
  attachSummary,
  hasAttachments,
  hasPhotos,
}: {
  phase: "sending" | "sent";
  stepIndex: number;
  targetCount: number;
  recipientCount: number;
  attachSummary: string;
  hasAttachments: boolean;
  hasPhotos: boolean;
}) {
  const steps = hasAttachments
    ? hasPhotos
      ? [
          "กำลังจัดเตรียมรายงานและย่อขนาดรูปภาพหลักฐาน…",
          "กำลังสร้างไฟล์เอกสารทางการ FM-QA-S15…",
          `กำลังส่งอีเมลผ่าน Microsoft 365 ไปยังผู้รับ ${recipientCount} คน…`,
        ]
      : [
          "กำลังสร้างไฟล์เอกสารทางการ FM-QA-S15…",
          `กำลังส่งอีเมลผ่าน Microsoft 365 ไปยังผู้รับ ${recipientCount} คน…`,
        ]
    : [`กำลังส่งลิงก์รายงานผ่าน Microsoft 365 ไปยังผู้รับ ${recipientCount} คน…`];

  const activeStepText = steps[Math.min(stepIndex, steps.length - 1)];

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center px-4 py-10 text-center"
    >
      {/* QCheck themed visual stage */}
      <div className="relative flex size-28 items-center justify-center">
        {phase === "sending" ? (
          <>
            <span
              aria-hidden="true"
              className="absolute inset-0 animate-ping rounded-full bg-ember-500/15"
              style={{ animationDuration: "2.2s" }}
            />
            <div className="relative flex size-24 items-center justify-center rounded-full border border-ember-500/35 bg-ember-500/10 shadow-inner">
              <svg viewBox="0 0 80 80" className="size-20" aria-hidden="true">
                {/* Dashed flight arc in terracotta */}
                <path
                  d="M 14 54 Q 34 46 56 24"
                  fill="none"
                  stroke="#C2592A"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  className="mail-trail-dash"
                />
                {/* Envelope base in QCheck Forest Green */}
                <g transform="translate(10, 42)">
                  <rect x="0" y="0" width="24" height="17" rx="3" fill="#1F3D2E" opacity="0.16" stroke="#1F3D2E" strokeWidth="1.6" />
                  <path d="M 1.5 2 L 12 10 L 22.5 2" fill="none" stroke="#1F3D2E" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </g>
                {/* Flying terracotta paper plane */}
                <g className="mail-plane-fly">
                  <path
                    d="M 64 16 L 38 28 L 48 33 L 52 44 L 56 35 L 64 16 Z"
                    fill="#C2592A"
                    stroke="#8F3B17"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                  <path d="M 64 16 L 48 33" stroke="#FAF6F0" strokeWidth="1.4" strokeLinecap="round" />
                </g>
              </svg>
            </div>
          </>
        ) : (
          <div className="mail-stamp-pop flex size-24 items-center justify-center rounded-full border-2 border-pass/50 bg-pass/15 text-pass shadow-md">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="size-11" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
        )}
      </div>

      {/* Title & live status message */}
      <h3 className="mt-5 text-base font-bold text-ti-50">
        {phase === "sending" ? "กำลังส่งรายงานทางอีเมล…" : "ส่งอีเมลรายงานเรียบร้อยแล้ว!"}
      </h3>
      <p className="mt-1.5 max-w-md text-xs text-ti-300">
        {phase === "sending"
          ? activeStepText
          : `จัดส่งรายงาน ${targetCount} รายการไปยังผู้รับ ${recipientCount} คนเรียบร้อย`}
      </p>

      {/* Dispatch summary pills */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
        <span className="rounded-full border border-carbon-700 bg-carbon-800 px-2.5 py-0.5 font-mono text-ti-200">
          {targetCount} รายการ
        </span>
        <span className="rounded-full border border-ember-500/35 bg-ember-500/10 px-2.5 py-0.5 font-medium text-ember-300">
          {attachSummary}
        </span>
        <span className="rounded-full border border-carbon-700 bg-carbon-800 px-2.5 py-0.5 text-ti-200">
          ผู้รับ {recipientCount} คน
        </span>
      </div>

      {/* Smooth themed progress track */}
      <div className="mt-5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-carbon-800">
        {phase === "sending" ? (
          <div className="mail-progress-slide h-full w-1/3 rounded-full bg-ember-500" />
        ) : (
          <div className="h-full w-full rounded-full bg-pass transition-all duration-300" />
        )}
      </div>
      {phase === "sending" && (
        <p className="mt-2.5 text-[11px] text-ti-400">
          กรุณารอสักครู่ ระบบกำลังจัดส่งเอกสารทางการผ่าน Microsoft 365…
        </p>
      )}
    </div>
  );
}

type Props = {
  targets: EmailReportTarget[];
  onRemoveTarget?: (planId: number) => void;
  onClose: () => void;
  onSent?: () => void;
};

/** Reusable recipient input with live Employee email autocomplete from `[DATA_CENTER].[dbo].[Employee]`. */
function RecipientPicker({
  label,
  required,
  placeholder,
  recipients,
  onChange,
}: {
  label: string;
  required?: boolean;
  placeholder: string;
  recipients: SelectedRecipient[];
  onChange: (next: SelectedRecipient[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<ReportEmailRecipientSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/reports/recipients?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = (await res.json()) as { recipients?: ReportEmailRecipientSuggestion[] };
        setSuggestions(json.recipients ?? []);
        setOpen(true);
      } catch {
        // Ignore abort / transient lookup error — manual email typing still works
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const existingSet = new Set(recipients.map((r) => r.email.toLowerCase()));
  const filteredSuggestions =
    query.trim().length < 2
      ? []
      : suggestions.filter((s) => !existingSet.has(s.email.toLowerCase()));

  function addEmail(email: string, displayLabel?: string) {
    const norm = email.trim().toLowerCase();
    if (!norm || existingSet.has(norm)) {
      setQuery("");
      setOpen(false);
      setInputError(null);
      return;
    }
    onChange([...recipients, { email: norm, label: displayLabel }]);
    setQuery("");
    setSuggestions([]);
    setOpen(false);
    setInputError(null);
  }

  function commitRawText(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parsed = parseEmailRecipients(trimmed);
    if (!parsed.ok) {
      setInputError(`รูปแบบอีเมลไม่ถูกต้อง: ${parsed.invalid}`);
      return;
    }
    const next = [...recipients];
    for (const email of parsed.emails) {
      if (!next.some((r) => r.email === email)) {
        next.push({ email });
      }
    }
    onChange(next);
    setQuery("");
    setSuggestions([]);
    setOpen(false);
    setInputError(null);
  }

  return (
    <div className="relative space-y-1.5">
      <span className="block text-xs font-medium text-ti-300">
        {label} {required ? "*" : ""}{" "}
        <span className="font-normal text-ti-500">พิมพ์ชื่อพนักงาน รหัส หรืออีเมล (กด Enter หรือคลิกเลือก)</span>
      </span>

      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-control border border-carbon-600 bg-carbon-800 px-2.5 py-1.5 focus-within:border-ember-500">
        {recipients.map((r) => (
          <span
            key={r.email}
            className="inline-flex items-center gap-1 rounded-full border border-carbon-600 bg-carbon-900 px-2.5 py-0.5 text-[11px] text-ti-100"
          >
            <span className="max-w-[200px] truncate">
              {r.label ? `${r.label} (${r.email})` : r.email}
            </span>
            <button
              type="button"
              onClick={() => onChange(recipients.filter((item) => item.email !== r.email))}
              aria-label={`ลบ ${r.email}`}
              className="cursor-pointer text-ti-400 hover:text-ti-50"
            >
              ×
            </button>
          </span>
        ))}
        <input
          type="text"
          value={query}
          onFocus={() => {
            if (filteredSuggestions.length > 0) setOpen(true);
          }}
          onBlur={() => {
            window.setTimeout(() => {
              setOpen(false);
              if (query.trim().includes("@")) commitRawText(query);
            }, 150);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setInputError(null);
            if (val.endsWith(",") || val.endsWith(";")) {
              commitRawText(val.slice(0, -1));
            } else {
              setQuery(val);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Tab") {
              if (query.trim()) {
                e.preventDefault();
                if (filteredSuggestions.length > 0 && !query.includes("@")) {
                  const first = filteredSuggestions[0];
                  addEmail(first.email, first.fullName);
                } else {
                  commitRawText(query);
                }
              }
            } else if (e.key === "Backspace" && !query && recipients.length > 0) {
              onChange(recipients.slice(0, -1));
            }
          }}
          placeholder={recipients.length === 0 ? placeholder : "เพิ่มผู้รับ..."}
          className="min-w-[160px] flex-1 bg-transparent py-0.5 text-xs text-ti-100 placeholder-ti-500 focus:outline-none"
        />
        {loading && <span className="text-[10px] text-ti-400">ค้นหา…</span>}
      </div>

      {/* Employee Suggestion Dropdown */}
      {open && filteredSuggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 z-20 mt-1 max-h-48 overflow-y-auto rounded-control border border-carbon-600 bg-carbon-900 py-1 shadow-xl"
        >
          {filteredSuggestions.map((emp) => (
            <li key={emp.email}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addEmail(emp.email, emp.fullName);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-carbon-800"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ti-100">
                    {emp.fullName}
                    <span className="ml-1.5 font-mono text-[11px] font-normal text-ti-400">
                      ({emp.employeeNo})
                    </span>
                  </p>
                  <p className="truncate font-mono text-[11px] text-ember-400">{emp.email}</p>
                </div>
                {emp.jobTitle && (
                  <span className="shrink-0 rounded bg-carbon-800 px-2 py-0.5 text-[10px] text-ti-400">
                    {emp.jobTitle}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {inputError && <p className="text-[11px] text-fail">{inputError}</p>}
    </div>
  );
}

export function SendReportEmailModal({ targets, onRemoveTarget, onClose, onSent }: Props) {
  const { notify } = useDynamicIslandActions();
  const [toList, setToList] = useState<SelectedRecipient[]>([]);
  const [ccList, setCcList] = useState<SelectedRecipient[]>([]);
  const [subject, setSubject] = useState(() =>
    targets.length === 1
      ? `[QA & QC System] รายงานผลตรวจสอบคุณภาพ ${targets[0].planNo} · ${targets[0].modelCode}`
      : `[QA & QC System] สรุปรายงานผลตรวจสอบคุณภาพ (${targets.length} รายการ)`,
  );
  const [note, setNote] = useState("");
  const [attachExcel, setAttachExcel] = useState(true);
  const [attachPdf, setAttachPdf] = useState(true);
  const [includePhotos, setIncludePhotos] = useState(true);
  const [bundleMode, setBundleMode] = useState<ReportEmailBundleMode>("combined");
  const [estimatesById, setEstimatesById] = useState<Record<number, ReportEmailPlanSizeEstimate>>({});
  const [loadingSize, setLoadingSize] = useState(false);
  const [sendPhase, setSendPhase] = useState<"idle" | "sending" | "sent">("idle");
  const [sendStepIndex, setSendStepIndex] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const sending = sendPhase !== "idle";

  useEffect(() => {
    if (sendPhase !== "sending") return;
    const t1 = window.setTimeout(() => setSendStepIndex(1), 1400);
    const t2 = window.setTimeout(() => setSendStepIndex(2), 3200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [sendPhase]);

  const planIdsKey = targets.map((t) => t.id).join(",");

  useEffect(() => {
    if (!planIdsKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingSize(true);
      try {
        const res = await fetch(`/api/reports/email/estimate?planIds=${encodeURIComponent(planIdsKey)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = (await res.json()) as { estimates?: ReportEmailPlanSizeEstimate[] };
        if (Array.isArray(json.estimates)) {
          const nextMap: Record<number, ReportEmailPlanSizeEstimate> = {};
          for (const item of json.estimates) {
            nextMap[item.planId] = item;
          }
          setEstimatesById((prev) => ({ ...prev, ...nextMap }));
        }
      } catch {
        // Fallback estimates still compute cleanly if offline
      } finally {
        setLoadingSize(false);
      }
    }, 10);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [planIdsKey]);

  const activeEstimates: ReportEmailPlanSizeEstimate[] = targets.map(
    (t) =>
      estimatesById[t.id] ?? {
        planId: t.id,
        planNo: t.planNo,
        defectCount: 2,
        unitCount: 4,
        photoCount: 0,
        photoBytes: 0,
      },
  );

  const totalPhotosCount = activeEstimates.reduce((sum, e) => sum + e.photoCount, 0);
  const totalPhotosBytes = activeEstimates.reduce((sum, e) => sum + e.photoBytes, 0);
  const sizeCalc = calculateReportEmailAttachmentBytes(activeEstimates, {
    attachExcel,
    attachPdf,
    includePhotos,
    bundleMode,
  });
  const sizeRatioPercent = Math.min(100, Math.round((sizeCalc.totalBytes / MAX_EMAIL_ATTACHMENT_BYTES) * 100));

  const canSend =
    !sending &&
    targets.length > 0 &&
    targets.length <= MAX_EMAIL_PLANS &&
    toList.length > 0 &&
    !sizeCalc.exceedsLimit;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (targets.length === 0) {
      setErrorMsg("กรุณาเลือกรายงานอย่างน้อย 1 รายการ");
      return;
    }
    if (toList.length === 0) {
      setErrorMsg("กรุณาเลือกหรือกรอกอีเมลผู้รับอย่างน้อย 1 รายการ");
      return;
    }
    if (sizeCalc.exceedsLimit) {
      setErrorMsg(
        `ขนาดไฟล์แนบรวมเกิน 25 MB (${formatAttachmentSize(sizeCalc.totalBytes)}) กรุณาเลือกไฟล์ส่งใหม่ ลดจำนวนรายการ หรือนำรูปภาพใน PDF ออก`,
      );
      return;
    }

    setSendStepIndex(0);
    setSendPhase("sending");
    try {
      const res = await fetch("/api/reports/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planIds: targets.map((t) => t.id),
          to: toList.map((r) => r.email),
          cc: ccList.map((r) => r.email),
          subject: subject.trim() || undefined,
          note: note.trim() || undefined,
          attachExcel,
          attachPdf,
          bundleMode,
          includePhotos,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: string;
        message?: string;
        sentCount?: number;
        recipientCount?: number;
      } | null;

      if (!res.ok || json?.status !== "done") {
        setSendPhase("idle");
        setErrorMsg(json?.message ?? "ส่งอีเมลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
        return;
      }

      const attachDesc =
        attachExcel && attachPdf
          ? " · แนบ Excel + PDF"
          : attachExcel
            ? " · แนบ Excel"
            : attachPdf
              ? " · แนบ PDF"
              : " · ส่งเฉพาะลิงก์ในระบบ";

      setSendPhase("sent");
      await new Promise((resolve) => window.setTimeout(resolve, 750));

      notify({
        tone: "success",
        durationMs: 5000,
        message: `ส่งรายงาน ${json.sentCount ?? targets.length} รายการทางอีเมลเรียบร้อย`,
        detail: `ผู้รับ ${json.recipientCount ?? toList.length} คน${attachDesc}`,
      });
      onSent?.();
      onClose();
    } catch {
      setSendPhase("idle");
      setErrorMsg("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-report-email-title"
      className="app-theme-sand fixed inset-0 z-[100] flex items-center justify-center bg-white/10 p-3 backdrop-blur-md sm:p-5 print:hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) onClose();
      }}
    >
      <div className="app-panel w-full max-w-2xl max-h-[95dvh] overflow-y-auto rounded-panel border border-carbon-600 bg-carbon-900 px-5 py-3.5 shadow-[0_24px_64px_rgba(31,45,38,0.18)]">
        <div className="flex items-start justify-between gap-3 border-b border-carbon-700 pb-2.5">
          <div>
            <h2 id="send-report-email-title" className="text-base font-bold text-ti-50">
              ส่งรายงานผลการตรวจทางอีเมล ({targets.length} รายการ)
            </h2>
            <p className="mt-0.5 text-xs text-ti-400">
              ค้นหาอีเมลพนักงานจากระบบอัตโนมัติ เลือกส่งเป็นลิงก์ หรือแนบไฟล์ PDF / Excel ได้
            </p>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="ปิดหน้าต่างส่งอีเมล"
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ti-400 hover:bg-carbon-800 hover:text-ti-50"
          >
            ✕
          </button>
        </div>

        {sendPhase !== "idle" ? (
          <MailDispatchStage
            phase={sendPhase}
            stepIndex={sendStepIndex}
            targetCount={targets.length}
            recipientCount={toList.length + ccList.length}
            attachSummary={
              attachExcel && attachPdf
                ? "Excel + PDF (A4)"
                : attachExcel
                  ? "Excel (.xlsx)"
                  : attachPdf
                    ? "PDF (A4)"
                    : "เฉพาะลิงก์ในระบบ"
            }
            hasAttachments={attachExcel || attachPdf}
            hasPhotos={includePhotos && totalPhotosCount > 0}
          />
        ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-2.5">
          {/* Selected Reports Chips */}
          <div className="space-y-1">
            <span className="block text-xs font-medium text-ti-300">
              รายงานที่เลือก ({targets.length}/{MAX_EMAIL_PLANS})
            </span>
            <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto rounded-control border border-carbon-700 bg-carbon-800/60 p-1.5">
              {targets.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ember-500/40 bg-ember-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-ember-300"
                >
                  <span>
                    {t.planNo} · {t.modelCode}
                  </span>
                  {onRemoveTarget && targets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemoveTarget(t.id)}
                      aria-label={`ลบ ${t.planNo}`}
                      className="cursor-pointer text-ti-400 hover:text-ti-50"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>

          {/* To with Employee Autocomplete */}
          <RecipientPicker
            label="ถึง (To)"
            required
            placeholder="พิมพ์ชื่อพนักงาน รหัส หรืออีเมล เช่น พลอย, siwakorn..."
            recipients={toList}
            onChange={setToList}
          />

          {/* CC with Employee Autocomplete */}
          <RecipientPicker
            label="สำเนาถึง (CC) (ไม่บังคับ)"
            placeholder="พิมพ์ชื่อหรืออีเมลผู้รับสำเนา..."
            recipients={ccList}
            onChange={setCcList}
          />

          {/* Subject */}
          <label className="block space-y-1">
            <span className="block text-xs font-medium text-ti-300">หัวข้ออีเมล (Subject)</span>
            <input
              type="text"
              maxLength={200}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="h-9 w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs text-ti-100 focus:border-ember-500 focus:outline-none"
            />
          </label>

          {/* Cover Note */}
          <label className="block space-y-1">
            <span className="block text-xs font-medium text-ti-300">ข้อความเพิ่มเติมถึงผู้รับ (ไม่บังคับ)</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="เช่น ขออนุญาตส่งสรุปผลการตรวจรับสินค้าตามเอกสารแนบครับ"
              className="w-full rounded-control border border-carbon-600 bg-carbon-800 px-3 py-2 text-xs text-ti-100 placeholder-ti-500 focus:border-ember-500 focus:outline-none"
            />
          </label>

          {/* Delivery Format Options: Link (always) + Excel + PDF + Bundle Mode + Live 25 MB Size Meter */}
          <div className="space-y-2 rounded-control border border-carbon-700 bg-carbon-800/60 p-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ti-100">รูปแบบการส่งและไฟล์แนบ</span>
              <span className="rounded bg-carbon-900 px-2 py-0.5 text-[10px] text-pass">
                ✓ รวมลิงก์เปิดดูในโปรแกรมเสมอ
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2 rounded-control border border-carbon-700 bg-carbon-900/50 p-2 text-ti-200 hover:border-carbon-600">
                <input
                  type="checkbox"
                  checked={attachExcel}
                  onChange={(e) => setAttachExcel(e.target.checked)}
                  className="mt-0.5 size-4 accent-ember-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-ti-100">แนบไฟล์ Excel (.xlsx)</span>
                    {attachExcel && (
                      <span className="font-mono text-[10px] text-ti-400">
                        ~{formatAttachmentSize(sizeCalc.excelBytes)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[10px] text-ti-400">
                    {targets.length === 1
                      ? "ข้อมูลครบทุกส่วน + ฝังรูปหลักฐานในชีตเหมือน PDF"
                      : bundleMode === "combined"
                        ? `รวมเล่มเดียว (ชีตสรุป + รายแผน + รูปภาพครบ ${targets.length} แผน)`
                        : `ไฟล์สรุป 1 ไฟล์ + แยกรายแผนพร้อมรูป ${targets.length} ไฟล์`}
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2 rounded-control border border-carbon-700 bg-carbon-900/50 p-2 text-ti-200 hover:border-carbon-600">
                <input
                  type="checkbox"
                  checked={attachPdf}
                  onChange={(e) => setAttachPdf(e.target.checked)}
                  className="mt-0.5 size-4 accent-ember-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-ti-100">แนบไฟล์ PDF (.pdf) แบบ A4</span>
                    {attachPdf && (
                      <span className="font-mono text-[10px] text-ti-400">
                        ~{formatAttachmentSize(sizeCalc.pdfBytes)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[10px] text-ti-400">
                    {targets.length === 1
                      ? "เอกสารทางการ FM-QA-S15 เหมือนสั่งปริ้นท์ A4 ครบทุกส่วน"
                      : bundleMode === "combined"
                        ? `รวมเล่มเดียว (หน้าแรกสรุป + ใบ A4 ครบ ${targets.length} แผน)`
                        : `ไฟล์สรุป 1 ไฟล์ + ใบ A4 แยกรายแผน ${targets.length} ไฟล์`}
                  </p>
                </div>
              </label>
            </div>

            {/* Multi-plan packaging toggle: Combined vs Separate */}
            {targets.length > 1 && (attachExcel || attachPdf) && (
              <div className="grid grid-cols-1 gap-1.5 pt-0.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setBundleMode("combined")}
                  className={`cursor-pointer rounded-control border px-2.5 py-1.5 text-left transition ${
                    bundleMode === "combined"
                      ? "border-ember-500 bg-ember-500/15 text-ti-50"
                      : "border-carbon-700 bg-carbon-900/40 text-ti-300 hover:border-carbon-600"
                  }`}
                >
                  <div className="text-[11px] font-semibold">
                    {bundleMode === "combined" ? "◉ " : "○ "}รวมเป็นไฟล์เดียว (แนะนำ)
                  </div>
                  <div className="text-[10px] text-ti-400">หน้าแรกสรุปรวม + รายละเอียดครบทุกแผนในเล่มเดียว</div>
                </button>
                <button
                  type="button"
                  onClick={() => setBundleMode("separate")}
                  className={`cursor-pointer rounded-control border px-2.5 py-1.5 text-left transition ${
                    bundleMode === "separate"
                      ? "border-ember-500 bg-ember-500/15 text-ti-50"
                      : "border-carbon-700 bg-carbon-900/40 text-ti-300 hover:border-carbon-600"
                  }`}
                >
                  <div className="text-[11px] font-semibold">
                    {bundleMode === "separate" ? "◉ " : "○ "}แยกเป็นหลายไฟล์แนบ
                  </div>
                  <div className="text-[10px] text-ti-400">
                    ไฟล์สรุปรวม 1 ไฟล์ + แยกไฟล์รายแผนอีก {targets.length} ไฟล์
                  </div>
                </button>
              </div>
            )}

            {/* Include Evidence Photos toggle when Excel or PDF is checked */}
            {(attachExcel || attachPdf) && (
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-control border border-carbon-700/80 bg-carbon-900/40 px-2.5 py-1.5 text-[11px] text-ti-200">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includePhotos}
                    onChange={(e) => setIncludePhotos(e.target.checked)}
                    className="size-3.5 accent-ember-500"
                  />
                  <span>รวมรูปภาพหลักฐานและรูปตัวเครื่องในไฟล์แนบ (ส่วนที่ 5 ทั้งใน Excel และ PDF)</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ti-400">
                  {totalPhotosCount > 0
                    ? `${totalPhotosCount} รูป (~${formatAttachmentSize(totalPhotosBytes)})`
                    : "ไม่มีรูปแนบ"}
                </span>
              </label>
            )}

            {/* Real-time attachment size meter & 25 MB limit warning */}
            {(attachExcel || attachPdf) && (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-ti-300">
                    ขนาดไฟล์แนบรวม ({sizeCalc.fileCount} ไฟล์){loadingSize ? " · กำลังคำนวณ…" : ""}
                  </span>
                  <span
                    className={`font-mono font-semibold ${
                      sizeCalc.exceedsLimit
                        ? "text-fail"
                        : sizeRatioPercent >= 80
                          ? "text-amber-400"
                          : "text-pass"
                    }`}
                  >
                    {formatAttachmentSize(sizeCalc.totalBytes)} / 25.00 MB
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-carbon-900">
                  <div
                    className={`h-full transition-all duration-200 ${
                      sizeCalc.exceedsLimit
                        ? "bg-fail"
                        : sizeRatioPercent >= 80
                          ? "bg-amber-400"
                          : "bg-pass"
                    }`}
                    style={{ width: `${Math.max(sizeCalc.totalBytes > 0 ? 2 : 0, sizeRatioPercent)}%` }}
                  />
                </div>
                {sizeCalc.exceedsLimit && (
                  <p role="alert" className="rounded-control border border-fail/50 bg-fail/10 px-2.5 py-1.5 text-[11px] font-medium text-fail">
                    ⚠ ขนาดไฟล์แนบรวมเกินกำหนด 25 MB แล้ว ({formatAttachmentSize(sizeCalc.totalBytes)}) — กรุณาเลือกไฟล์ส่งใหม่ ลดจำนวนรายการที่เลือก หรือนำติ๊ก &ldquo;รวมรูปภาพหลักฐานใน PDF&rdquo; ออกก่อนส่ง
                  </p>
                )}
              </div>
            )}

            {!attachExcel && !attachPdf && (
              <p className="text-[11px] text-cyan-300">
                โหมดส่งเฉพาะลิงก์ (0 KB): ผู้รับจะได้รับตารางสรุปและปุ่มกดเปิดดูรายงานฉบับเต็มในระบบ QA & QC System
              </p>
            )}
          </div>

          {errorMsg && (
            <p role="alert" className="rounded-control border border-fail/50 bg-fail/10 px-3 py-2 text-xs text-fail">
              {errorMsg}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-carbon-700 pt-2.5">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="h-9 rounded-control border border-carbon-600 px-4 text-xs font-medium text-ti-300 hover:border-carbon-500 hover:text-ti-100 disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={!canSend}
              className="group inline-flex h-9 cursor-pointer items-center gap-2 rounded-control bg-ember-500 px-5 text-xs font-semibold text-black transition hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
            >
              <MailSendIcon className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              <span>ส่งอีเมล ({targets.length} รายการ)</span>
            </button>
          </div>
        </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
