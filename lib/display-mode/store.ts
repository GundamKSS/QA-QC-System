"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_STORAGE_KEY,
  commitPendingAutoTransition,
  createAutoEvalState,
  parseDisplayPreference,
  recordInteractionSample,
  resolveEffectiveDisplayMode,
  type AutoEvalState,
  type DisplayDeviceSignals,
  type DisplayPersistence,
  type DisplayPreference,
  type EffectiveDisplayMode,
} from "./rules";

export type DisplayModeSnapshot = {
  hydrated: boolean;
  preference: DisplayPreference;
  effectiveMode: EffectiveDisplayMode;
  pendingMode: EffectiveDisplayMode | null;
  reducedMotion: boolean;
  signals: DisplayDeviceSignals;
  persistence: DisplayPersistence;
  lastNotice: string | null;
  autoLockedLite: boolean;
};

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

const SERVER_SNAPSHOT: DisplayModeSnapshot = {
  hydrated: false,
  preference: "auto",
  effectiveMode: "full",
  pendingMode: null,
  reducedMotion: false,
  signals: {},
  persistence: "stored",
  lastNotice: null,
  autoLockedLite: false,
};

let initialized = false;
let preference: DisplayPreference = "auto";
let signals: DisplayDeviceSignals = {};
let autoState: AutoEvalState = createAutoEvalState({});
let persistence: DisplayPersistence = "stored";
let lastNotice: string | null = null;
let pendingCrossTabPreference: DisplayPreference | null = null;
let measurementInFlight = false;

const listeners = new Set<() => void>();
const transitionLocks = new Map<symbol, string>();

let snapshot: DisplayModeSnapshot = SERVER_SNAPSHOT;

function readDeviceSignals(): DisplayDeviceSignals {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {};
  }
  const nav = navigator as NavigatorWithHints;
  const rawMemory = nav.deviceMemory;
  const deviceMemoryGb =
    typeof rawMemory === "number" && Number.isFinite(rawMemory) && rawMemory > 0
      ? rawMemory
      : undefined;
  const saveData = nav.connection?.saveData === true;
  const reducedMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;
  const coarsePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;

  return {
    deviceMemoryGb,
    saveData,
    reducedMotion,
    coarsePointer,
  };
}

function readStoredPreference(): { value: DisplayPreference; readable: boolean } {
  if (typeof window === "undefined") return { value: "auto", readable: false };
  try {
    const raw = window.localStorage.getItem(DISPLAY_MODE_STORAGE_KEY);
    return { value: parseDisplayPreference(raw), readable: true };
  } catch {
    return { value: "auto", readable: false };
  }
}

function syncDocumentAttributes(next: DisplayModeSnapshot) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.displayMode = next.effectiveMode;
  root.dataset.displayPreference = next.preference;
  root.dataset.reducedMotion = next.reducedMotion ? "true" : "false";
}

function buildSnapshot(): DisplayModeSnapshot {
  const effectiveMode = resolveEffectiveDisplayMode(preference, autoState);
  const pendingMode =
    pendingCrossTabPreference !== null
      ? pendingCrossTabPreference === "auto"
        ? createAutoEvalState(signals).activeMode
        : pendingCrossTabPreference
      : preference === "auto"
        ? autoState.pendingMode
        : null;

  return {
    hydrated: true,
    preference,
    effectiveMode,
    pendingMode: pendingMode !== effectiveMode ? pendingMode : null,
    reducedMotion: Boolean(signals.reducedMotion),
    signals,
    persistence,
    lastNotice,
    autoLockedLite: autoState.lockedLiteForSession,
  };
}

function emit() {
  snapshot = buildSnapshot();
  syncDocumentAttributes(snapshot);
  listeners.forEach((listener) => listener());
}

function ensureInitialized() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  signals = readDeviceSignals();
  const stored = readStoredPreference();
  preference = stored.value;
  persistence = stored.readable ? "stored" : "session-only";
  autoState = createAutoEvalState(signals);
  snapshot = buildSnapshot();
  syncDocumentAttributes(snapshot);
}

export function isDisplayTransitionBlocked(): boolean {
  if (transitionLocks.size > 0) return true;
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (
    active &&
    typeof active.matches === "function" &&
    active.matches(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, select, [contenteditable="true"]',
    )
  ) {
    return true;
  }
  return false;
}

export function acquireDisplayTransitionLock(reason: string): () => void {
  const token = Symbol(reason);
  transitionLocks.set(token, reason);
  return () => {
    transitionLocks.delete(token);
  };
}

export function useDisplayTransitionLock(active: boolean, reason: string): void {
  useEffect(() => {
    if (!active) return;
    return acquireDisplayTransitionLock(reason);
  }, [active, reason]);
}

