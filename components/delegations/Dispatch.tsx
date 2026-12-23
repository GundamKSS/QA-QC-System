"use client";

import { startTransition, useMemo, useState } from "react";
import {
  CheckCircleIcon,
  ChevronRightIcon,
  ClockIcon,
  SearchIcon,
  WarningIcon,
} from "@/components/dom/Icons";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { useApiRead } from "@/lib/api/client";
import type { dispatchOptions } from "@/lib/delegations/dispatch";
import { correctionNotice, reconcileTargets } from "@/lib/delegations/rules";
import type { Grant } from "@/lib/delegations/store";
import {
  MAX_ASSIGNEES,
  rotateAssigneeTargets,
  splitAssigneeTargets,
  stepAssigneeTarget,
  teamMax,
  thaiToday,
  workloadOf,
  type WorkloadLevel,
} from "@/lib/plans/rules";
import {
  Feedback,
  field,
  formatRemaining,
  panel,
  primary,
  secondary,
  SideBadge,
  stampDate,
  stampRange,
  url,
  useLiveNow,
  useSaveCall,
  type SaveResult,
} from "@/components/delegations/shared";

type Options = Awaited<ReturnType<typeof dispatchOptions>>;

const WORKLOAD_TONE: Record<WorkloadLevel, { text: string; bar: string }> = {
  LOW: { text: "text-pass", bar: "bg-pass/25 border-r-2 border-pass" },
  MID: { text: "text-ember-400", bar: "bg-ember-500/25 border-r-2 border-ember-500" },
  HIGH: { text: "text-fail", bar: "bg-fail/25 border-r-2 border-fail" },
};

function makeRequestToken(): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function Dispatch({ grant, back }: { grant: Grant; back: () => void }) {
  const { data, error, reload, loading } = useApiRead<Options>(
    `${url}?id=${grant.id}&side=${grant.side}`,
    15000,
  );
  const boundaries = useMemo(() => [Date.parse(grant.end)], [grant.end]);
  const now = useLiveNow(30_000, boundaries);
  const [round, setRound] = useState(0);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <button type="button" className={`${secondary} self-start`} onClick={back}>
          ← กลับรายการสิทธิ์
        </button>

        <div className="flex flex-wrap items-center gap-2 rounded-control border border-ember-400/40 bg-carbon-800 px-3.5 py-2 text-xs">
          <SideBadge side={grant.side} />
          <span className="font-medium text-ti-100">
            จ่ายงานแทน <strong>{grant.issuer}</strong>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-ember-500/12 px-2 py-0.5 font-semibold tabular-nums text-ember-400">
            <ClockIcon className="size-3" aria-hidden="true" />
            {formatRemaining(Date.parse(grant.end), now)}
          </span>
        </div>
      </div>

      <p className="text-xs tabular-nums text-ti-400">
        ช่วงสิทธิ์: {stampRange(grant.start, grant.end)}
      </p>

      {error && <LoadError message={error} onRetry={reload} />}

      {data ? (
        <div hidden={!!error || loading} inert={!!error || loading}>
          <Assignment
            key={round}
            options={data}
            onBack={back}
            onNext={() => {
              reload();
              setRound((n) => n + 1);
            }}
          />
        </div>
      ) : (
        !error && <CardsSkeleton label="กำลังโหลดภาระงาน" />
      )}
    </div>
  );
}

