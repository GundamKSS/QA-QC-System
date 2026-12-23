"use client";

import Link from "next/link";
import { startTransition, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  PlusIcon,
  ShieldCheckIcon,
  WarningIcon,
} from "@/components/dom/Icons";
import { useConfirm } from "@/components/feedback/ConfirmDialogProvider";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { AppBack } from "@/components/ui/AppBack";
import { InfoTip } from "@/components/ui/InfoTip";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { useApiRead } from "@/lib/api/client";
import type { Side } from "@/lib/delegations/rules";
import type { Grant, overview } from "@/lib/delegations/store";
import { Dispatch } from "@/components/delegations/Dispatch";
import {
  AvatarBadge,
  ceilTo5Min,
  dangerOutline,
  endOfWorkdayBkk,
  Feedback,
  field,
  findOverlappingGrants,
  formatDuration,
  formatRemaining,
  formatStartsIn,
  isGrantEndingSoon,
  local,
  localFromMs,
  panel,
  parseBangkokLocal,
  primary,
  progressPercent,
  secondary,
  SideBadge,
  stampRange,
  StatusBadge,
  url,
  useLiveNow,
  useSaveCall,
  type SaveResult,
} from "@/components/delegations/shared";

type Overview = Awaited<ReturnType<typeof overview>>;
type DialogState = { mode: "create"; side: Side } | { mode: "edit"; grant: Grant } | null;
type HistoryFilter = "all" | "QC" | "QA" | "revoked" | "ended";

const REASON_PRESETS = ["ลาพักร้อน", "ลาป่วย", "ไปราชการ / อบรม", "ติดประชุม"] as const;
const MAX_DURATION_MS = 30 * 86_400_000;
const currentTimeMs = () => Date.now();

