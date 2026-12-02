/**
 * Central Mobile & Staff Display Mode Rules (docs/22-mobile-performance-plan.md).
 *
 * Pure, side-effect-free decision logic separating:
 * - Stored device preference (`auto` | `lite` | `full`)
 * - Effective UI mode (`lite` | `full`)
 * - Login 3D stage tier (`3d` | `static`)
 * - Experimental Auto interaction latency evaluator (5 samples/batch, 200ms threshold, 2 consecutive batches)
 */

export const DISPLAY_MODE_STORAGE_KEY = "qcheck.displayMode.v1";

export type DisplayPreference = "auto" | "lite" | "full";
export type EffectiveDisplayMode = "lite" | "full";
export type DisplayPersistence = "stored" | "session-only";
export type StageTierDecision = "3d" | "static";

export const AUTO_BATCH_SIZE = 5;
export const AUTO_SLOW_THRESHOLD_MS = 200;
export const AUTO_SLOW_SAMPLES_TO_DEGRADE = 3;
export const AUTO_CONSECUTIVE_BATCHES_REQUIRED = 2;

export type DisplayDeviceSignals = {
  /** Reported `navigator.deviceMemory` in GB, or `undefined` if unsupported. Never treat missing as 0. */
  deviceMemoryGb?: number;
  /** Reported `navigator.connection?.saveData`. */
  saveData?: boolean;
  /** OS / browser `(prefers-reduced-motion: reduce)`. */
  reducedMotion?: boolean;
  /** Touch-primary `(pointer: coarse)`. Touch alone never disqualifies `full` mode. */
  coarsePointer?: boolean;
};

export type AutoEvalState = {
  initialMode: EffectiveDisplayMode;
  activeMode: EffectiveDisplayMode;
  pendingMode: EffectiveDisplayMode | null;
  /** Once downgraded for slowness in Auto, remain in `lite` for the rest of this app session. */
  lockedLiteForSession: boolean;
  currentBatch: number[];
  consecutiveSlowBatches: number;
  consecutiveFastBatches: number;
};

export type DisplayOptionMeta = {
  value: DisplayPreference;
  label: string;
  description: string;
};

export const DISPLAY_MODE_OPTIONS: readonly DisplayOptionMeta[] = [
  {
    value: "auto",
    label: "อัตโนมัติ",
    description: "ปรับลูกเล่นตามความลื่นของเครื่อง",
  },
  {
    value: "lite",
    label: "เน้นความลื่น",
    description: "ใช้ภาพนิ่งและลดเอฟเฟกต์ระหว่างทำงาน",
  },
  {
    value: "full",
    label: "แสดงเต็ม",
    description: "แสดงภาพและเอฟเฟกต์ที่เครื่องรองรับ",
  },
] as const;

export const DISPLAY_MODE_COPY = {
  sectionTitle: "การแสดงผลบนเครื่องนี้",
  savedNotice: "บันทึกการแสดงผลบนเครื่องนี้แล้ว",
  sessionOnlyNotice: "ใช้กับการเปิดครั้งนี้",
  reducedMotionNote: "เครื่องเปิดลดการเคลื่อนไหวไว้ จึงใช้ภาพนิ่งและข้อความสถานะในทุกโหมด",
  activeLiteHint: "ขณะนี้ใช้แบบเน้นความลื่น",
  activeFullHint: "ขณะนี้ใช้แบบแสดงเต็ม",
  pendingLiteHint: "จะเปลี่ยนเป็นแบบเน้นความลื่นเมื่อเปลี่ยนหน้า",
  pendingFullHint: "จะเปลี่ยนเป็นแบบแสดงเต็มเมื่อเปลี่ยนหน้า",
} as const;

/** Parse persisted value; unknown, empty, or unreadable values safely default to `"auto"`. */
export function parseDisplayPreference(raw: unknown): DisplayPreference {
  if (raw === "auto" || raw === "lite" || raw === "full") {
    return raw;
  }
  return "auto";
}

/**
 * Low-resource device signal (docs/22 §3):
 * - Save-Data enabled, OR
 * - Reported RAM (`deviceMemoryGb`) is a finite number <= 2 GB.
 * Missing RAM (`undefined` / `NaN`) is NEVER treated as 0.
 * Touch (`coarsePointer`) alone is NOT a low-resource signal.
 */
export function hasLowResourceSignal(signals: DisplayDeviceSignals): boolean {
  if (signals.saveData === true) return true;
  if (
    typeof signals.deviceMemoryGb === "number" &&
    Number.isFinite(signals.deviceMemoryGb) &&
    signals.deviceMemoryGb <= 2
  ) {
    return true;
  }
  return false;
}

/**
 * Initial effective mode when preference is `"auto"`:
 * - Low-resource devices (`saveData` or RAM <= 2 GB) start in `lite`.
 * - Touch/mobile devices without runtime evidence yet start in `lite` for fast first render,
 *   and may promote to `full` on the next safe page transition after 2 smooth batches (MOB-02).
 * - Standard desktops without low-resource signals start in `full` (MOB-10 regression safety).
 */
export function initialAutoMode(signals: DisplayDeviceSignals): EffectiveDisplayMode {
  if (hasLowResourceSignal(signals)) return "lite";
  if (signals.coarsePointer) return "lite";
  return "full";
}

