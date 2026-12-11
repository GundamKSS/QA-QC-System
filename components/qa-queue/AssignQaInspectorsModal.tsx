"use client";

import { useMemo, useState } from "react";
import { WorkOrderIcon } from "@/components/plans/WorkOrderIcon";
import {
  rotateAssigneeTargets,
  splitAssigneeTargets,
  stepAssigneeTarget,
  teamMax,
  workloadOf,
  type WorkloadLevel,
} from "@/lib/plans/rules";

const WORKLOAD_TONE: Record<WorkloadLevel, { text: string; bar: string }> = {
  LOW: { text: "text-pass", bar: "bg-pass/30 border-r-2 border-pass" },
  MID: { text: "text-ember-400", bar: "bg-ember-500/30 border-r-2 border-ember-500" },
  HIGH: { text: "text-fail", bar: "bg-fail/30 border-r-2 border-fail" },
};
import type { Inspector } from "@/lib/plans/store";
import type { QaQueueItem } from "@/lib/qa/queue";

type AssignMode = "quota" | "pool";

const MAX_QA_ASSIGNEES = 5;

function buildEvenTargetMap(ids: readonly string[], totalNeed: number): Record<string, string> {
  if (ids.length === 0 || totalNeed <= 0) return {};
  const split = splitAssigneeTargets(totalNeed, ids.length);
  const map: Record<string, string> = {};
  ids.forEach((id, idx) => {
    map[id] = String(split[idx] ?? 1);
  });
  return map;
}