function Assignment({
  options,
  onBack,
  onNext,
}: {
  options: Options;
  onBack: () => void;
  onNext: () => void;
}) {
  const { id, side, plans, people } = options;
  const qc = side === "QC";
  const hasPlans = plans.length > 0;
  const maxPeople = qc ? MAX_ASSIGNEES : 5;
  const { notify } = useDynamicIslandActions();
  const [save, pending] = useSaveCall();

  const [planId, choose] = useState("");
  const [called, setCalled] = useState("");
  const [date, setDate] = useState(() => thaiToday(new Date()));
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(false);
  const [token, setToken] = useState("");
  const [result, setResult] = useState<SaveResult>({ status: "idle" });
  const [previousPeople, setPreviousPeople] = useState(people);
  const [removed, setRemoved] = useState<string[]>([]);

  if (previousPeople !== people) {
    setPreviousPeople(people);
    const change = reconcileTargets(targets, previousPeople, people);
    if (change) {
      setTargets(change.kept);
      setRemoved(change.names);
      setReview(false);
    }
  }

  const plan = plans.find((p) => String(p.id) === planId);
  const selected = people.filter((p) => Object.hasOwn(targets, p.id));
  const numericTargets = selected.map((p) => {
    const raw = (targets[p.id] ?? "").trim();
    const n = Number(raw);
    return raw && Number.isInteger(n) && n > 0 ? n : 0;
  });
  const total = numericTargets.reduce((sum, n) => sum + n, 0);
  const required = qc ? Number(called) : (plan?.need ?? 0);
  const minimum = plan?.minimum ?? 1;
  const maxSelectable = Math.min(
    maxPeople,
    people.length,
    ...(required > 0 ? [Math.floor(required)] : []),
  );
  const limitedByUnits =
    required > 0 && maxSelectable === Math.floor(required) && Math.floor(required) < Math.min(maxPeople, people.length);
  const validCalled =
    !qc ||
    (!!date &&
      !!plan &&
      Number.isInteger(required) &&
      required >= minimum &&
      required <= plan.remaining);

  const valid =
    !!plan &&
    !!required &&
    required > 0 &&
    total === required &&
    selected.length > 0 &&
    selected.length === Object.keys(targets).length &&
    numericTargets.every((n) => n >= 1) &&
    validCalled;

  const planOptions = useMemo(
    () =>
      plans.map((p) => ({
        value: String(p.id),
        label: `${p.number} · ${p.model}${qc ? ` (เหลือ ${p.remaining} เครื่อง)` : p.need ? ` (สุ่ม ${p.need} เครื่อง)` : ""}`,
        keywords: `${p.number} ${p.model} ${p.aql ?? ""}`,
      })),
    [plans, qc],
  );

  const maxPending = useMemo(
    () => Math.max(teamMax(people.map((p) => p.pending)), 1),
    [people],
  );

  const filteredPeople = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return people;
    return people.filter((p) => p.name.toLowerCase().includes(needle));
  }, [people, query]);

  const idleCount = people.filter((p) => p.orders === 0).length;

  const evenSplit =
    required > 0 && selected.length > 0 ? splitAssigneeTargets(required, selected.length) : [];
  const isAlreadyEven =
    evenSplit.length > 0 && numericTargets.every((val, idx) => val === evenSplit[idx]);
  const hasRemainder =
    selected.length >= 2 && required > 0 && required % selected.length !== 0;

  function applyTargetsFor(ids: readonly string[], vals: readonly number[]) {
    const next: Record<string, string> = {};
    ids.forEach((uid, idx) => {
      next[uid] = String(vals[idx] ?? 1);
    });
    setTargets(next);
  }

  function togglePerson(personId: string) {
    setResult({ status: "idle" });
    setRemoved([]);
    if (Object.hasOwn(targets, personId)) {
      const nextIds = selected.map((p) => p.id).filter((uid) => uid !== personId);
      if (required > 0 && nextIds.length > 0 && nextIds.length <= required) {
        applyTargetsFor(nextIds, splitAssigneeTargets(required, nextIds.length));
      } else {
        const next = { ...targets };
        delete next[personId];
        setTargets(next);
      }
      return;
    }
    if (selected.length >= maxSelectable) return;
    const nextIds = [...selected.map((p) => p.id), personId];
    if (required > 0 && nextIds.length <= required) {
      applyTargetsFor(nextIds, splitAssigneeTargets(required, nextIds.length));
    } else {
      setTargets({ ...targets, [personId]: "1" });
    }
  }

  function handleSplitEvenly() {
    if (!selected.length || required <= 0) return;
    applyTargetsFor(
      selected.map((p) => p.id),
      splitAssigneeTargets(required, selected.length),
    );
  }

  function handleRotateRemainder() {
    if (selected.length < 2 || required <= 0) return;
    const base = total === required && numericTargets.every((n) => n >= 1) ? numericTargets : evenSplit;
    applyTargetsFor(
      selected.map((p) => p.id),
      rotateAssigneeTargets(base),
    );
  }

  function handleStep(slotIdx: number, delta: 1 | -1) {
    if (required <= 0) return;
    const base = numericTargets.map((n) => (n >= 1 ? n : 1));
    applyTargetsFor(
      selected.map((p) => p.id),
      stepAssigneeTarget(base, slotIdx, delta, required),
    );
  }

  const calledIssue =
    qc && plan && called.trim()
      ? !Number.isInteger(required)
        ? "จำนวนเรียกเข้าต้องเป็นจำนวนเต็ม"
        : required < minimum
          ? `ต้องเรียกเข้าอย่างน้อย ${minimum} เครื่อง`
          : required > plan.remaining
            ? `เรียกเข้าได้ไม่เกิน ${plan.remaining} เครื่อง`
            : null
      : null;

  const blockerHint = !plan
    ? "เลือกแผนที่ต้องการจ่ายงาน"
    : !qc && !plan.need
      ? "แผนนี้ยังไม่มีเกณฑ์ AQL ที่ใช้ได้"
      : qc && !called.trim()
        ? "ระบุจำนวนเรียกเข้า"
        : calledIssue
          ? calledIssue
          : qc && !date
            ? "ระบุวันที่เรียกเข้า"
            : selected.length === 0
              ? "เลือกผู้ตรวจอย่างน้อย 1 คน"
              : total < required
                ? `ยังขาดอีก ${required - total} เครื่อง`
                : total > required
                  ? `เกินจำนวนอยู่ ${total - required} เครื่อง`
                  : !numericTargets.every((n) => n >= 1)
                    ? "จำนวนเครื่องต่อคนต้องมากกว่า 0"
                    : null;

  async function handleConfirmSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!review || !valid || pending || !plan) return;
    const formData = new FormData();
    formData.set("action", "dispatch");
    formData.set("id", String(id));
    formData.set("side", side);
    formData.set("planId", String(plan.id));
    formData.set("confirmed", "yes");
    formData.set("requestId", token);
    if (qc) {
      formData.set("calledDate", date);
      formData.set("calledQty", String(required));
    }
    for (const p of selected) {
      formData.append("inspector", p.id);
      formData.set(`qty_${p.id}`, targets[p.id]);
    }

    startTransition(async () => {
      const next = await save(formData);
      setResult(next);
      notify({
        tone: next.status === "error" ? "error" : "success",
        message: next.message ?? (next.status === "done" ? "จ่ายงานสำเร็จ" : "จ่ายงานไม่สำเร็จ"),
      });
    });
  }

  if (result.status === "done") {
    return (
      <section className={`${panel} flex flex-col items-center gap-4 py-8 text-center`}>
        <span
          className="flex size-14 items-center justify-center rounded-full border border-pass/35 bg-pass/12 text-pass"
          aria-hidden="true"
        >
          <CheckCircleIcon className="size-7" />
        </span>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-ti-50">จ่ายงาน {side} สำเร็จแล้ว</h2>
          <p className="font-medium text-pass">{result.message}</p>
        </div>
        <p className="max-w-md rounded-control border border-carbon-700 bg-carbon-900/70 px-4 py-3 text-xs text-ti-300">
          {correctionNotice[side]}
        </p>
        <div className="flex w-full flex-col gap-2 pt-2 sm:w-auto sm:flex-row">
          <button type="button" className={secondary} onClick={onBack}>
            กลับรายการสิทธิ์
          </button>
          <button type="button" className={primary} disabled={pending} onClick={onNext}>
            จ่ายใบงานถัดไป
          </button>
        </div>
      </section>
    );
  }

  return (
    <form className="space-y-4" onSubmit={handleConfirmSubmit}>
      {/* Stepper */}
      <ol aria-label="ขั้นตอนการจ่ายงาน" className="grid grid-cols-2 gap-2">
        <li
          className={`flex items-center gap-2 rounded-control border px-2.5 py-2 text-xs font-semibold sm:px-3 ${
            !review
              ? "border-[#263c2e] bg-[#263c2e] text-[#fff4dd]"
              : "border-pass/35 bg-pass/10 text-pass"
          }`}
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-current font-mono text-[11px]">
            {review ? "✓" : "1"}
          </span>
          <span className="truncate sm:hidden">เลือกแผน &amp; คน</span>
          <span className="hidden truncate sm:inline">เลือกแผนและจัดสรรคน</span>
        </li>
        <li
          className={`flex items-center gap-2 rounded-control border px-2.5 py-2 text-xs font-semibold sm:px-3 ${
            review
              ? "border-[#263c2e] bg-[#263c2e] text-[#fff4dd]"
              : "border-carbon-700 bg-carbon-800 text-ti-400"
          }`}
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-current font-mono text-[11px]">
            2
          </span>
          <span className="truncate sm:hidden">ตรวจสอบ &amp; ยืนยัน</span>
          <span className="hidden truncate sm:inline">ตรวจสอบและยืนยัน</span>
        </li>
      </ol>

      {!review ? (
        <>
          {/* Step 1A: Plan & Qty */}
          <section className={`${panel} space-y-4`}>
            <h2 className="text-base font-semibold text-ti-50">
              {qc ? "1. เลือกแผนและจำนวนเรียกเข้า QC" : "1. เลือกแผนที่รอจ่ายงาน QA"}
            </h2>

            {plans.length === 0 ? (
              <div className="rounded-control border border-dashed border-carbon-600 bg-carbon-900/50 p-4 text-center text-xs text-ti-400">
                ไม่มีแผนที่พร้อมจ่ายงาน {side} ในขณะนี้
              </div>
            ) : (
              <div className="space-y-1">
                <label htmlFor="dispatch-plan-picker" className="block text-xs font-medium text-ti-300">
                  แผนที่พร้อมจ่ายงาน ({plans.length} แผน)
                </label>
                <SearchSelect
                  id="dispatch-plan-picker"
                  name="planId"
                  value={planId}
                  options={planOptions}
                  onChange={(val) => {
                    choose(val);
                    setCalled("");
                    setTargets({});
                    setRemoved([]);
                    setResult({ status: "idle" });
                  }}
                  placeholder="— เลือกแผน —"
                  searchPlaceholder="ค้นหาเลขแผนหรือรุ่นสินค้า…"
                  className={field}
                />
              </div>
            )}

            {plan &&
              (qc ? (
                <div className="space-y-4 border-t border-carbon-700/75 pt-4">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-control border border-carbon-700 bg-carbon-900/75 p-2.5 text-center sm:p-3">
                      <p className="text-[11px] text-ti-400">เรียกเข้าขั้นต่ำ</p>
                      <p className="font-mono text-lg font-semibold tabular-nums text-ti-50">
                        {minimum.toLocaleString("th-TH")}
                      </p>
                    </div>
                    <div className="rounded-control border border-carbon-700 bg-carbon-900/75 p-2.5 text-center sm:p-3">
                      <p className="text-[11px] text-ti-400">คงเหลือ</p>
                      <p className="font-mono text-lg font-semibold tabular-nums text-ember-400">
                        {plan.remaining.toLocaleString("th-TH")}
                      </p>
                    </div>
                    <div className="rounded-control border border-carbon-700 bg-carbon-900/75 p-2.5 text-center sm:p-3">
                      <p className="text-[11px] text-ti-400">เหลือเป้าตรวจ</p>
                      <p className="font-mono text-lg font-semibold tabular-nums text-pass">
                        {(plan.need ?? 0).toLocaleString("th-TH")}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block min-w-0 text-xs font-medium text-ti-300">
                      วันที่เรียกเข้า
                      <input
                        className={`${field} tabular-nums`}
                        required
                        name="calledDate"
                        type="date"
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                      />
                    </label>
                    <div className="min-w-0 space-y-1.5">
                      <label className="block text-xs font-medium text-ti-300">
                        จำนวนเรียกเข้า (เครื่อง)
                        <input
                          className={`${field} font-mono tabular-nums`}
                          required
                          inputMode="numeric"
                          name="calledQty"
                          type="number"
                          min={minimum}
                          max={plan.remaining}
                          value={called}
                          placeholder={`${minimum} – ${plan.remaining}`}
                          onChange={(e) => {
                            setCalled(e.target.value);
                            setResult({ status: "idle" });
                          }}
                        />
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCalled(String(minimum))}
                          className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-200 hover:border-ember-400 hover:text-ember-400"
                        >
                          ขั้นต่ำ ({minimum})
                        </button>
                        {plan.remaining !== minimum && (
                          <button
                            type="button"
                            onClick={() => setCalled(String(plan.remaining))}
                            className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-carbon-600 bg-carbon-900 px-3 text-xs font-medium text-ti-200 hover:border-ember-400 hover:text-ember-400"
                          >
                            ทั้งหมด ({plan.remaining})
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {calledIssue && (
                    <p role="alert" className="text-xs font-medium text-fail">
                      {calledIssue}
                    </p>
                  )}
                </div>
              ) : plan.need ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-sky-500/35 bg-sky-500/10 px-4 py-3">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-sky-800">
                    <span className="rounded-full bg-sky-600 px-2 py-0.5 font-mono text-white">
                      AQL {plan.aql}
                    </span>
                    <span>ยอดสุ่มตรวจตามเกณฑ์</span>
                  </span>
                  <strong className="font-mono text-lg tabular-nums text-sky-800">
                    {plan.need.toLocaleString("th-TH")} เครื่อง
                  </strong>
                </div>
              ) : (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-control border border-amber-500/45 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800"
                >
                  <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>แผนนี้ยังไม่มีเกณฑ์ AQL ที่ใช้งานได้ กรุณาติดต่อ Admin</span>
                </div>
              ))}
          </section>

          {/* Step 1B: Team Workload & Allocation */}
          <section className={`${panel} space-y-4`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className="text-base font-semibold text-ti-50">
                  {hasPlans
                    ? `2. เลือกผู้ตรวจทีม ${side} (${people.length} คน)`
                    : `2. ภาระงานทีม ${side} (${people.length} คน)`}
                </h2>
                <p className="text-xs text-ti-400">
                  {hasPlans
                    ? `ว่าง ${idleCount} คน · เลือกได้สูงสุด ${maxSelectable} คน${limitedByUnits ? " (ตามจำนวนเครื่อง)" : ""} · ยอดคงเหลือนับเฉพาะโควตารายคนของใบงานที่ยังเปิดอยู่`
                    : `ว่าง ${idleCount} คน · แสดงภาพรวมภาระงานได้อย่างเดียวจนกว่าจะมีแผนพร้อมจ่ายงาน ${side}`}
                </p>
              </div>
            </div>

            {/* Live Allocation Summary + 1-tap split */}
            {hasPlans && (
              <div className="space-y-2.5 rounded-control border border-carbon-700 bg-carbon-900/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-ti-200">
                  เลือกแล้ว <strong className="font-mono">{selected.length}</strong> / {maxSelectable} คน
                  {selected.length > maxSelectable && maxSelectable > 0 && (
                    <span className="ml-1.5 text-fail">
                      (เกิน {selected.length - maxSelectable} คน)
                    </span>
                  )}
                  {selected.length === maxSelectable && limitedByUnits && (
                    <span className="ml-1.5 text-ti-400">
                      (ครบตามจำนวนเครื่อง)
                    </span>
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-ti-400">จัดสรรแล้ว:</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      required > 0 && total === required
                        ? "text-pass"
                        : total > required && required > 0
                          ? "text-fail"
                          : "text-ember-400"
                    }`}
                  >
                    {total} / {required > 0 ? required : "–"} เครื่อง
                  </span>
                  {required > 0 && selected.length > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        total === required
                          ? "bg-pass/15 text-pass"
                          : total > required
                            ? "bg-fail/15 text-fail"
                            : "bg-ember-500/15 text-ember-400"
                      }`}
                    >
                      {total === required
                        ? "✓ ครบพอดี"
                        : total > required
                          ? `เกิน ${total - required}`
                          : `ขาด ${required - total}`}
                    </span>
                  )}
                </div>
              </div>

              {selected.length > 0 && required > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-t border-carbon-700/70 pt-2.5">
                  <button
                    type="button"
                    onClick={handleSplitEvenly}
                    className={`inline-flex min-h-10 cursor-pointer items-center rounded-control border px-3 text-xs font-semibold transition-colors ${
                      isAlreadyEven
                        ? "border-pass/40 bg-pass/10 text-pass hover:bg-pass/15"
                        : "border-ember-500 bg-ember-500 text-white hover:bg-ember-400"
                    }`}
                  >
                    {isAlreadyEven ? "✓ หารเท่ากันแล้ว" : "หารเท่ากัน"}
                  </button>
                  {hasRemainder && (
                    <button
                      type="button"
                      onClick={handleRotateRemainder}
                      className="inline-flex min-h-10 cursor-pointer items-center rounded-control border border-carbon-600 bg-carbon-800 px-3 text-xs font-medium text-ti-100 hover:border-ember-400 hover:text-ember-400"
                    >
                      ⇄ สลับเศษ
                    </button>
                  )}
                </div>
              )}
              </div>
            )}

            {removed.length > 0 && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-control border border-amber-500/45 bg-amber-500/10 p-3 text-xs text-amber-800"
              >
                <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  รายชื่อผู้ตรวจเปลี่ยนแล้ว — นำ {removed.join(" และ ")} ออก กรุณาจัดสรรจำนวนใหม่
                </span>
              </div>
            )}

            {people.length > 5 && (
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ti-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="ค้นหาชื่อผู้ตรวจ…"
                  aria-label="ค้นหาชื่อผู้ตรวจ"
                  className="min-h-11 w-full rounded-control border border-carbon-600 bg-carbon-900 pl-9 pr-3 text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-400"
                />
              </div>
            )}

            <div className="space-y-2">
              {filteredPeople.length === 0 ? (
                <p className="rounded-control border border-dashed border-carbon-600 p-4 text-center text-xs text-ti-400">
                  ไม่พบรายชื่อผู้ตรวจตามที่ค้นหา
                </p>
              ) : (
                filteredPeople.map((p) => {
                  const slotIdx = selected.findIndex((item) => item.id === p.id);
                  const picked = hasPlans && slotIdx !== -1;
                  const disabledPick = !picked && selected.length >= maxSelectable;
                  const gauge = workloadOf(p.pending, maxPending, { mode: "max" });
                  const pct = Math.min(100, Math.max(0, gauge.percent));
                  const tone = WORKLOAD_TONE[gauge.level];
                  const valNum = picked ? numericTargets[slotIdx] : 0;

                  const personMeter = (
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="truncate font-semibold text-ti-50">{p.name}</p>
                      <div
                        role="meter"
                        aria-label={`ภาระงานค้างของ ${p.name}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                        className="relative flex min-h-6 w-full items-center overflow-hidden rounded-inset border border-carbon-700 bg-carbon-800 text-[11px]"
                      >
                        <div
                          className={`absolute inset-y-0 left-0 transition-all duration-300 ${tone.bar}`}
                          style={{ width: `${pct}%` }}
                        />
                        <div className="relative z-10 flex w-full items-center justify-between gap-2 px-2 py-0.5 tabular-nums text-ti-100">
                          <span className="truncate">
                            {p.orders} ใบ · ตรวจแล้ว {p.done} · เหลือ {p.pending}
                            {p.shared ? ` · งานร่วม ${p.shared} ใบ` : ""}
                          </span>
                          <span className={`shrink-0 font-mono font-semibold ${tone.text}`}>
                            {p.orders === 0 ? "ว่าง" : `${pct}%`}
                          </span>
                        </div>
                      </div>
                    </div>
                  );

                  return (
                    <div
                      key={p.id}
                      className={`flex flex-col gap-3 rounded-control border p-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        picked
                          ? "border-ember-500 bg-ember-500/8"
                          : hasPlans
                            ? "border-carbon-700 bg-carbon-900/50 hover:border-carbon-600"
                            : "border-carbon-700 bg-carbon-900/50"
                      }`}
                    >
                      {hasPlans ? (
                        <button
                          type="button"
                          disabled={disabledPick}
                          aria-pressed={picked}
                          onClick={() => togglePerson(p.id)}
                          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span
                            className={`flex size-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                              picked
                                ? "bg-ember-500 text-white"
                                : "border border-carbon-600 bg-carbon-800 text-ti-400"
                            }`}
                          >
                            {picked ? slotIdx + 1 : "+"}
                          </span>
                          {personMeter}
                        </button>
                      ) : (
                        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                          {personMeter}
                        </div>
                      )}

                      {picked && (
                        <div className="flex items-center justify-end gap-1.5 border-t border-carbon-700/60 pt-2.5 sm:shrink-0 sm:border-t-0 sm:pt-0">
                          <button
                            type="button"
                            disabled={valNum <= 1}
                            onClick={() => handleStep(slotIdx, -1)}
                            aria-label={`ลดจำนวนของ ${p.name}`}
                            className="flex size-10 cursor-pointer items-center justify-center rounded-control border border-carbon-600 bg-carbon-800 text-base font-bold text-ti-100 hover:border-ember-400 hover:text-ember-400 disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            required
                            aria-label={`จำนวนของ ${p.name}`}
                            value={targets[p.id]}
                            onChange={(e) =>
                              setTargets({ ...targets, [p.id]: e.target.value })
                            }
                            className="min-h-10 w-16 rounded-control border border-carbon-600 bg-carbon-900 px-2 text-center font-mono text-sm font-bold tabular-nums text-ti-50 focus:border-ember-400"
                          />
                          <button
                            type="button"
                            disabled={required > 0 && valNum >= required}
                            onClick={() => handleStep(slotIdx, 1)}
                            aria-label={`เพิ่มจำนวนของ ${p.name}`}
                            className="flex size-10 cursor-pointer items-center justify-center rounded-control border border-carbon-600 bg-carbon-800 text-base font-bold text-ti-100 hover:border-ember-400 hover:text-ember-400 disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            +
                          </button>
                          <span className="ml-1 text-xs text-ti-400">เครื่อง</span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {hasPlans && (
              <div className="flex flex-col gap-2 border-t border-carbon-700/75 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className={`text-xs ${valid ? "font-medium text-pass" : "text-ti-400"}`}>
                  {valid ? "✓ ข้อมูลครบถ้วน พร้อมตรวจสอบก่อนจ่ายงาน" : blockerHint}
                </p>
                <button
                  type="button"
                  disabled={!valid}
                  onClick={() => {
                    if (!token) setToken(makeRequestToken());
                    setRemoved([]);
                    setResult({ status: "idle" });
                    setReview(true);
                  }}
                  className={`${primary} w-full sm:w-auto`}
                >
                  <span>ตรวจสอบก่อนจ่ายงาน</span>
                  <ChevronRightIcon className="size-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </section>
        </>
      ) : (
        /* Step 2: Review & Confirm */
        <section className={`${panel} space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-700 pb-3">
            <h2 className="text-base font-semibold text-ti-50">ยืนยันการจ่ายงาน {side}</h2>
            <SideBadge side={side} />
          </div>

          <dl className="grid grid-cols-1 gap-3 rounded-control border border-carbon-700 bg-carbon-900/70 p-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-ti-400">แผน / รุ่นสินค้า</dt>
              <dd className="font-semibold text-ti-50">
                {plan?.number} · {plan?.model}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ti-400">{qc ? "วันที่เรียกเข้า" : "เกณฑ์ AQL"}</dt>
              <dd className="font-semibold tabular-nums text-ti-50">
                {qc ? stampDate(date) : `AQL ${plan?.aql}`}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-ti-400">จำนวนรวม</dt>
              <dd className="font-mono text-base font-bold tabular-nums text-ember-400">
                {qc
                  ? `เรียกเข้า ${required} เครื่อง · ต้องตรวจ ${Math.min(required, plan?.need ?? 0)} เครื่อง`
                  : `สุ่มตรวจ ${required} เครื่อง`}
              </dd>
            </div>
          </dl>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-ti-300">
              ผู้รับผิดชอบ ({selected.length} คน)
            </h3>
            <ul className="divide-y divide-carbon-700/70 rounded-control border border-carbon-700 bg-carbon-900/40 px-3.5">
              {selected.map((p) => (
                <li
                  key={p.id}
                  className="flex min-h-11 items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <span className="min-w-0 truncate font-medium text-ti-50">{p.name}</span>
                  <strong className="shrink-0 font-mono tabular-nums text-ti-100">
                    {targets[p.id]} เครื่อง
                  </strong>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex items-start gap-2 rounded-control border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-800">
            <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {valid ? correctionNotice[side] : "ข้อมูลเปลี่ยนแล้ว กรุณากลับไปตรวจสอบอีกครั้ง"}
            </span>
          </div>

          <Feedback result={result} />

          <div className="flex flex-col-reverse gap-2 border-t border-carbon-700 pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={pending}
              className={secondary}
              onClick={() => setReview(false)}
            >
              กลับไปแก้ไข
            </button>
            <button
              type="submit"
              disabled={pending || !valid}
              className={primary}
            >
              {pending ? "กำลังบันทึก…" : "ยืนยันจ่ายงาน"}
            </button>
          </div>
        </section>
      )}
    </form>
  );
}