export function createAutoEvalState(signals: DisplayDeviceSignals): AutoEvalState {
  const initial = initialAutoMode(signals);
  return {
    initialMode: initial,
    activeMode: initial,
    pendingMode: null,
    lockedLiteForSession: false,
    currentBatch: [],
    consecutiveSlowBatches: 0,
    consecutiveFastBatches: 0,
  };
}

/**
 * Record one eligible tap-to-visual-response latency sample (ms) for the Auto evaluator.
 *
 * Experimental baseline (docs/22 §3):
 * - Collect only while the page is visible (`visible !== false`); ignore hidden/background time (MOB-09).
 * - Evaluate in batches of 5 valid samples:
 *   - >= 3 of 5 > 200ms in 2 consecutive batches -> lock `lite` for session and queue `lite` for next safe page change.
 *   - 5 of 5 <= 200ms in 2 consecutive batches (without low-resource signals or session lock) -> queue `full` for next safe page change.
 *   - Mixed batches reset streaks and keep the current level.
 */
export function recordInteractionSample(
  state: AutoEvalState,
  durationMs: number,
  signals: DisplayDeviceSignals,
  options?: { visible?: boolean },
): AutoEvalState {
  if (options?.visible === false) return state;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
    return state;
  }

  const nextBatch = [...state.currentBatch, durationMs];
  if (nextBatch.length < AUTO_BATCH_SIZE) {
    return { ...state, currentBatch: nextBatch };
  }

  const slowCount = nextBatch.filter((ms) => ms > AUTO_SLOW_THRESHOLD_MS).length;
  const isSlowBatch = slowCount >= AUTO_SLOW_SAMPLES_TO_DEGRADE;
  const isFastBatch = slowCount === 0;

  if (isSlowBatch) {
    const consecutiveSlowBatches = state.consecutiveSlowBatches + 1;
    const shouldLockLite = consecutiveSlowBatches >= AUTO_CONSECUTIVE_BATCHES_REQUIRED;
    const lockedLiteForSession = state.lockedLiteForSession || shouldLockLite;
    const pendingMode = shouldLockLite
      ? (state.activeMode === "lite" ? null : "lite")
      : state.pendingMode;
    return {
      ...state,
      currentBatch: [],
      consecutiveSlowBatches,
      consecutiveFastBatches: 0,
      lockedLiteForSession,
      pendingMode,
    };
  }

  if (isFastBatch) {
    const consecutiveFastBatches = state.consecutiveFastBatches + 1;
    const canUpgrade =
      consecutiveFastBatches >= AUTO_CONSECUTIVE_BATCHES_REQUIRED &&
      !state.lockedLiteForSession &&
      !hasLowResourceSignal(signals);
    const pendingMode = canUpgrade
      ? (state.activeMode === "full" ? null : "full")
      : state.pendingMode;
    return {
      ...state,
      currentBatch: [],
      consecutiveSlowBatches: 0,
      consecutiveFastBatches,
      pendingMode,
    };
  }

  // Mixed batch (1–2 slow out of 5): hold current level and reset consecutive streaks.
  return {
    ...state,
    currentBatch: [],
    consecutiveSlowBatches: 0,
    consecutiveFastBatches: 0,
  };
}

/**
 * Commit a queued Auto mode transition ONLY at a safe transition point
 * (never while camera, video recording, form typing, or submission is active — MOB-03).
 */
export function commitPendingAutoTransition(
  state: AutoEvalState,
  isSafeTransition: boolean,
): AutoEvalState {
  if (!isSafeTransition || state.pendingMode === null) return state;
  return {
    ...state,
    activeMode: state.pendingMode,
    pendingMode: null,
  };
}

export function resolveEffectiveDisplayMode(
  preference: DisplayPreference,
  autoState: AutoEvalState,
): EffectiveDisplayMode {
  if (preference === "lite") return "lite";
  if (preference === "full") return "full";
  return autoState.activeMode;
}

export function activeDisplayModeHint(effectiveMode: EffectiveDisplayMode): string {
  return effectiveMode === "lite"
    ? DISPLAY_MODE_COPY.activeLiteHint
    : DISPLAY_MODE_COPY.activeFullHint;
}

/**
 * Login / Auth 3D stage decision (docs/22 §1, §3, §4, MOB-01, MOB-05):
 * - `lite` effective mode -> `"static"` (never probes WebGL2 or loads Three.js chunk).
 * - `prefers-reduced-motion` -> `"static"` (static image instead of decorative animation in all modes).
 * - `saveData` or RAM <= 2 GB -> `"static"` (suppress 3D bundle when resources are insufficient).
 * - Missing WebGL2 -> `"static"` (even if employee picked `"full"`, MOB-05).
 */
export function resolveStageTierDecision(input: {
  effectiveMode: EffectiveDisplayMode;
  signals: DisplayDeviceSignals;
  hasWebGL2: boolean;
  forceStatic?: boolean;
}): StageTierDecision {
  if (input.forceStatic) return "static";
  if (input.effectiveMode === "lite") return "static";
  if (input.signals.reducedMotion) return "static";
  if (hasLowResourceSignal(input.signals)) return "static";
  if (!input.hasWebGL2) return "static";
  return "3d";
}