/** Compact Home banner reminding an inspector they hold temporary dispatch authority. */
export function DelegationNotice() {
  const { data, error } = useApiRead<Overview>(url + "?brief=1", 30000);
  const activeCandidates = useMemo(
    () => data?.grants.filter((g) => g.state !== "revoked" && g.state !== "ended") ?? [],
    [data],
  );
  const boundaries = useMemo(
    () => activeCandidates.flatMap((g) => [Date.parse(g.start), Date.parse(g.end)]),
    [activeCandidates],
  );
  const now = useLiveNow(30_000, boundaries);
  const notices = activeCandidates.filter((g) => Date.parse(g.end) > now);
  if (error || !notices.length) return null;

  return (
    <div className="space-y-2.5" aria-live="polite">
      {notices.map((g) => {
        const endMs = Date.parse(g.end);
        const startMs = Date.parse(g.start);
        const isActive = g.state === "active";
        const isSoon = isGrantEndingSoon(g, now);
        return (
          <Link
            key={g.id}
            href="/delegations"
            className={`group flex flex-col gap-2.5 rounded-panel border px-4 py-3.5 text-sm shadow-xs transition-colors sm:flex-row sm:items-center sm:justify-between ${
              isSoon
                ? "border-amber-500/50 bg-amber-500/10 hover:border-amber-500/75 hover:bg-amber-500/14"
                : "border-ember-400/45 bg-carbon-800 hover:border-ember-400 hover:bg-ember-500/6"
            }`}
          >
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full border ${
                  isSoon
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-800"
                    : "border-ember-500/35 bg-ember-500/12 text-ember-500"
                }`}
                aria-hidden="true"
              >
                <ClockIcon className="size-4.5" />
              </span>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <SideBadge side={g.side} />
                  <strong className="text-ti-50">จ่ายงานแทน {g.issuer}</strong>
                  <StatusBadge
                    state={g.state}
                    endingSoon={isSoon}
                    label={
                      isActive
                        ? formatRemaining(endMs, now)
                        : g.state === "scheduled"
                          ? formatStartsIn(startMs, now)
                          : undefined
                    }
                  />
                </div>
                <p className="text-xs tabular-nums text-ti-300">
                  {stampRange(g.start, g.end)}
                </p>
              </div>
            </div>
            <span className="inline-flex min-h-9 shrink-0 items-center gap-1 self-end rounded-full border border-ember-500/35 bg-ember-500/10 px-3 text-xs font-semibold text-ember-400 transition-colors group-hover:bg-ember-500 group-hover:text-white sm:self-center">
              <span>{isActive ? "เปิดจ่ายงาน" : "ดูรายละเอียด"}</span>
              <ChevronRightIcon className="size-3.5" aria-hidden="true" />
            </span>
          </Link>
        );
      })}
    </div>
  );
}

export function Delegations() {
  const { data, error, reload, loading } = useApiRead<Overview>(url, 15000);
  const { notify } = useDynamicIslandActions();
  const [selected, select] = useState<number>();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

  const boundaries = useMemo(() => {
    if (!data) return undefined;
    return data.grants
      .filter((g) => g.state === "active" || g.state === "scheduled")
      .flatMap((g) => [Date.parse(g.start), Date.parse(g.end)]);
  }, [data]);
  const now = useLiveNow(30_000, boundaries);

  if (!data) {
    return error ? (
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-6 lg:p-8">
        <AppBack href="/home">หน้าหลัก</AppBack>
        <div className="mt-4">
          <LoadError message={error} onRetry={reload} />
        </div>
      </div>
    ) : (
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-6 lg:p-8">
        <CardsSkeleton label="กำลังโหลดการมอบหมาย" />
      </div>
    );
  }

  const isManager = data.manages.length > 0;
  const current = data.grants.filter((g) => g.state !== "ended" && g.state !== "revoked");
  const history = data.grants.filter((g) => g.state === "ended" || g.state === "revoked");
  const myGrants = current.filter((g) => g.mine);
  const teamGrants = current.filter((g) => !g.mine);
  const dispatchGrant = current.find(
    (g) => g.id === selected && g.mine && g.state === "active",
  );

  const firstFreeSide: Side =
    data.manages.find(
      (side) => !current.some((g) => g.side === side && g.state === "active"),
    ) ??
    data.manages[0] ??
    "QC";

  const filteredHistory = history.filter((g) => {
    if (historyFilter === "all") return true;
    if (historyFilter === "QC" || historyFilter === "QA") return g.side === historyFilter;
    return g.state === historyFilter;
  });

  const hasBothSidesInHistory =
    history.some((g) => g.side === "QC") && history.some((g) => g.side === "QA");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 text-sm text-ti-200 sm:p-6 lg:p-8">
      <PageIsland
        title={dispatchGrant ? `จ่ายงานแทน ${dispatchGrant.side}` : isManager ? "มอบหมายสิทธิ์ชั่วคราว" : "สิทธิ์ที่ได้รับมอบหมาย"}
        countLabel={dispatchGrant ? undefined : `${current.length} รายการ`}
        back={dispatchGrant ? null : { href: "/home", label: "หน้าหลัก" }}
        primaryAction={
          dispatchGrant
            ? {
                label: "กลับรายการสิทธิ์",
                shortLabel: "รายการ",
                onClick: () => select(undefined),
                icon: "arrow",
              }
            : isManager
              ? {
                  label: "มอบหมายผู้จ่ายงาน",
                  shortLabel: "มอบหมาย",
                  onClick: () => setDialog({ mode: "create", side: firstFreeSide }),
                  ariaHaspopup: "dialog",
                  icon: "plus",
                }
              : undefined
        }
      />

      {/* Page Header */}
      <div className="space-y-4">
        <AppBack href="/home">หน้าหลัก</AppBack>

        {!dispatchGrant && (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2">
                <span
                  lang="en"
                  className="font-mono text-[11px] font-semibold tracking-[0.14em] text-ember-400 uppercase"
                >
                  Temporary Delegation
                </span>
                <InfoTip label="กติกาการมอบหมายสิทธิ์ชั่วคราว" align="start">
                  จ่ายงานได้หลายใบในช่วงที่มีสิทธิ์ รวมถึงจ่ายให้ตัวเองได้ แต่ละใบจ่ายได้ครั้งเดียว
                  หากบันทึกผิดให้ติดต่อ Admin พร้อมแจ้งเลขใบงาน
                </InfoTip>
              </div>
              <h1 className="text-ti-50">
                {isManager ? "มอบหมายสิทธิ์ชั่วคราว" : "สิทธิ์ที่ได้รับมอบหมาย"}
              </h1>
              <p className="max-w-2xl text-sm text-ti-300">
                {isManager
                  ? "แต่งตั้งผู้ตรวจในฝ่ายให้ช่วยจ่ายงานแทนหัวหน้าได้ชั่วคราว ครั้งละ 1 คนต่อฝ่าย (ไม่เกิน 30 วัน)"
                  : "ดูช่วงเวลาที่คุณได้รับมอบหมายให้ช่วยจ่ายงานแทนหัวหน้า และเปิดหน้าจ่ายงานได้ทันทีเมื่อถึงเวลา"}
              </p>
            </div>

            {isManager && (
              <button
                type="button"
                onClick={() => setDialog({ mode: "create", side: firstFreeSide })}
                className={`${primary} w-full shrink-0 sm:w-auto`}
              >
                <PlusIcon className="size-4" aria-hidden="true" />
                <span>มอบหมายผู้จ่ายงาน</span>
              </button>
            )}
          </div>
        )}
      </div>

      {error && <LoadError message={error} onRetry={reload} />}

      {/* Keep dialog drafts mounted through a failed poll, while hiding stale permission cards during retry. */}
      <div className="space-y-6" hidden={!!error || loading} inert={!!error || loading}>
        {dispatchGrant ? (
          <Dispatch
            key={dispatchGrant.id}
            grant={dispatchGrant}
            back={() => select(undefined)}
          />
        ) : (
          <>
            {/* Manager Side Overview Strip */}
            {isManager && (
              <section aria-label="สถานะสิทธิ์แต่ละฝ่าย" className={`grid gap-3 ${data.manages.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {data.manages.map((side) => {
                  const activeGrant = current.find(
                    (g) => g.side === side && g.state === "active",
                  );
                  const nextScheduled = current
                    .filter((g) => g.side === side && g.state === "scheduled")
                    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
                  const suspendedGrant = current.find(
                    (g) => g.side === side && g.state === "suspended",
                  );
                  const holder = activeGrant ?? nextScheduled ?? suspendedGrant;

                  return (
                    <div
                      key={side}
                      className={`${panel} flex flex-col justify-between gap-3.5 transition-colors`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <SideBadge side={side} />
                          <span className="font-semibold text-ti-50">
                            ฝ่าย {side}
                          </span>
                        </div>
                        {activeGrant ? (
                          <StatusBadge
                            state="active"
                            endingSoon={isGrantEndingSoon(activeGrant, now)}
                          />
                        ) : nextScheduled ? (
                          <StatusBadge state="scheduled" />
                        ) : suspendedGrant ? (
                          <StatusBadge state="suspended" />
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-pass/30 bg-pass/10 px-2.5 py-0.5 text-xs font-medium text-pass">
                            <span className="size-1.5 rounded-full bg-pass" aria-hidden="true" />
                            ว่าง พร้อมมอบหมาย
                          </span>
                        )}
                      </div>

                      {holder ? (
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <AvatarBadge name={holder.delegate} side={side} />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-ti-50">
                                {holder.delegate}
                              </p>
                              <p className="truncate text-xs tabular-nums text-ti-300">
                                {holder.state === "active"
                                  ? formatRemaining(Date.parse(holder.end), now)
                                  : holder.state === "scheduled"
                                    ? formatStartsIn(Date.parse(holder.start), now)
                                    : "สิทธิ์ถูกระงับชั่วคราว"}
                              </p>
                            </div>
                          </div>
                          {(holder.owner || data.admin) && holder.state !== "suspended" ? (
                            <button
                              type="button"
                              onClick={() => setDialog({ mode: "edit", grant: holder })}
                              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-100 hover:border-ember-400 hover:text-ti-50"
                            >
                              ปรับช่วงเวลา
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDialog({ mode: "create", side })}
                              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-control border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-100 hover:border-ember-400 hover:text-ti-50"
                            >
                              ตั้งเวลาอื่น
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs text-ti-400">
                            ยังไม่มีผู้รับมอบหมายจ่ายงานแทน
                          </p>
                          <button
                            type="button"
                            onClick={() => setDialog({ mode: "create", side })}
                            className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1 rounded-control border border-ember-500/45 bg-ember-500/10 px-3 text-xs font-semibold text-ember-400 hover:bg-ember-500 hover:text-white"
                          >
                            <PlusIcon className="size-3.5" aria-hidden="true" />
                            <span>มอบหมาย {side}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* Inspector's Own Delegated Grants */}
            {myGrants.length > 0 && (
              <section aria-labelledby="my-delegations-heading" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2
                    id="my-delegations-heading"
                    className="flex items-center gap-2 text-base font-semibold text-ti-50"
                  >
                    <ShieldCheckIcon className="size-4.5 text-ember-400" aria-hidden="true" />
                    <span>สิทธิ์ที่คุณได้รับ</span>
                    <span className="rounded-full bg-ember-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-ember-400">
                      {myGrants.length}
                    </span>
                  </h2>
                </div>
                <div className="space-y-3">
                  {myGrants.map((g) => (
                    <GrantCard
                      key={g.id}
                      grant={g}
                      now={now}
                      canManage={g.owner || data.admin}
                      highlight
                      onDispatch={() => select(g.id)}
                      onEdit={() => setDialog({ mode: "edit", grant: g })}
                      onNotified={(res) =>
                        notify({
                          tone: res.status === "error" ? "error" : "success",
                          message: res.message ?? "อัปเดตสิทธิ์แล้ว",
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Team / Current Delegations */}
            {(teamGrants.length > 0 || myGrants.length === 0) && (
              <section aria-labelledby="current-delegations-heading" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2
                    id="current-delegations-heading"
                    className="text-base font-semibold text-ti-50"
                  >
                    {isManager ? "รายการมอบหมายปัจจุบัน" : myGrants.length > 0 ? "รายการอื่น" : "รายการสิทธิ์"}
                    {teamGrants.length > 0 && (
                      <span className="ml-2 rounded-full border border-carbon-700 bg-carbon-800 px-2 py-0.5 font-mono text-xs font-medium text-ti-300">
                        {teamGrants.length}
                      </span>
                    )}
                  </h2>
                </div>

                {teamGrants.length > 0 ? (
                  <div className="space-y-3">
                    {teamGrants.map((g) => (
                      <GrantCard
                        key={g.id}
                        grant={g}
                        now={now}
                        canManage={g.owner || data.admin}
                        onDispatch={() => select(g.id)}
                        onEdit={() => setDialog({ mode: "edit", grant: g })}
                        onNotified={(res) =>
                          notify({
                            tone: res.status === "error" ? "error" : "success",
                            message: res.message ?? "อัปเดตสิทธิ์แล้ว",
                          })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <div className="app-panel flex flex-col items-center gap-2.5 rounded-panel border border-dashed border-carbon-600/80 bg-carbon-800/70 px-6 py-8 text-center">
                    <span
                      className="flex size-11 items-center justify-center rounded-full border border-carbon-700 bg-carbon-900 text-ti-400"
                      aria-hidden="true"
                    >
                      <ClockIcon className="size-5.5" />
                    </span>
                    <div className="space-y-1">
                      <p className="font-semibold text-ti-50">
                        ยังไม่มีการมอบหมายที่ใช้งานอยู่หรือรอเริ่ม
                      </p>
                      <p className="max-w-md text-xs text-ti-400">
                        {isManager
                          ? "เลือกปุ่มมอบหมายของฝ่ายด้านบน หรือกด “มอบหมายผู้จ่ายงาน” เพื่อเริ่มต้น"
                          : "เมื่อหัวหน้ามอบหมายสิทธิ์จ่ายงานให้คุณ รายการและปุ่มเปิดจ่ายงานจะแสดงที่นี่ทันที"}
                      </p>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* History Accordion */}
            {history.length > 0 && (
              <section className="app-panel overflow-hidden rounded-panel border border-carbon-700 bg-carbon-800">
                <button
                  type="button"
                  aria-expanded={historyOpen}
                  aria-controls="delegation-history-panel"
                  onClick={() => setHistoryOpen((open) => !open)}
                  className="flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-carbon-750/60 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ClockIcon className="size-4.5 shrink-0 text-ti-400" aria-hidden="true" />
                    <span className="font-semibold text-ti-50">ประวัติการมอบหมาย</span>
                    <span className="rounded-full border border-carbon-700 bg-carbon-900 px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-ti-300">
                      {history.length}
                    </span>
                  </div>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className={`shrink-0 text-ti-400 transition-transform duration-200 ${historyOpen ? "rotate-180" : ""}`}
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>

                {historyOpen && (
                  <div
                    id="delegation-history-panel"
                    className="border-t border-carbon-700/80 px-4 pb-4 pt-3 sm:px-5 sm:pb-5"
                  >
                    {history.length > 2 && (
                      <div
                        role="group"
                        aria-label="กรองประวัติการมอบหมาย"
                        className="mb-3 flex flex-wrap gap-1.5"
                      >
                        {(
                          [
                            { id: "all", label: `ทั้งหมด (${history.length})` },
                            ...(hasBothSidesInHistory
                              ? [
                                  { id: "QC", label: "QC" },
                                  { id: "QA", label: "QA" },
                                ]
                              : []),
                            { id: "revoked", label: "ถอนแล้ว" },
                            { id: "ended", label: "หมดอายุ" },
                          ] as { id: HistoryFilter; label: string }[]
                        ).map((chip) => {
                          const active = historyFilter === chip.id;
                          return (
                            <button
                              key={chip.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setHistoryFilter(chip.id)}
                              className={`inline-flex min-h-10 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors ${
                                active
                                  ? "border-[#263c2e] bg-[#263c2e] text-[#fff4dd]"
                                  : "border-carbon-700 bg-carbon-900 text-ti-300 hover:border-carbon-600 hover:text-ti-50"
                              }`}
                            >
                              {chip.label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {filteredHistory.length === 0 ? (
                      <p className="py-4 text-center text-xs text-ti-400">
                        ไม่มีประวัติที่ตรงกับตัวกรองที่เลือก
                      </p>
                    ) : (
                      <ul className="divide-y divide-carbon-700/70">
                        {filteredHistory.map((g) => (
                          <li key={g.id} className="flex flex-col gap-2 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-start gap-3">
                              <AvatarBadge name={g.delegate} side={g.side} />
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <SideBadge side={g.side} />
                                  <span className="font-semibold text-ti-50">
                                    {g.delegate}
                                  </span>
                                  <StatusBadge state={g.state} />
                                </div>
                                <p className="text-xs tabular-nums text-ti-300">
                                  {stampRange(g.start, g.end)}
                                </p>
                                <p className="break-words text-xs text-ti-400">
                                  มอบหมายโดย {g.issuer}
                                  {g.reason ? ` · ${g.reason}` : ""}
                                </p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Grant Modal */}
      {dialog && (
        <GrantDialog
          data={data}
          now={now}
          mode={dialog.mode}
          initialSide={dialog.mode === "create" ? dialog.side : dialog.grant.side}
          grant={dialog.mode === "edit" ? dialog.grant : undefined}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setDialog(null);
            notify({ tone: "success", message });
          }}
        />
      )}
    </div>
  );
}

function GrantCard({
  grant: g,
  now,
  canManage,
  highlight = false,
  onDispatch,
  onEdit,
  onNotified,
}: {
  grant: Grant;
  now: number;
  canManage: boolean;
  highlight?: boolean;
  onDispatch: () => void;
  onEdit: () => void;
  onNotified: (result: SaveResult) => void;
}) {
  const confirm = useConfirm();
  const [save, pending] = useSaveCall();
  const [result, setResult] = useState<SaveResult>({ status: "idle" });

  const startMs = Date.parse(g.start);
  const endMs = Date.parse(g.end);
  const durationMs = endMs - startMs;
  const elapsedPct = g.state === "active" ? progressPercent(g.start, g.end, now) : 0;
  const isSoon = isGrantEndingSoon(g, now);

  async function handleRevoke() {
    if (pending) return;
    const ok = await confirm({
      title: "ถอนสิทธิ์จ่ายงานทันที?",
      subject: `${g.side} · ${g.delegate}`,
      description:
        "ผู้รับจะไม่สามารถเปิดหรือจ่ายใบงานแทนหัวหน้าได้อีกทันทีหลังถอนสิทธิ์ ใบงานที่จ่ายไปแล้วจะยังคงอยู่ตามเดิม",
      confirmLabel: "ถอนสิทธิ์ทันที",
      cancelLabel: "ยกเลิก",
      tone: "danger",
    });
    if (!ok) return;

    const formData = new FormData();
    formData.set("action", "revoke");
    formData.set("id", String(g.id));
    formData.set("side", g.side);

    startTransition(async () => {
      const next = await save(formData);
      setResult(next);
      onNotified(next);
    });
  }

  return (
    <article
      className={`${panel} space-y-4 ${
        highlight
          ? "border-ember-400/55 bg-carbon-800 shadow-[0_8px_28px_-18px_rgb(188_84_43/0.4)]"
          : isSoon
            ? "border-amber-500/45"
            : ""
      }`}
    >
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <AvatarBadge name={g.delegate} side={g.side} />
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <SideBadge side={g.side} />
              <h3 className="text-base font-semibold text-ti-50">{g.delegate}</h3>
              <StatusBadge state={g.state} endingSoon={isSoon} />
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm tabular-nums text-ti-200">
              <span className="inline-flex items-center gap-1.5">
                <ClockIcon className="size-3.5 shrink-0 text-ti-400" aria-hidden="true" />
                {stampRange(g.start, g.end)}
              </span>
              {Number.isFinite(durationMs) && durationMs > 0 && (
                <span className="rounded-full border border-carbon-700 bg-carbon-900 px-2 py-0.5 text-xs text-ti-300">
                  รวม {formatDuration(durationMs)}
                </span>
              )}
            </div>

            <p className="break-words text-xs text-ti-400">
              มอบหมายโดย <span className="font-medium text-ti-200">{g.issuer}</span>
              {g.reason && (
                <>
                  {" · "}
                  <span className="text-ti-300">เหตุผล: {g.reason}</span>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Live countdown pill */}
        {(g.state === "active" || g.state === "scheduled") && (
          <div
            className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border px-3 py-1 text-xs font-semibold tabular-nums ${
              isSoon
                ? "border-amber-500/45 bg-amber-500/15 text-amber-800"
                : g.state === "active"
                  ? "border-pass/30 bg-pass/10 text-pass"
                  : "border-sky-500/30 bg-sky-500/10 text-sky-800"
            }`}
          >
            <span>
              {g.state === "active"
                ? formatRemaining(endMs, now)
                : formatStartsIn(startMs, now)}
            </span>
          </div>
        )}
      </div>

      {/* Elapsed time progress bar on active grants */}
      {g.state === "active" && (
        <div
          role="progressbar"
          aria-label="ความคืบหน้าช่วงเวลามอบหมาย"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={elapsedPct}
          className="h-1.5 overflow-hidden rounded-full bg-carbon-700/70"
        >
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${
              isSoon ? "bg-amber-500" : "bg-pass"
            }`}
            style={{ width: `${elapsedPct}%` }}
          />
        </div>
      )}

      {/* Helpful explanation when suspended or scheduled */}
      {g.state === "suspended" && (
        <div className="flex items-start gap-2 rounded-control border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800">
          <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            สิทธิ์นี้ถูกระงับชั่วคราวเนื่องจากบัญชีหรือบทบาทของผู้มอบหมายหรือผู้รับมีการเปลี่ยนแปลง
            สามารถกดถอนสิทธิ์ออกได้
          </span>
        </div>
      )}

      {g.mine && g.state === "scheduled" && (
        <div className="flex items-start gap-2 rounded-control border border-sky-500/35 bg-sky-500/10 px-3 py-2.5 text-xs text-sky-800">
          <ClockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>ยังไม่ถึงเวลาเริ่มสิทธิ์ — เมื่อถึงเวลา ปุ่มเปิดหน้าจ่ายงานจะแสดงขึ้นอัตโนมัติ</span>
        </div>
      )}

      {/* Actions */}
      {((g.mine && g.state === "active") || canManage) && (
        <div className="flex flex-col gap-2 border-t border-carbon-700/75 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-auto">
            {g.mine && g.state === "active" && (
              <button
                type="button"
                onClick={onDispatch}
                className={`${primary} w-full sm:w-auto`}
              >
                <span>ดูภาระงานและจ่ายงาน {g.side}</span>
                <ChevronRightIcon className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {canManage && (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              {g.state !== "suspended" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={onEdit}
                  className={secondary}
                >
                  ปรับช่วงเวลา
                </button>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={handleRevoke}
                className={`${dangerOutline} ${g.state === "suspended" ? "col-span-2 sm:col-span-1" : ""}`}
              >
                {pending ? "กำลังถอน…" : "ถอนสิทธิ์"}
              </button>
            </div>
          )}
        </div>
      )}

      <Feedback result={result} />
    </article>
  );
}

function GrantDialog({
  data,
  now,
  mode,
  initialSide,
  grant,
  onClose,
  onSaved,
}: {
  data: Overview;
  now: number;
  mode: "create" | "edit";
  initialSide: Side;
  grant?: Grant;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isEdit = mode === "edit" && !!grant;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const confirm = useConfirm();
  const [save, pending] = useSaveCall();

  const [side, setSide] = useState<Side>(grant?.side ?? initialSide);
  const [delegate, setDelegate] = useState<string>(grant?.delegateId ?? "");
  const [start, setStart] = useState<string>(() =>
    grant ? local(grant.start) : localFromMs(ceilTo5Min(Date.now())),
  );
  const [end, setEnd] = useState<string>(() =>
    grant ? local(grant.end) : localFromMs(ceilTo5Min(Date.now()) + 3_600_000 * 4),
  );
  const [reason, setReason] = useState<string>(grant?.reason ?? "");
  const [result, setResult] = useState<SaveResult>({ status: "idle" });

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const prevOverflow = document.body.style.overflow;
    if (!el.open) el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      if (el.open) el.close();
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const candidates = useMemo(
    () =>
      data.candidates
        .filter((c) => c.side === side)
        .map((c) => ({ value: c.id, label: c.name })),
    [data.candidates, side],
  );

  const sideExisting = useMemo(
    () =>
      data.grants.filter(
        (g) =>
          g.side === side &&
          g.state !== "revoked" &&
          g.state !== "ended" &&
          g.id !== grant?.id,
      ),
    [data.grants, side, grant?.id],
  );

  const startMs = parseBangkokLocal(start);
  const endMs = parseBangkokLocal(end);
  const durationMs = startMs !== null && endMs !== null ? endMs - startMs : null;

  const overlaps = useMemo(() => {
    if (startMs === null || endMs === null || endMs <= startMs) return [];
    return findOverlappingGrants(data.grants, side, startMs, endMs, grant?.id);
  }, [data.grants, side, startMs, endMs, grant?.id]);

  const timeIssue = useMemo(() => {
    if (!start || !end) return null;
    if (startMs === null || endMs === null) return "กรุณาระบุวันและเวลาให้ถูกต้อง";
    if (endMs <= startMs) return "เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม";
    if (endMs <= now) return "เวลาสิ้นสุดต้องอยู่ในอนาคต";
    if (endMs - startMs > MAX_DURATION_MS) return "ระยะเวลามอบหมายต้องไม่เกิน 30 วัน";
    if (overlaps.length > 0) {
      return `ช่วงเวลาซ้อนกับสิทธิ์ของ ${overlaps[0].delegate} (${stampRange(overlaps[0].start, overlaps[0].end)})`;
    }
    return null;
  }, [start, end, startMs, endMs, now, overlaps]);

  const delegateName =
    grant?.delegate ??
    candidates.find((c) => c.value === delegate)?.label ??
    "";

  function applyCreatePreset(durationHours: number | "workday") {
    setResult({ status: "idle" });
    const nowMs = currentTimeMs();
    const base = ceilTo5Min(nowMs);
    setStart(localFromMs(base));
    if (durationHours === "workday") {
      const eod = endOfWorkdayBkk(nowMs);
      if (eod) setEnd(localFromMs(eod));
    } else {
      setEnd(localFromMs(base + durationHours * 3_600_000));
    }
  }

  function applyExtendPreset(addHours: number) {
    setResult({ status: "idle" });
    const nowMs = currentTimeMs();
    const anchor = Math.max(endMs ?? nowMs, nowMs);
    const candidateEnd = anchor + addHours * 3_600_000;
    const cap = startMs !== null ? startMs + MAX_DURATION_MS : candidateEnd;
    setEnd(localFromMs(Math.min(candidateEnd, cap)));
  }

  const todayEnd = endOfWorkdayBkk(now);
  const canSubmit =
    !pending &&
    !!delegate &&
    !!reason.trim() &&
    startMs !== null &&
    endMs !== null &&
    !timeIssue;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    if (!delegate) {
      setResult({ status: "error", message: `กรุณาเลือกผู้ตรวจ ${side} ที่รับหน้าที่แทน` });
      return;
    }
    if (timeIssue || startMs === null || endMs === null) {
      setResult({ status: "error", message: timeIssue ?? "กรุณาระบุช่วงเวลาให้ครบถ้วน" });
      return;
    }
    if (!reason.trim()) {
      setResult({ status: "error", message: "กรุณาระบุเหตุผลการมอบหมาย" });
      return;
    }

    const ok = await confirm({
      title: isEdit ? "ยืนยันการปรับช่วงเวลา?" : "ยืนยันการมอบหมายสิทธิ์จ่ายงาน?",
      subject: `${side} · ${delegateName}`,
      description: `ช่วงเวลา ${stampRange(new Date(startMs).toISOString(), new Date(endMs).toISOString())} (รวม ${formatDuration(endMs - startMs)}) · เหตุผล: ${reason.trim()}`,
      confirmLabel: isEdit ? "บันทึกการแก้ไข" : "ยืนยันมอบหมาย",
      cancelLabel: "กลับไปแก้ไข",
      tone: "default",
    });
    if (!ok) return;

    const formData = new FormData();
    formData.set("action", isEdit ? "edit" : "create");
    formData.set("side", side);
    formData.set("delegate", delegate);
    formData.set("start", start);
    formData.set("end", end);
    formData.set("reason", reason.trim());
    if (isEdit && grant) formData.set("id", String(grant.id));

    startTransition(async () => {
      const next = await save(formData);
      setResult(next);
      if (next.status === "done") {
        onSaved(next.message ?? "บันทึกการมอบหมายแล้ว");
      }
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !pending) onClose();
      }}
      className="m-auto w-[min(36rem,calc(100vw-1.5rem))] max-h-[90dvh] overflow-y-auto rounded-panel border border-carbon-600 bg-carbon-800 p-0 text-sm text-ti-200 shadow-2xl backdrop:bg-[#15271f]/55 backdrop:backdrop-blur-[2px]"
    >
      {/* Modal Header */}
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-carbon-700 bg-carbon-800 px-5 py-4">
        <div className="space-y-0.5">
          <h2 id={titleId} className="text-lg font-semibold text-ti-50">
            {isEdit ? "ปรับช่วงเวลาการมอบหมาย" : "มอบหมายผู้จ่ายงานชั่วคราว"}
          </h2>
          <p className="text-xs text-ti-400">
            เวลาไทย (GMT+7) · ไม่เกิน 30 วัน · ครั้งละ 1 คนต่อฝ่าย
          </p>
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={onClose}
          aria-label="ปิดหน้าต่าง"
          className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-carbon-700 bg-carbon-900 text-ti-300 hover:border-carbon-500 hover:text-ti-50 disabled:opacity-50"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5 p-5">
        {/* Side & Delegate */}
        {isEdit && grant ? (
          <div className="flex items-center gap-3 rounded-control border border-carbon-700 bg-carbon-900/75 p-3">
            <AvatarBadge name={grant.delegate} side={grant.side} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <SideBadge side={grant.side} />
                <span className="font-semibold text-ti-50">{grant.delegate}</span>
              </div>
              <p className="text-xs text-ti-400">
                ปรับได้เฉพาะช่วงเวลาและเหตุผล หากต้องการเปลี่ยนคนให้ถอนสิทธิ์แล้วสร้างใหม่
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {data.manages.length > 1 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-ti-300">ฝ่ายที่ต้องการมอบหมาย</span>
                <div className="grid grid-cols-2 gap-2">
                  {data.manages.map((s) => {
                    const selectedSide = side === s;
                    const busy = data.grants.some(
                      (g) => g.side === s && (g.state === "active" || g.state === "scheduled"),
                    );
                    return (
                      <button
                        type="button"
                        key={s}
                        aria-pressed={selectedSide}
                        disabled={pending}
                        onClick={() => {
                          setSide(s);
                          setDelegate("");
                          setResult({ status: "idle" });
                        }}
                        className={`flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-control border px-3.5 text-sm font-semibold transition-colors ${
                          selectedSide
                            ? "border-[#263c2e] bg-[#263c2e] text-[#fff4dd]"
                            : "border-carbon-600 bg-carbon-900 text-ti-100 hover:border-carbon-500"
                        }`}
                      >
                        <span className="font-mono">{s}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            selectedSide
                              ? busy
                                ? "bg-amber-400/25 text-amber-200"
                                : "bg-emerald-400/25 text-emerald-100"
                              : busy
                                ? "bg-amber-500/15 text-amber-800"
                                : "bg-pass/12 text-pass"
                          }`}
                        >
                          {busy ? "มีผู้ถือสิทธิ์" : "ว่าง"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Existing grant conflict notice for selected side */}
            {sideExisting.length > 0 && (
              <div className="flex items-start gap-2 rounded-control border border-amber-500/45 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800">
                <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold">ฝ่าย {side} มีสิทธิ์ที่เปิดอยู่แล้ว</p>
                  {sideExisting.map((g) => (
                    <p key={g.id} className="tabular-nums">
                      {g.delegate} · {stampRange(g.start, g.end)}
                    </p>
                  ))}
                  <p className="opacity-90">เลือกช่วงเวลาอื่นที่ไม่ซ้อนกัน หรือถอนสิทธิ์เดิมก่อน</p>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="delegate-picker" className="block text-xs font-medium text-ti-300">
                ผู้ตรวจ {side} ที่รับหน้าที่แทน
              </label>
              <SearchSelect
                id="delegate-picker"
                name="delegate"
                value={delegate}
                disabled={pending}
                options={candidates}
                onChange={(val) => {
                  setDelegate(val);
                  setResult({ status: "idle" });
                }}
                placeholder={candidates.length ? "— เลือกผู้ตรวจ —" : `ไม่พบผู้ตรวจฝ่าย ${side}`}
                searchPlaceholder={`พิมพ์ชื่อผู้ตรวจฝ่าย ${side}…`}
                className={field}
              />
            </div>
          </div>
        )}

        {/* Time Window */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-ti-300">
              {isEdit ? "ขยายเวลาอย่างรวดเร็ว" : "เลือกช่วงเวลาด่วน"}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {isEdit
              ? (
                  [
                    { label: "+1 ชม.", hours: 1 },
                    { label: "+4 ชม.", hours: 4 },
                    { label: "+1 วัน", hours: 24 },
                    { label: "+3 วัน", hours: 72 },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={pending}
                    onClick={() => applyExtendPreset(preset.hours)}
                    className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-100 hover:border-ember-400 hover:text-ember-400 disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))
              : (
                  [
                    { label: "1 ชม.", hours: 1 as const },
                    { label: "4 ชม.", hours: 4 as const },
                    ...(todayEnd ? [{ label: "ถึง 18:00 วันนี้", hours: "workday" as const }] : []),
                    { label: "1 วัน", hours: 24 as const },
                    { label: "3 วัน", hours: 72 as const },
                    { label: "7 วัน", hours: 168 as const },
                  ]
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={pending}
                    onClick={() => applyCreatePreset(preset.hours)}
                    className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-100 hover:border-ember-400 hover:text-ember-400 disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block min-w-0 text-xs font-medium text-ti-300">
              เริ่ม (เวลาไทย)
              <input
                type="datetime-local"
                required
                disabled={pending}
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  setResult({ status: "idle" });
                }}
                className={`${field} tabular-nums`}
              />
            </label>
            <label className="block min-w-0 text-xs font-medium text-ti-300">
              สิ้นสุด (เวลาไทย)
              <input
                type="datetime-local"
                required
                disabled={pending}
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  setResult({ status: "idle" });
                }}
                className={`${field} tabular-nums`}
              />
            </label>
          </div>

          {/* Live Thai Date Preview or Validation */}
          {start && end && (
            timeIssue ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-control border border-fail/40 bg-fail/10 px-3 py-2 text-xs font-medium text-fail"
              >
                <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{timeIssue}</span>
              </div>
            ) : (
              startMs !== null &&
              endMs !== null &&
              durationMs !== null && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-pass/30 bg-pass/8 px-3 py-2 text-xs text-ti-100">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <CheckCircleIcon className="size-4 shrink-0 text-pass" aria-hidden="true" />
                    <span>
                      {stampRange(new Date(startMs).toISOString(), new Date(endMs).toISOString())}
                    </span>
                  </span>
                  <span className="rounded-full bg-pass/15 px-2 py-0.5 font-semibold text-pass">
                    รวม {formatDuration(durationMs)}
                  </span>
                </div>
              )
            )
          )}
        </div>

        {/* Reason */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="delegation-reason" className="text-xs font-medium text-ti-300">
              เหตุผลการมอบหมาย
            </label>
            <span className="font-mono text-[11px] tabular-nums text-ti-400">
              {reason.length}/400
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REASON_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={pending}
                onClick={() => {
                  setReason(preset);
                  setResult({ status: "idle" });
                }}
                className={`inline-flex min-h-10 cursor-pointer items-center rounded-full border px-3 text-xs transition-colors ${
                  reason.trim() === preset
                    ? "border-ember-500 bg-ember-500/12 font-semibold text-ember-400"
                    : "border-carbon-700 bg-carbon-900 text-ti-300 hover:border-carbon-500 hover:text-ti-100"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          <textarea
            id="delegation-reason"
            required
            rows={2}
            maxLength={400}
            disabled={pending}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setResult({ status: "idle" });
            }}
            placeholder="เช่น หัวหน้าติดประชุม / ลาพักร้อน ระหว่างวันที่…"
            className={`${field} min-h-20 resize-y`}
          />
        </div>

        <Feedback result={result} />

        {/* Footer Actions */}
        <div className="flex flex-col-reverse gap-2 border-t border-carbon-700 pt-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className={secondary}
          >
            ยกเลิก
          </button>
          <button type="submit" disabled={!canSubmit} className={primary}>
            {pending
              ? "กำลังบันทึก…"
              : isEdit
                ? "บันทึกการปรับเวลา"
                : "บันทึกการมอบหมาย"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
