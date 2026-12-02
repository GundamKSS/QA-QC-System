"use client";

import { useEffect, useId, useState } from "react";
import {
  DEFAULT_DISPLAY_PREFERENCE,
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_OPTIONS,
  activeDisplayModeHint,
  type DisplayPreference,
} from "@/lib/display-mode/rules";
import {
  clearDisplayNotice,
  setDisplayPreference,
  useDisplayMode,
} from "@/lib/display-mode/store";

/**
 * เพิ่มเติม → การแสดงผลบนเครื่องนี้ (docs/22-mobile-performance-plan.md §2).
 * Device-scoped preference persisted in browser storage (`qcheck.displayMode.v1`).
 * Accessible to every signed-in staff member (including PIN accounts on shared devices).
 */
export function DisplayModeSection() {
  const baseId = useId();
  const {
    hydrated,
    preference,
    effectiveMode,
    pendingMode,
    reducedMotion,
    persistence,
    lastNotice,
  } = useDisplayMode();
  const [notice, setNotice] = useState<string | null>(null);

  const visibleNotice = notice ?? lastNotice;

  useEffect(() => {
    if (!visibleNotice) return;
    const timer = window.setTimeout(() => {
      setNotice(null);
      clearDisplayNotice();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [visibleNotice]);

  function handleSelect(next: DisplayPreference) {
    const result = setDisplayPreference(next);
    setNotice(result.notice);
  }

  const activeHint = activeDisplayModeHint(effectiveMode);
  const pendingHint =
    pendingMode === "lite"
      ? DISPLAY_MODE_COPY.pendingLiteHint
      : pendingMode === "balanced"
        ? DISPLAY_MODE_COPY.pendingBalancedHint
        : pendingMode === "full"
          ? DISPLAY_MODE_COPY.pendingFullHint
          : null;

  return (
    <section
      aria-labelledby={`${baseId}-heading`}
      className="space-y-3 app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-5"
    >
      <div className="space-y-1">
        <h2 id={`${baseId}-heading`} className="text-base font-semibold text-ti-50">
          {DISPLAY_MODE_COPY.sectionTitle}
        </h2>
        <p className="text-xs text-ti-400">
          เลือกการแสดงผลให้เหมาะกับโทรศัพท์เครื่องนี้ มีผลทันทีโดยไม่กระทบข้อมูลงานหรือการสลับผู้ใช้
        </p>
      </div>

      <fieldset className="space-y-2" aria-describedby={reducedMotion ? `${baseId}-rm` : undefined}>
        <legend className="sr-only">{DISPLAY_MODE_COPY.sectionTitle}</legend>
        {DISPLAY_MODE_OPTIONS.map((option) => {
          const checked = preference === option.value;
          const inputId = `${baseId}-opt-${option.value}`;
          const descId = `${baseId}-desc-${option.value}`;

          return (
            <label
              key={option.value}
              htmlFor={inputId}
              className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-control border p-3.5 transition-colors ${
                checked
                  ? "border-ember-500 bg-ember-500/10"
                  : "border-carbon-700 bg-carbon-900/50 hover:border-carbon-600"
              }`}
            >
              <input
                id={inputId}
                type="radio"
                name={`${baseId}-display-mode`}
                value={option.value}
                checked={checked}
                aria-describedby={descId}
                onChange={() => handleSelect(option.value)}
                className="mt-1 size-4 shrink-0 cursor-pointer"
              />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ti-50">
                    {option.label}
                  </span>
                  {option.value === DEFAULT_DISPLAY_PREFERENCE && (
                    <span className="rounded-full border border-carbon-600 bg-carbon-800 px-2 py-0.5 text-[10px] font-medium text-ti-300">
                      ค่าเริ่มต้น
                    </span>
                  )}
                  {checked && (
                    <span className="rounded-full border border-ember-500/50 bg-ember-500/15 px-2 py-0.5 text-[10px] font-semibold text-ember-400">
                      เลือกอยู่
                    </span>
                  )}
                </span>
                <span id={descId} className="block text-xs text-ti-300 leading-relaxed">
                  {option.description}
                </span>
                {option.value === "auto" && checked && hydrated && (
                  <span
                    aria-live="polite"
                    className="mt-1 inline-flex flex-wrap items-center gap-1.5 text-xs font-medium text-ti-100"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full ${
                        effectiveMode === "lite"
                          ? "bg-pass"
                          : effectiveMode === "balanced"
                            ? "bg-amber-400"
                            : "bg-ember-400"
                      }`}
                    />
                    <span>{activeHint}</span>
                    {pendingHint && (
                      <span className="text-ti-400">· {pendingHint}</span>
                    )}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>

      {reducedMotion && (
        <p
          id={`${baseId}-rm`}
          className="rounded-control border border-carbon-700 bg-carbon-900/60 px-3 py-2 text-xs text-ti-300"
        >
          {DISPLAY_MODE_COPY.reducedMotionNote}
        </p>
      )}

      {visibleNotice && (
        <p
          role="status"
          aria-live="polite"
          className={`rounded-control border px-3 py-2 text-xs font-medium ${
            persistence === "session-only"
              ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
              : "border-pass/50 bg-pass/10 text-pass"
          }`}
        >
          {visibleNotice}
        </p>
      )}
    </section>
  );
}