export function AssignQaInspectorsModal({
  item,
  inspectors,
  onClose,
  onSaved,
}: {
  item: QaQueueItem;
  inspectors: Inspector[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const totalNeed = item.qaRequired;

  const [mode, setMode] = useState<AssignMode>(() => {
    if (item.assignees.length > 0 && item.assignees.every((a) => a.targetQty == null)) {
      return "pool";
    }
    return "quota";
  });

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    item.assignees.map((a) => String(a.userId)),
  );

  const [targets, setTargets] = useState<Record<string, string>>(() => {
    if (item.assignees.length === 0) return {};
    const hasAnyTarget = item.assignees.some((a) => a.targetQty != null);
    if (hasAnyTarget) {
      const map: Record<string, string> = {};
      for (const a of item.assignees) {
        if (a.targetQty != null) map[String(a.userId)] = String(a.targetQty);
      }
      return map;
    }
    return buildEvenTargetMap(
      item.assignees.map((a) => String(a.userId)),
      totalNeed,
    );
  });

  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxSelectable =
    mode === "quota" && totalNeed > 0
      ? Math.min(MAX_QA_ASSIGNEES, Math.max(1, totalNeed))
      : MAX_QA_ASSIGNEES;

  const maxOpenUnits = useMemo(() => {
    const counts = inspectors.map((p) => p.openUnits ?? 0);
    return Math.max(teamMax(counts), 1);
  }, [inspectors]);

  const filteredInspectors = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? inspectors
      : inspectors.filter(
          (p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q),
        );
    return [...list].sort(
      (a, b) => (a.openUnits ?? 0) - (b.openUnits ?? 0) || a.openWorkOrders - b.openWorkOrders || a.name.localeCompare(b.name),
    );
  }, [inspectors, query]);

  const numericTargets = useMemo(
    () =>
      selectedIds.map((uid) => {
        const raw = (targets[uid] ?? "").trim();
        if (!raw) return 0;
        const n = Number(raw);
        return Number.isInteger(n) && n > 0 ? n : 0;
      }),
    [selectedIds, targets],
  );

  const currentSum = useMemo(
    () => numericTargets.reduce((sum, n) => sum + n, 0),
    [numericTargets],
  );

  const allPositive = selectedIds.length > 0 && numericTargets.every((n) => n >= 1);
  const isSumMatched = mode === "pool" || (allPositive && currentSum === totalNeed);

  const evenSplit = useMemo(
    () => splitAssigneeTargets(totalNeed, selectedIds.length),
    [totalNeed, selectedIds.length],
  );

  const isAlreadyEven =
    selectedIds.length > 0 &&
    numericTargets.length === evenSplit.length &&
    numericTargets.every((val, idx) => val === evenSplit[idx]);

  const hasRemainder =
    mode === "quota" &&
    selectedIds.length >= 2 &&
    totalNeed > 0 &&
    totalNeed % selectedIds.length !== 0;

  function applyTargetArray(ids: readonly string[], values: readonly number[]) {
    const next: Record<string, string> = {};
    ids.forEach((id, idx) => {
      next[id] = String(values[idx] ?? 1);
    });
    setTargets(next);
  }

  function handleModeChange(nextMode: AssignMode) {
    setError(null);
    setMode(nextMode);
    if (nextMode === "quota" && totalNeed > 0) {
      const cap = Math.min(MAX_QA_ASSIGNEES, Math.max(1, totalNeed));
      const trimmedIds = selectedIds.slice(0, cap);
      if (trimmedIds.length < selectedIds.length) {
        setSelectedIds(trimmedIds);
      }
      setTargets(buildEvenTargetMap(trimmedIds, totalNeed));
    }
  }

  function toggleInspector(userId: string) {
    setError(null);
    if (selectedIds.includes(userId)) {
      const next = selectedIds.filter((id) => id !== userId);
      setSelectedIds(next);
      if (mode === "quota") {
        setTargets(buildEvenTargetMap(next, totalNeed));
      }
      return;
    }
    if (selectedIds.length >= maxSelectable) {
      if (mode === "quota" && totalNeed > 0 && totalNeed < MAX_QA_ASSIGNEES) {
        setError(
          `ยอดสุ่มตรวจมี ${totalNeed} เครื่อง แบ่งโควตารายคนได้สูงสุด ${maxSelectable} คน (หรือสลับเป็น “ตรวจร่วมกัน”)`,
        );
      } else {
        setError(`มอบหมายได้สูงสุด ${MAX_QA_ASSIGNEES} คน`);
      }
      return;
    }
    const next = [...selectedIds, userId];
    setSelectedIds(next);
    if (mode === "quota") {
      setTargets(buildEvenTargetMap(next, totalNeed));
    }
  }

  function handleSplitEvenly() {
    if (selectedIds.length === 0 || totalNeed <= 0) return;
    setError(null);
    setTargets(buildEvenTargetMap(selectedIds, totalNeed));
  }

  function handleRotateRemainder() {
    if (selectedIds.length < 2 || totalNeed <= 0) return;
    setError(null);
    const base = isSumMatched ? numericTargets : evenSplit;
    applyTargetArray(selectedIds, rotateAssigneeTargets(base));
  }

  function handleStep(slotIdx: number, delta: 1 | -1) {
    if (totalNeed <= 0) return;
    setError(null);
    const base = numericTargets.map((n) => (n >= 1 ? n : 1));
    applyTargetArray(selectedIds, stepAssigneeTarget(base, slotIdx, delta, totalNeed));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setError("กรุณาเลือกผู้ตรวจ QA อย่างน้อย 1 คน");
      return;
    }
    if (mode === "quota" && (!allPositive || currentSum !== totalNeed)) {
      setError(
        `ยอดรวมโควตา (${currentSum} เครื่อง) ต้องเท่ากับยอดสุ่มตรวจ AQL (${totalNeed} เครื่อง) — กด “หารเท่ากัน” เพื่อปรับอัตโนมัติ`,
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const assigneesPayload = selectedIds.map((uid) => ({
        userId: uid,
        targetQty: mode === "pool" ? null : Number(targets[uid]),
      }));
      const res = await fetch("/api/qa-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign",
          planId: item.id,
          assigneesJson: JSON.stringify(assigneesPayload),
          assigneeIds: selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.status === "error") {
        throw new Error(json.message || "บันทึกการจ่ายงานไม่สำเร็จ");
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาดในการบันทึก");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-qa-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-panel border border-carbon-600 bg-carbon-800 p-5 text-ti-50 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-2 border-b border-carbon-700 pb-3">
          <div>
            <h2 id="assign-qa-title" className="text-base font-semibold text-ti-50">
              จ่ายงานผู้ตรวจ QA (แผน {item.planNo})
            </h2>
            <p className="text-xs text-ti-400 mt-0.5">
              {item.brandName} {item.modelCode} · ยอดล็อต {item.lotQty.toLocaleString("th-TH")}{" "}
              เครื่อง · ต้องสุ่มตรวจตาม AQL{" "}
              <strong className="font-mono text-ember-400">{totalNeed} เครื่อง</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-control p-1.5 text-ti-400 hover:bg-carbon-700 hover:text-ti-50 cursor-pointer"
            aria-label="ปิด"
          >
            <WorkOrderIcon name="close" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3.5">
          {/* Mode selector: Per-person quota vs Shared pool */}
          <div
            role="radiogroup"
            aria-label="รูปแบบการแบ่งงาน QA"
            className="grid grid-cols-2 gap-1 rounded-control border border-carbon-700 bg-carbon-900/70 p-1 text-xs"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "quota"}
              onClick={() => handleModeChange("quota")}
              className={`h-8 rounded-inset px-2.5 font-medium transition-colors cursor-pointer ${
                mode === "quota"
                  ? "bg-ember-500 text-white font-semibold shadow-xs"
                  : "text-ti-400 hover:text-ti-200"
              }`}
            >
              แบ่งโควตารายคน
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "pool"}
              onClick={() => handleModeChange("pool")}
              className={`h-8 rounded-inset px-2.5 font-medium transition-colors cursor-pointer ${
                mode === "pool"
                  ? "bg-ember-500 text-white font-semibold shadow-xs"
                  : "text-ti-400 hover:text-ti-200"
              }`}
            >
              ตรวจร่วมกัน (ไม่แยกโควตา)
            </button>
          </div>

          {/* Summary & 1-tap split actions */}
          <div className="rounded-control border border-carbon-700 bg-carbon-900/60 p-2.5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ti-200">
                เลือกผู้ตรวจ ({selectedIds.length}/{maxSelectable} คน)
              </span>
              {mode === "quota" ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-ti-400">รวม:</span>
                  <span
                    className={`font-mono font-bold ${
                      isSumMatched
                        ? "text-pass"
                        : currentSum > totalNeed
                          ? "text-fail"
                          : "text-ember-400"
                    }`}
                  >
                    {currentSum} / {totalNeed} เครื่อง
                  </span>
                  {selectedIds.length > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        isSumMatched
                          ? "bg-pass/15 text-pass"
                          : currentSum > totalNeed
                            ? "bg-fail/15 text-fail"
                            : "bg-ember-500/15 text-ember-400"
                      }`}
                    >
                      {isSumMatched
                        ? "✓ ครบพอดี"
                        : currentSum > totalNeed
                          ? `เกิน ${currentSum - totalNeed}`
                          : `ขาด ${totalNeed - currentSum}`}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-ti-400">
                  ช่วยกันตรวจให้ครบ <strong className="font-mono text-ti-100">{totalNeed}</strong>{" "}
                  เครื่อง
                </span>
              )}
            </div>

            {mode === "quota" && selectedIds.length > 0 && totalNeed > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-carbon-700/70 pt-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSplitEvenly}
                    className={`inline-flex h-7 items-center gap-1 rounded-control border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      isAlreadyEven
                        ? "border-pass/40 bg-pass/10 text-pass hover:bg-pass/15"
                        : "border-ember-500 bg-ember-500 text-white hover:bg-ember-400 shadow-xs"
                    }`}
                  >
                    <span>{isAlreadyEven ? "✓ หารเท่ากันแล้ว" : "หารเท่ากัน"}</span>
                  </button>
                  {hasRemainder && (
                    <button
                      type="button"
                      onClick={handleRotateRemainder}
                      title="สลับว่าใครรับเครื่องเศษเพิ่ม"
                      className="inline-flex h-7 items-center gap-1 rounded-control border border-carbon-600 bg-carbon-800 px-2.5 text-xs font-medium text-ti-200 hover:border-ember-500 hover:text-ember-400 transition-colors cursor-pointer"
                    >
                      ⇄ สลับเศษ
                    </button>
                  )}
                </div>
                <span className="font-mono text-[11px] text-ti-400">
                  {selectedIds
                    .map((_, idx) => `คน ${idx + 1}: ${numericTargets[idx] || "—"}`)
                    .join(" · ")}
                </span>
              </div>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-ti-400">ค้นหาผู้ตรวจ QA</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="พิมพ์ชื่อหรือรหัสพนักงาน…"
              className="h-10 w-full rounded-control border border-carbon-600 bg-carbon-900 px-3 text-sm text-ti-50 placeholder:text-ti-500 focus:border-ember-500"
            />
          </label>

          <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
            {filteredInspectors.length === 0 ? (
              <p className="rounded-control border border-dashed border-carbon-600 p-4 text-center text-xs text-ti-500">
                {inspectors.length === 0
                  ? "ไม่พบผู้ใช้ในระบบที่มีบทบาท QA_INSPECTOR ที่เปิดใช้งาน"
                  : "ไม่พบรายชื่อผู้ตรวจตามที่ค้นหา"}
              </p>
            ) : (
              filteredInspectors.map((person) => {
                const slotIdx = selectedIds.indexOf(person.id);
                const selected = slotIdx !== -1;
                const currentVal = selected ? numericTargets[slotIdx] : 0;
                const canDecrement =
                  selected &&
                  (selectedIds.length === 2 && currentSum === totalNeed
                    ? currentVal > 1
                    : currentVal > 1);
                const canIncrement =
                  selected &&
                  (selectedIds.length === 2 && currentSum === totalNeed
                    ? (numericTargets[slotIdx === 0 ? 1 : 0] ?? 0) > 1
                    : currentVal < totalNeed);

                return (
                  <div
                    key={person.id}
                    className={`flex items-center justify-between gap-2 rounded-control border p-2.5 text-xs transition-colors ${
                      selected
                        ? "border-ember-500 bg-ember-500/10 text-ti-50"
                        : "border-carbon-700 bg-carbon-900/50 text-ti-300 hover:border-carbon-600"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleInspector(person.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                    >
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                          selected
                            ? "bg-ember-500 text-white"
                            : "border border-carbon-600 bg-carbon-800 text-ti-400"
                        }`}
                      >
                        {selected ? slotIdx + 1 : "+"}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate font-medium text-sm text-ti-50">{person.name}</p>
                          <span className="shrink-0 font-mono text-[11px] text-ti-400">{person.code}</span>
                        </div>
                        {(() => {
                          const openUnits = person.openUnits ?? 0;
                          const gauge = workloadOf(openUnits, maxOpenUnits, { mode: "max" });
                          const pct = Math.min(100, Math.max(0, gauge.percent));
                          const tone = WORKLOAD_TONE[gauge.level];
                          return (
                            <div
                              role="meter"
                              aria-label={`ภาระงานค้างของ ${person.name}`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={pct}
                              className="relative flex min-h-6 w-full items-center overflow-hidden rounded-inset border border-carbon-700 bg-carbon-900/90 text-[10.5px]"
                            >
                              <div className={`absolute inset-y-0 left-0 transition-all duration-300 ${tone.bar}`} style={{ width: `${pct}%` }} />
                              <div className="relative z-10 flex w-full items-center justify-between gap-2 px-2 py-0.5 font-medium text-ti-100">
                                <span className="truncate">
                                  ค้าง {person.openWorkOrders} ใบ · {openUnits.toLocaleString("th-TH")} เครื่อง
                                </span>
                                <span className={`shrink-0 font-mono font-semibold ${tone.text}`}>
                                  {pct === 0 ? "ว่าง" : `${pct}%`}
                                </span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </button>

                    {selected &&
                      (mode === "quota" ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStep(slotIdx, -1)}
                            disabled={!canDecrement}
                            aria-label={`ลดโควตาของ ${person.name}`}
                            className="flex size-7 items-center justify-center rounded-inset border border-carbon-600 bg-carbon-800 text-sm font-bold text-ti-100 hover:border-ember-500 hover:text-ember-400 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={totalNeed}
                            value={targets[person.id] ?? ""}
                            onChange={(e) => {
                              setError(null);
                              setTargets((prev) => ({ ...prev, [person.id]: e.target.value }));
                            }}
                            aria-label={`โควตาเครื่องของ ${person.name}`}
                            className="h-7 w-12 rounded-inset border border-carbon-600 bg-carbon-900 px-1 text-center font-mono text-xs font-bold text-ti-50 focus:border-ember-500"
                          />
                          <button
                            type="button"
                            onClick={() => handleStep(slotIdx, 1)}
                            disabled={!canIncrement}
                            aria-label={`เพิ่มโควตาของ ${person.name}`}
                            className="flex size-7 items-center justify-center rounded-inset border border-carbon-600 bg-carbon-800 text-sm font-bold text-ti-100 hover:border-ember-500 hover:text-ember-400 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          >
                            +
                          </button>
                          <span className="ml-0.5 text-[11px] text-ti-400">เครื่อง</span>
                        </div>
                      ) : (
                        <span className="shrink-0 rounded bg-ember-500/15 px-2 py-0.5 text-[11px] font-semibold text-ember-400">
                          ตรวจร่วมกัน
                        </span>
                      ))}
                  </div>
                );
              })
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-control border-2 border-[#dc2626] bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#991b1b]"
            >
              ✕ {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-carbon-700 pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-10 rounded-control border border-carbon-600 bg-carbon-800 px-4 text-xs font-medium text-ti-300 hover:bg-carbon-700 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || selectedIds.length === 0 || !isSumMatched}
              className="h-10 rounded-control app-primary-action bg-ember-500 px-4 text-xs font-bold text-white hover:bg-ember-400 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {saving ? "กำลังบันทึก…" : `บันทึกการจ่ายงาน (${selectedIds.length} คน)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
