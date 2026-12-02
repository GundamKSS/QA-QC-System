"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_DISPLAY_PREFERENCE,
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_LAG_DISMISSED_KEY,
  DISPLAY_MODE_STORAGE_KEY,
  assessInitialHardwareRecommendation,
  commitPendingAutoTransition,
  createAutoEvalState,
  createLagMonitorState,
  parseDisplayPreference,
  recordFullModeLagSample,
  recordInteractionSample,
  resolveEffectiveDisplayMode,
  type AutoEvalState,
  type DisplayDeviceSignals,
  type DisplayPersistence,
  type DisplayPreference,
  type EffectiveDisplayMode,
  type LagMonitorState,
  type LagPromptReason,
  type LagPromptRecommendation,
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
  hasStoredPreference: boolean;
  lagPromptOpen: boolean;
  lagPromptPending: boolean;
  lagPromptReason: LagPromptReason | null;
  lagPromptRecommended: LagPromptRecommendation;
};

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  connection?: { saveData?: boolean };
};

const SERVER_SNAPSHOT: DisplayModeSnapshot = {
  hydrated: false,
  preference: DEFAULT_DISPLAY_PREFERENCE,
  effectiveMode: "full",
  pendingMode: null,
  reducedMotion: false,
  signals: {},
  persistence: "stored",
  lastNotice: null,
  autoLockedLite: false,
  hasStoredPreference: false,
  lagPromptOpen: false,
  lagPromptPending: false,
  lagPromptReason: null,
  lagPromptRecommended: "lite",
};

let initialized = false;
let preference: DisplayPreference = DEFAULT_DISPLAY_PREFERENCE;
let hasStoredPreference = false;
let signals: DisplayDeviceSignals = {};
let autoState: AutoEvalState = createAutoEvalState({});
let lagMonitorState: LagMonitorState = createLagMonitorState();
let lagPromptOpen = false;
let lagPromptPending = false;
let lagPromptDismissed = false;
let lagPromptReason: LagPromptReason | null = null;
let lagPromptRecommended: LagPromptRecommendation = "lite";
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
  const rawCores = nav.hardwareConcurrency;
  const hardwareConcurrency =
    typeof rawCores === "number" && Number.isFinite(rawCores) && rawCores > 0
      ? rawCores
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
    hardwareConcurrency,
    saveData,
    reducedMotion,
    coarsePointer,
  };
}

function readStoredPreference(): {
  value: DisplayPreference;
  readable: boolean;
  hasStored: boolean;
} {
  if (typeof window === "undefined") {
    return { value: DEFAULT_DISPLAY_PREFERENCE, readable: false, hasStored: false };
  }
  try {
    const raw = window.localStorage.getItem(DISPLAY_MODE_STORAGE_KEY);
    const hasStored = raw === "auto" || raw === "lite" || raw === "full";
    return { value: parseDisplayPreference(raw), readable: true, hasStored };
  } catch {
    return { value: DEFAULT_DISPLAY_PREFERENCE, readable: false, hasStored: false };
  }
}

function readLagPromptDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage?.getItem(DISPLAY_MODE_LAG_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function persistLagPromptDismissed(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage?.setItem(DISPLAY_MODE_LAG_DISMISSED_KEY, "1");
  } catch {
    // Session-only memory flag still prevents repeat prompts in this tab.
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
    hasStoredPreference,
    lagPromptOpen,
    lagPromptPending,
    lagPromptReason,
    lagPromptRecommended,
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
  hasStoredPreference = stored.hasStored;
  persistence = stored.readable ? "stored" : "session-only";
  autoState = createAutoEvalState(signals);
  lagMonitorState = createLagMonitorState();
  lagPromptDismissed = readLagPromptDismissed();
  lagPromptOpen = false;
  lagPromptPending = false;
  lagPromptReason = null;
  lagPromptRecommended = "lite";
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

export function isLagPromptBlocked(): boolean {
  if (isDisplayTransitionBlocked()) return true;
  if (typeof document === "undefined" || typeof document.querySelector !== "function") {
    return false;
  }
  return (
    document.querySelector(
      'dialog[open]:not([data-display-lag-dialog]), [role="dialog"]:not([data-display-lag-dialog])',
    ) !== null
  );
}

function triggerLagPrompt(
  reason: LagPromptReason,
  recommended: LagPromptRecommendation,
): void {
  if (preference !== "full" || lagPromptDismissed || lagPromptOpen) return;
  if (lagPromptPending) {
    if (recommended === "lite" && lagPromptRecommended !== "lite") {
      lagPromptRecommended = "lite";
      lagPromptReason = reason;
      emit();
    }
    return;
  }
  lagPromptReason = reason;
  lagPromptRecommended = recommended;
  if (isLagPromptBlocked()) {
    lagPromptPending = true;
    emit();
    return;
  }
  lagPromptOpen = true;
  lagPromptPending = false;
  emit();
}

function flushPendingLagPromptIfSafe(): void {
  if (!lagPromptPending) return;
  if (preference !== "full" || lagPromptDismissed || lagPromptOpen) {
    lagPromptPending = false;
    lagPromptReason = null;
    emit();
    return;
  }
  if (isLagPromptBlocked()) return;
  lagPromptOpen = true;
  lagPromptPending = false;
  emit();
}

/**
 * Stage 1 first-visit hardware spec check: runs on initial client mount only when
 * the device has never saved a preference in `localStorage` and has not dismissed the prompt this session.
 */
export function evaluateInitialHardwarePrompt(): void {
  if (typeof window === "undefined") return;
  ensureInitialized();
  if (hasStoredPreference || preference !== "full" || lagPromptDismissed || lagPromptOpen || lagPromptPending) {
    return;
  }
  const recommended = assessInitialHardwareRecommendation(signals);
  if (recommended !== null) {
    triggerLagPrompt("hardware-spec", recommended);
  }
}

export function acquireDisplayTransitionLock(reason: string): () => void {
  const token = Symbol(reason);
  transitionLocks.set(token, reason);
  return () => {
    transitionLocks.delete(token);
    if (transitionLocks.size === 0 && lagPromptPending) {
      flushPendingLagPromptIfSafe();
    }
  };
}

export function useDisplayTransitionLock(active: boolean, reason: string): void {
  useEffect(() => {
    if (!active) return;
    return acquireDisplayTransitionLock(reason);
  }, [active, reason]);
}

function applyDisplayPreferenceUpdate(next: DisplayPreference): {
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
  if (nextPersistence === "stored") {
    hasStoredPreference = true;
  }
  pendingCrossTabPreference = null;
  lagMonitorState = createLagMonitorState();
  lagPromptOpen = false;
  lagPromptPending = false;
  lagPromptReason = null;
  lagPromptRecommended = "lite";
  persistence = nextPersistence;
  lastNotice =
    nextPersistence === "stored"
      ? DISPLAY_MODE_COPY.savedNotice
      : DISPLAY_MODE_COPY.sessionOnlyNotice;

  if (normalized === "auto") {
    signals = readDeviceSignals();
    autoState = createAutoEvalState(signals);
  }

  emit();
  return { persistence: nextPersistence, notice: lastNotice };
}

export function setDisplayPreference(next: DisplayPreference): {
  persistence: DisplayPersistence;
  notice: string;
} {
  return applyDisplayPreferenceUpdate(next);
}

export function resolveDisplayLagPrompt(choice: DisplayPreference): {
  persistence: DisplayPersistence;
  notice: string;
} {
  ensureInitialized();
  lagPromptDismissed = true;
  persistLagPromptDismissed();
  return applyDisplayPreferenceUpdate(choice);
}

export function dismissDisplayLagPrompt(): void {
  ensureInitialized();
  lagPromptDismissed = true;
  persistLagPromptDismissed();
  lagMonitorState = createLagMonitorState();
  lagPromptOpen = false;
  lagPromptPending = false;
  lagPromptReason = null;
  emit();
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
    nextSignals.deviceMemoryGb !== signals.deviceMemoryGb ||
    nextSignals.hardwareConcurrency !== signals.hardwareConcurrency;
  if (!changed) return;
  signals = nextSignals;
  emit();
}

export function handleCrossTabDisplayStorage(rawValue: string | null): void {
  ensureInitialized();
  const nextPref = parseDisplayPreference(rawValue);
  if (rawValue === "auto" || rawValue === "lite" || rawValue === "full") {
    hasStoredPreference = true;
  }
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
  lagMonitorState = createLagMonitorState();
  lagPromptOpen = false;
  lagPromptPending = false;
  lagPromptReason = null;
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
    lagMonitorState = createLagMonitorState();
    lagPromptOpen = false;
    lagPromptPending = false;
    lagPromptReason = null;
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

  if (lagPromptPending) {
    if (preference !== "full" || lagPromptDismissed || lagPromptOpen) {
      lagPromptPending = false;
      lagPromptReason = null;
      changed = true;
    } else if (!isLagPromptBlocked()) {
      lagPromptOpen = true;
      lagPromptPending = false;
      changed = true;
    }
  }

  if (changed) {
    emit();
  }
}

export function reportDisplayLagSignal(
  source?: string,
  recommended: LagPromptRecommendation = "lite",
): void {
  void source;
  ensureInitialized();
  if (preference !== "full" || lagPromptDismissed || lagPromptOpen) {
    return;
  }
  if (lagPromptPending && !(recommended === "lite" && lagPromptRecommended !== "lite")) {
    return;
  }
  if (typeof document !== "undefined" && document.visibilityState !== "visible") {
    return;
  }
  triggerLagPrompt("runtime-lag", recommended);
}

export function recordMeasuredInteraction(durationMs: number): void {
  ensureInitialized();
  const visible =
    typeof document === "undefined"
      ? true
      : document.visibilityState === "visible";

  if (preference === "auto") {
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
    return;
  }

  if (preference === "full" && !lagPromptDismissed && !lagPromptOpen && !lagPromptPending) {
    const nextLag = recordFullModeLagSample(lagMonitorState, durationMs, { visible });
    lagMonitorState = nextLag;
    if (nextLag.stutterDetected) {
      triggerLagPrompt("runtime-lag", nextLag.recommendedPreference ?? "lite");
    }
  }
}

/**
 * Measure one eligible UI interaction (tap -> next rendered paint) when Auto or Full lag monitoring is active.
 * - Runs on demand only for explicit interactions (never continuous rAF or synthetic benchmarks).
 * - Discards the sample if the document becomes hidden before paint (MOB-09).
 * - Does nothing when `performance.now` / `requestAnimationFrame` are unavailable (MOB-04).
 */
export function measureDisplayInteraction(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  ensureInitialized();
  const shouldMeasureAuto = preference === "auto";
  const shouldMeasureFull =
    preference === "full" && !lagPromptDismissed && !lagPromptOpen && !lagPromptPending;
  if (!shouldMeasureAuto && !shouldMeasureFull) return;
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

export function getDisplayModeSnapshot(): DisplayModeSnapshot {
  return getClientSnapshot();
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
  preference = DEFAULT_DISPLAY_PREFERENCE;
  hasStoredPreference = false;
  signals = {};
  autoState = createAutoEvalState({});
  lagMonitorState = createLagMonitorState();
  lagPromptOpen = false;
  lagPromptPending = false;
  lagPromptDismissed = false;
  lagPromptReason = null;
  lagPromptRecommended = "lite";
  persistence = "stored";
  lastNotice = null;
  pendingCrossTabPreference = null;
  measurementInFlight = false;
  transitionLocks.clear();
  listeners.clear();
  snapshot = SERVER_SNAPSHOT;
}
