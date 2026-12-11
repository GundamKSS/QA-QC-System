"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AppBack } from "@/components/ui/AppBack";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import {
  AUDIT_ACTION_GROUPS,
  auditActionLabel,
  auditQueryString,
  REPORT_EMAIL_AUDIT_GROUP,
  type AuditActionGroup,
  type AuditLogItem,
  type AuditQuery,
} from "@/lib/audit/query";
import { useAuditLogs } from "./useAuditLogs";

function formatAuditTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  return new Intl.DateTimeFormat("th-TH", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Bangkok",
  }).format(date);
}

function prettyJson(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function actionBadgeTone(action: string): string {
  if (action.includes("failure") || action.includes("lock") || action.includes("cancel") || action.includes("deactivate") || action.includes("disable") || action.includes("forbidden")) {
    return "border-rose-500/40 bg-rose-950/40 text-rose-200";
  }
  if (action === REPORT_EMAIL_AUDIT_GROUP || action.includes("success") || action.includes("open") || action.includes("create") || action.includes("activate") || action.includes("confirm") || action.includes("submit")) {
    return "border-emerald-500/40 bg-emerald-950/40 text-emerald-200";
  }
  if (action.includes("idle") || action.includes("return") || action.includes("rework") || action.includes("reset")) {
    return "border-amber-500/40 bg-amber-950/40 text-amber-200";
  }
  return "border-carbon-600 bg-carbon-900/70 text-ti-200";
}

function reportEmailDetails(item: AuditLogItem): Record<string, unknown> | null {
  if (item.action !== REPORT_EMAIL_AUDIT_GROUP && item.action !== `${REPORT_EMAIL_AUDIT_GROUP}.failure`) return null;
  try {
    const detail: unknown = JSON.parse(item.detailJson ?? "null");
    return detail && typeof detail === "object" && !Array.isArray(detail) ? detail as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function emailDetailList(value: unknown): string {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === "string").join(", ") : "";
}

function ReportEmailDetails({ detail }: { detail: Record<string, unknown> }) {
  const countText = (count: unknown) => typeof count === "number" ? `${count} คน (ประวัติเดิมไม่มีที่อยู่อีเมล)` : "—";
  const rows = [
    ["หัวข้ออีเมล", typeof detail.subject === "string" ? detail.subject : "—"],
    ["เลขรายงาน", emailDetailList(detail.planNos) || "—"],
    ["ถึง (To)", emailDetailList(detail.to) || countText(detail.toCount)],
    ["สำเนาถึง (CC)", emailDetailList(detail.cc) || countText(detail.ccCount)],
    ["ไฟล์แนบ", emailDetailList(detail.attachmentNames) || (Array.isArray(detail.attachmentNames) ? "ส่งเฉพาะลิงก์" : "—")],
  ];

  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="font-medium text-ti-400">{label}</dt>
          <dd className="min-w-0 break-words text-ti-100">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function AuditRowCard({ item }: { item: AuditLogItem }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = Boolean(item.beforeJson || item.afterJson || item.detailJson || item.userAgent || item.deviceId);
  const emailDetails = reportEmailDetails(item);
  const actorName = item.actorName || (typeof emailDetails?.senderName === "string" ? emailDetails.senderName : null);

  return (
    <li className="app-panel overflow-hidden rounded-panel border border-carbon-700 bg-carbon-800">
      <div className="flex flex-col gap-2.5 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${actionBadgeTone(item.action)}`}>
              {auditActionLabel(item.action)}
            </span>
            <span className="font-mono text-[11px] text-ti-400">{item.action}</span>
            {item.entityType && (
              <span className="rounded bg-carbon-900/80 px-2 py-0.5 font-mono text-[11px] text-ti-300">
                {item.entityType}
                {item.entityId ? `#${item.entityId}` : ""}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-medium text-ti-100">
              {actorName ? `${actorName} (${item.actorCode ?? "-"})` : (item.actorCode ?? "ไม่ระบุผู้ทำ")}
            </span>
            {item.ip && <span className="font-mono text-xs text-ti-400">IP: {item.ip}</span>}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
          <time dateTime={item.at} className="font-mono text-xs text-ti-400 whitespace-nowrap">
            {formatAuditTime(item.at)}
          </time>
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="rounded-control border border-carbon-600 bg-carbon-900/70 px-2.5 py-1 text-xs text-ember-400 transition-colors hover:border-ember-400 hover:text-ember-300 cursor-pointer"
            >
              {expanded ? "ซ่อนรายละเอียด" : "ดูรายละเอียด"}
            </button>
          )}
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="space-y-3 border-t border-carbon-700/80 bg-carbon-900/50 p-4 text-xs">
          {(item.beforeJson || item.afterJson) && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <p className="mb-1 font-medium text-ti-400">ค่าเดิม (Before)</p>
                <pre className="max-h-56 overflow-auto rounded-lg border border-carbon-700 bg-carbon-950/80 p-3 font-mono text-[11px] text-ti-200">
                  {prettyJson(item.beforeJson) ?? "—"}
                </pre>
              </div>
              <div>
                <p className="mb-1 font-medium text-ti-400">ค่าใหม่ (After)</p>
                <pre className="max-h-56 overflow-auto rounded-lg border border-carbon-700 bg-carbon-950/80 p-3 font-mono text-[11px] text-emerald-200">
                  {prettyJson(item.afterJson) ?? "—"}
                </pre>
              </div>
            </div>
          )}

          {emailDetails ? <ReportEmailDetails detail={emailDetails} /> : item.detailJson && (
            <div>
              <p className="mb-1 font-medium text-ti-400">ข้อมูลเพิ่มเติม (Detail)</p>
              <pre className="max-h-48 overflow-auto rounded-lg border border-carbon-700 bg-carbon-950/80 p-3 font-mono text-[11px] text-ti-200">
                {prettyJson(item.detailJson)}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-ti-400">
            <span>Log ID: #{item.id}</span>
            {item.deviceId && <span>Device: {item.deviceId}</span>}
            {item.userAgent && <span className="truncate max-w-full">UA: {item.userAgent}</span>}
          </div>
        </div>
      )}
    </li>
  );
}

export function AuditLogView({ query, showReportEmail }: { query: AuditQuery; showReportEmail: boolean }) {
  const router = useRouter();
  const { collapse } = useDynamicIslandActions();
  const { data, loading, error, reload } = useAuditLogs(query);
  const actionGroups = AUDIT_ACTION_GROUPS.filter((group) => showReportEmail || group.value !== REPORT_EMAIL_AUDIT_GROUP);

  const [q, setQ] = useState(query.q);
  const [prevPropQ, setPrevPropQ] = useState(query.q);
  if (query.q !== prevPropQ) {
    setPrevPropQ(query.q);
    setQ(query.q);
  }
  const group = query.group;
  const from = query.from;
  const to = query.to;
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navigate = useCallback(
    (next: AuditQuery, replace = true) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const href = `/admin/audit${auditQueryString(next)}`;
      if (replace) router.replace(href, { scroll: false });
      else router.push(href);
    },
    [router],
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function scheduleQuery(nextQ: string) {
    setQ(nextQ);
    if (composing.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      navigate({ q: nextQ.trim(), group, from, to, page: 1 });
    }, 250);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    navigate({ q: q.trim(), group, from, to, page: 1 });
  }

  function handleReset() {
    setQ("");
    navigate({ q: "", group: "", from: "", to: "", page: 1 });
  }

  const hasFilters = Boolean(query.q || query.group || query.from || query.to);
  const auditFilterCount =
    (query.q ? 1 : 0) + (query.group ? 1 : 0) + (query.from ? 1 : 0) + (query.to ? 1 : 0);
  const activeGroupLabel = query.group
    ? actionGroups.find((g) => g.value === query.group)?.label
    : undefined;

  return (
    <div className="min-w-0 w-full space-y-5 p-4 sm:p-6 lg:p-8">
      <PageIsland
        back={{ href: "/home", label: "หน้าหลัก" }}
        title="Audit Log"
        statusBadge={
          activeGroupLabel
            ? { label: activeGroupLabel, tone: "warning" }
            : data
              ? { label: `${data.total.toLocaleString("th-TH")} รายการ`, tone: "neutral" }
              : undefined
        }
        hideExpandButton
        activeFilterCount={auditFilterCount}
        primaryAction={{
          label: loading ? "กำลังโหลด…" : "รีเฟรช",
          shortLabel: "รีเฟรช",
          icon: "none",
          onClick: reload,
        }}
        expandedContent={
          <div className="space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {actionGroups.map((g) => (
                <button
                  key={g.value || "all"}
                  type="button"
                  onClick={() => navigate({ q: q.trim(), group: g.value as AuditActionGroup, from, to, page: 1 })}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    group === g.value
                      ? "bg-ember-500 font-semibold text-white"
                      : "border border-carbon-700/60 bg-carbon-900/45 text-ti-200 hover:bg-carbon-700/40"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="search"
                value={q}
                onChange={(e) => scheduleQuery(e.target.value)}
                placeholder="ค้นหารหัสพนักงาน, ชื่อ, Action, IP…"
                className="h-9 min-w-0 flex-1 rounded-full border border-carbon-700 bg-carbon-900/70 px-3 text-xs text-ti-100 placeholder:text-ti-500"
              />
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    handleReset();
                    collapse();
                  }}
                  className="h-9 shrink-0 cursor-pointer rounded-full border border-carbon-700 px-3 text-[11px] font-medium text-ti-300 hover:border-ember-500/50 hover:text-ember-500"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>
          </div>
        }
      />
      <AppBack href="/home">กลับหน้าหลัก</AppBack>

      <header className="space-y-2 border-b border-carbon-700/70 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p lang="en" className="font-mono text-xs tracking-[0.14em] text-ember-400 uppercase">
              Audit Trail · Append-Only
            </p>
            <h1 className="text-2xl font-medium text-ti-50">ประวัติการใช้งานระบบ (Audit Log)</h1>
            <p className="text-sm text-ti-400">
              บันทึกการใช้งาน แผน ใบงาน ผลตรวจ ข้อมูลหลัก และสิทธิ์ผู้ใช้ (ลบ/แก้ไขไม่ได้)
            </p>
          </div>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="app-metal-action min-h-10 rounded-control border border-carbon-600 bg-carbon-800 px-3.5 text-sm text-ti-200 transition-colors hover:border-ti-400 hover:text-ti-50 disabled:opacity-50 cursor-pointer"
          >
            {loading ? "กำลังโหลด…" : "รีเฟรช"}
          </button>
        </div>
      </header>

      {/* Filters */}
      <form
        onSubmit={handleSubmit}
        className="app-panel space-y-3 rounded-panel border border-carbon-700 bg-carbon-800 p-4"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label htmlFor="audit-q" className="mb-1 block text-xs text-ti-400">
              ค้นหา (รหัสพนักงาน / ชื่อ / Action / เลขรายการ / IP)
            </label>
            <input
              id="audit-q"
              type="search"
              value={q}
              onChange={(e) => scheduleQuery(e.target.value)}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={(e) => {
                composing.current = false;
                scheduleQuery(e.currentTarget.value);
              }}
              maxLength={100}
              placeholder="เช่น TRW1001, F0001, plan.open, 192.168..."
              className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="audit-group" className="mb-1 block text-xs text-ti-400">
              หมวดเหตุการณ์
            </label>
            <select
              id="audit-group"
              value={group}
              onChange={(e) => {
                const next = e.target.value as AuditActionGroup;
                navigate({ q: q.trim(), group: next, from, to, page: 1 });
              }}
              className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 focus:border-ember-500 focus:outline-none"
            >
              {actionGroups.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="audit-from" className="mb-1 block text-xs text-ti-400">
                ตั้งแต่วันที่
              </label>
              <input
                id="audit-from"
                type="date"
                value={from}
                onChange={(e) => {
                  navigate({ q: q.trim(), group, from: e.target.value, to, page: 1 });
                }}
                className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-50 focus:border-ember-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="audit-to" className="mb-1 block text-xs text-ti-400">
                ถึงวันที่
              </label>
              <input
                id="audit-to"
                type="date"
                value={to}
                onChange={(e) => {
                  navigate({ q: q.trim(), group, from, to: e.target.value, page: 1 });
                }}
                className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2 text-xs text-ti-50 focus:border-ember-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs text-ti-400">
            {data
              ? `พบทั้งหมด ${data.total.toLocaleString("th-TH")} รายการ (หน้า ${data.page} / ${data.totalPages})`
              : "กำลังโหลดรายการ…"}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={handleReset}
              className="min-h-9 rounded-control border border-carbon-600 px-3 text-xs text-ti-300 hover:border-ti-400 hover:text-ti-50 cursor-pointer"
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>
      </form>

      {error && <LoadError message={error} onRetry={reload} />}

      {loading && !data ? (
        <CardsSkeleton label="กำลังโหลดประวัติการใช้งานระบบ" />
      ) : data && !data.dbAvailable ? (
        <div className="app-panel rounded-panel border border-amber-500/40 bg-carbon-800 p-6 text-center text-sm text-amber-200">
          โหมดสาธิตไม่มีฐานข้อมูล SQL Server — Audit Log จะแสดงรายการเมื่อเชื่อมต่อฐานข้อมูลจริง
        </div>
      ) : data && data.items.length > 0 ? (
        <div className={`space-y-4 ${loading ? "opacity-60 transition-opacity" : ""}`}>
          <ul aria-label="รายการประวัติการใช้งาน" className="space-y-3">
            {data.items.map((item) => (
              <AuditRowCard key={item.id} item={item} />
            ))}
          </ul>

          {data.totalPages > 1 && (
            <nav aria-label="แบ่งหน้า Audit Log" className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => navigate({ ...query, page: data.page - 1 })}
                className="min-h-10 rounded-control border border-carbon-600 bg-carbon-800 px-4 text-sm text-ti-200 hover:border-ti-400 disabled:cursor-default disabled:opacity-40 cursor-pointer"
              >
                ← หน้าก่อนหน้า
              </button>
              <span className="font-mono text-xs text-ti-400">
                หน้า {data.page} / {data.totalPages}
              </span>
              <button
                type="button"
                disabled={data.page >= data.totalPages}
                onClick={() => navigate({ ...query, page: data.page + 1 })}
                className="min-h-10 rounded-control border border-carbon-600 bg-carbon-800 px-4 text-sm text-ti-200 hover:border-ti-400 disabled:cursor-default disabled:opacity-40 cursor-pointer"
              >
                หน้าถัดไป →
              </button>
            </nav>
          )}
        </div>
      ) : !error ? (
        <div className="app-panel rounded-panel border border-carbon-700 bg-carbon-800 px-6 py-12 text-center">
          <h2 className="text-base font-medium text-ti-100">ไม่พบรายการที่ตรงกับเงื่อนไข</h2>
          <p className="mt-1 text-sm text-ti-400">ลองเปลี่ยนคำค้นหาหรือช่วงวันที่เพื่อดูประวัติเพิ่มเติม</p>
        </div>
      ) : null}
    </div>
  );
}