export function setDisplayPreference(next: DisplayPreference): {
  persistence: DisplayPersistence;
  notice: string;
} {
  ensureInitialized();
  const normalized = parseDisplayPreference(next);
  let nextPersistence: DisplayPersistence = "stored";
  try {
    window.localStorage.setItem(DISPLAY_MODE_STORAGE_KEY, normalized);
  } catch {
    nextPersistence = "session-only";
  }

  preference = normalized;
  pendingCrossTabPreference = null;
  persistence = nextPersistence;
  lastNotice =
    nextPersistence === "stored"
      ? DISPLAY_MODE_COPY.savedNotice
      : DISPLAY_MODE_COPY.sessionOnlyNotice;

  // Switching back to "auto" restarts auto evaluation fresh (docs/22 §2).
  if (normalized === "auto") {
    signals = readDeviceSignals();
    autoState = createAutoEvalState(signals);
  }

  emit();
  return { persistence: nextPersistence, notice: lastNotice };
}

export function clearDisplayNotice(): void {
  if (lastNotice === null) return;
  lastNotice = null;
  emit();
}

export function refreshDisplayDeviceSignals(): void {
  if (typeof window === "undefined") return;
  ensureInitialized();
  const nextSignals = readDeviceSignals();
  const changed =
    nextSignals.reducedMotion !== signals.reducedMotion ||
    nextSignals.coarsePointer !== signals.coarsePointer ||
    nextSignals.saveData !== signals.saveData ||
    nextSignals.deviceMemoryGb !== signals.deviceMemoryGb;
  if (!changed) return;
  signals = nextSignals;
  emit();
}

export function handleCrossTabDisplayStorage(rawValue: string | null): void {
  ensureInitialized();
  const nextPref = parseDisplayPreference(rawValue);
  const inActiveRunner =
    typeof window !== "undefined" &&
    window.location.pathname.startsWith("/inspections/");

  // Cross-tab changes obey the same safe-transition rule (docs/22 §3).
  if (isDisplayTransitionBlocked() || inActiveRunner) {
    pendingCrossTabPreference = nextPref;
    emit();
    return;
  }

  preference = nextPref;
  pendingCrossTabPreference = null;
  if (nextPref === "auto") {
    signals = readDeviceSignals();
    autoState = createAutoEvalState(signals);
  }
  emit();
}

export function notifySafeDisplayTransition(): void {
  ensureInitialized();
  const safe = !isDisplayTransitionBlocked();
  if (!safe) return;

  let changed = false;

  if (pendingCrossTabPreference !== null) {
    preference = pendingCrossTabPreference;
    pendingCrossTabPreference = null;
    if (preference === "auto") {
      signals = readDeviceSignals();
      autoState = createAutoEvalState(signals);
    }
    changed = true;
  }

  const nextAuto = commitPendingAutoTransition(autoState, true);
  if (nextAuto !== autoState) {
    autoState = nextAuto;
    changed = true;
  }

  if (changed) {
    emit();
  }
}

export function recordMeasuredInteraction(durationMs: number): void {
  ensureInitialized();
  if (preference !== "auto") return;
  const visible =
    typeof document === "undefined"
      ? true
      : document.visibilityState === "visible";
  const nextAuto = recordInteractionSample(autoState, durationMs, signals, {
    visible,
  });
  if (nextAuto !== autoState) {
    const prevPending = autoState.pendingMode;
    const prevLocked = autoState.lockedLiteForSession;
    autoState = nextAuto;
    if (
      autoState.pendingMode !== prevPending ||
      autoState.lockedLiteForSession !== prevLocked
    ) {
      emit();
    }
  }
}

/**
 * Measure one eligible UI interaction (tap -> next rendered paint) when Auto mode is active.
 * - Runs on demand only for explicit interactions (never continuous rAF or synthetic benchmarks).
 * - Discards the sample if the document becomes hidden before paint (MOB-09).
 * - Does nothing when `performance.now` / `requestAnimationFrame` are unavailable (MOB-04).
 */
export function measureDisplayInteraction(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  ensureInitialized();
  if (preference !== "auto") return;
  if (measurementInFlight) return;
  if (document.visibilityState !== "visible") return;
  if (
    typeof performance === "undefined" ||
    typeof performance.now !== "function" ||
    typeof window.requestAnimationFrame !== "function"
  ) {
    return;
  }

  measurementInFlight = true;
  const start = performance.now();
  let becameHidden = false;

  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible") {
      becameHidden = true;
    }
  };

  document.addEventListener("visibilitychange", onVisibilityChange);

  window.requestAnimationFrame(() => {
    window.setTimeout(() => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      measurementInFlight = false;
      if (becameHidden || document.visibilityState !== "visible") return;
      const elapsed = performance.now() - start;
      recordMeasuredInteraction(elapsed);
    }, 0);
  });
}

function subscribe(listener: () => void): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getClientSnapshot(): DisplayModeSnapshot {
  ensureInitialized();
  return snapshot;
}

function getServerSnapshot(): DisplayModeSnapshot {
  return SERVER_SNAPSHOT;
}

export function useDisplayMode(): DisplayModeSnapshot {
  return useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
}

/** Test-only reset to ensure isolated unit tests. */
export function resetDisplayModeStoreForTests(): void {
  initialized = false;
  preference = "auto";
  signals = {};
  autoState = createAutoEvalState({});
  persistence = "stored";
  lastNotice = null;
  pendingCrossTabPreference = null;
  measurementInFlight = false;
  transitionLocks.clear();
  listeners.clear();
  snapshot = SERVER_SNAPSHOT;
}
