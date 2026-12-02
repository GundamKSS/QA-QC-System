/**
 * Central Mobile & Staff Display Mode Rules (docs/22-mobile-performance-plan.md).
 *
 * Pure, side-effect-free decision logic separating:
 * - Stored device preference (`auto` | `lite` | `full`)
 * - Effective UI mode (`lite` | `balanced` | `full`)
 * - Login 3D stage tier (`3d` | `static`)
 * - Experimental Auto interaction latency evaluator (5 samples/batch, 200ms threshold, 2 consecutive batches)
 */

export const DISPLAY_MODE_STORAGE_KEY = "qcheck.displayMode.v1";
export const DISPLAY_MODE_LAG_DISMISSED_KEY = "qcheck.displayMode.lagDismissed.v1";

export type DisplayPreference = "auto" | "lite" | "full";
export type EffectiveDisplayMode = "lite" | "balanced" | "full";
export type DisplayPersistence = "stored" | "session-only";
export type StageTierDecision = "3d" | "static";
export type LagPromptReason = "hardware-spec" | "runtime-lag";
export type LagPromptRecommendation = "lite" | "auto";

export const DEFAULT_DISPLAY_PREFERENCE: DisplayPreference = "full";

export const AUTO_BATCH_SIZE = 5;
export const LAG_MODERATE_THRESHOLD_MS = 150;
export const AUTO_SLOW_THRESHOLD_MS = 200;
export const LAG_SEVERE_THRESHOLD_MS = 280;
export const AUTO_SLOW_SAMPLES_TO_DEGRADE = 3;
export const AUTO_CONSECUTIVE_BATCHES_REQUIRED = 2;

export type DisplayDeviceSignals = {
  /** Reported `navigator.deviceMemory` in GB, or `undefined` if unsupported. Never treat missing as 0. */
  deviceMemoryGb?: number;
  /** Reported `navigator.hardwareConcurrency` (logical CPU threads), or `undefined` if unsupported. */
  hardwareConcurrency?: number;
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

export type LagMonitorState = {
  currentBatch: number[];
  consecutiveModerateBatches: number;
  consecutiveSlowBatches: number;
  stutterDetected: boolean;
  recommendedPreference: LagPromptRecommendation | null;
};

export type DisplayOptionMeta = {
  value: DisplayPreference;
  label: string;
  description: string;
};

export const DISPLAY_MODE_OPTIONS: readonly DisplayOptionMeta[] = [
  {
    value: "full",
    label: "แสดงเต็ม",
    description: "เปิดภาพ 3D เบลอกระจก และเอฟเฟกต์ครบทุกจุด หากเริ่มกระตุกจะถามให้เลือกโหมด",
  },
  {
    value: "auto",
    label: "อัตโนมัติ",
    description: "แบบผสมระหว่างแสดงเต็มกับเรียบง่าย ปิดเบลอและ 3D คงลูกเล่นเบา ๆ และลดระดับเพิ่มถ้ายังช้า",
  },
  {
    value: "lite",
    label: "เรียบง่าย",
    description: "ตัดเอฟเฟกต์และเบลอทั้งหมด ถมสีพื้นหลังทึบ เน้นเร็วและลื่นที่สุด",
  },
] as const;

export const DISPLAY_MODE_COPY = {
  sectionTitle: "การแสดงผลบนเครื่องนี้",
  savedNotice: "บันทึกการแสดงผลบนเครื่องนี้แล้ว",
  sessionOnlyNotice: "ใช้กับการเปิดครั้งนี้",
  reducedMotionNote: "เครื่องเปิดลดการเคลื่อนไหวไว้ จึงใช้ภาพนิ่งและข้อความสถานะในทุกโหมด",
  activeLiteHint: "ขณะนี้ใช้แบบเรียบง่าย",
  activeBalancedHint: "ขณะนี้ใช้แบบสมดุล (ผสมแสดงเต็มกับเรียบง่าย)",
  activeFullHint: "ขณะนี้ใช้แบบแสดงเต็ม",
  pendingLiteHint: "จะเปลี่ยนเป็นแบบเรียบง่ายเมื่อเปลี่ยนหน้า",
  pendingBalancedHint: "จะเปลี่ยนเป็นแบบสมดุลเมื่อเปลี่ยนหน้า",
  pendingFullHint: "จะเปลี่ยนเป็นแบบแสดงเต็มเมื่อเปลี่ยนหน้า",
  lagPromptTitle: "พบว่าการแสดงผลบนเครื่องนี้เริ่มกระตุก",
  lagPromptDescription:
    "เลือกโหมดการแสดงผลที่เหมาะกับเครื่องนี้ได้เลย เปลี่ยนกลับภายหลังได้ที่ เพิ่มเติม → การแสดงผลบนเครื่องนี้",
  hardwareLiteTitle: "แนะนำโหมดเรียบง่ายสำหรับเครื่องนี้",
  hardwareLiteDescription:
    "ตรวจพบว่าเครื่องนี้มีทรัพยากรจำกัดหรือเปิดโหมดประหยัดไว้ แนะนำโหมดเรียบง่ายเพื่อให้ทำงานได้ลื่นที่สุด เปลี่ยนภายหลังได้ที่ เพิ่มเติม",
  hardwareAutoTitle: "เลือกโหมดการแสดงผลให้เหมาะกับเครื่องนี้",
  hardwareAutoDescription:
    "แนะนำโหมดอัตโนมัติ (แบบผสม) เพื่อตัดเบลอและ 3D ที่กินเครื่อง แต่ยังคงความลื่นและลูกเล่นเบา ๆ ไว้ เปลี่ยนภายหลังได้ที่ เพิ่มเติม",
  lagAutoTitle: "พบว่าการแสดงผลบนเครื่องนี้เริ่มหน่วง",
  lagAutoDescription:
    "แนะนำเปลี่ยนเป็นโหมดอัตโนมัติ (แบบผสม) เพื่อตัดเบลอและ 3D ออกให้ลื่นขึ้น หรือเลือกโหมดเรียบง่ายได้ทันที",
  lagLiteTitle: "พบว่าการแสดงผลบนเครื่องนี้เริ่มกระตุก",
  lagLiteDescription:
    "แนะนำเปลี่ยนเป็นโหมดเรียบง่ายเพื่อตัดเอฟเฟกต์และเบลอทั้งหมดให้ทำงานได้เร็วขึ้น เปลี่ยนกลับภายหลังได้ที่ เพิ่มเติม",
  lagPromptRecommendedBadge: "แนะนำ",
  lagPromptLaterButton: "ไว้ก่อน",
  lagPromptChoiceLiteLabel: "เรียบง่าย",
  lagPromptChoiceAutoLabel: "อัตโนมัติ",
  lagPromptChoiceFullLabel: "ใช้แบบแสดงเต็มต่อไป",
} as const;

/** Parse persisted value; unknown, empty, or unreadable values safely default to `"full"`. */
export function parseDisplayPreference(raw: unknown): DisplayPreference {
  if (raw === "auto" || raw === "lite" || raw === "full") {
    return raw;
  }
  return DEFAULT_DISPLAY_PREFERENCE;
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
 * - Other devices start in `balanced` (hybrid mode: solid surfaces without heavy blur or 3D,
 *   while keeping lightweight transitions and SVG/loader animations).
 */
export function initialAutoMode(signals: DisplayDeviceSignals): EffectiveDisplayMode {
  if (hasLowResourceSignal(signals)) return "lite";
  return "balanced";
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
 * Stage 1 hardware-spec recommendation for first-time devices (no preference stored yet).
 * - Low-spec (`saveData`, `reducedMotion`, RAM <= 2 GB, CPU <= 2 cores, or touch CPU <= 4 cores) -> `"lite"` (เรียบง่าย).
 * - Mid-spec (touch RAM <= 4 GB — e.g. Android 4–6 GB devices reported in Chrome's 4 GB bucket such as OPPO A6 Pro 5G —
 *   or CPU <= 4 cores paired with RAM <= 4 GB) -> `"auto"` (อัตโนมัติ / สมดุล).
 * - Capable / unknown RAM (e.g. modern iPhones on Safari with >= 6 cores, desktops with >= 8 GB) -> `null` (stay on `"full"`).
 * Missing RAM (`undefined`) or missing CPU (`undefined`) is NEVER treated as 0.
 */
export function assessInitialHardwareRecommendation(
  signals: DisplayDeviceSignals,
): LagPromptRecommendation | null {
  if (signals.saveData === true) return "lite";
  if (signals.reducedMotion === true) return "lite";

  const hasMemory =
    typeof signals.deviceMemoryGb === "number" && Number.isFinite(signals.deviceMemoryGb);
  const hasCores =
    typeof signals.hardwareConcurrency === "number" && Number.isFinite(signals.hardwareConcurrency);

  if (hasMemory && signals.deviceMemoryGb! <= 2) return "lite";
  if (hasCores && signals.hardwareConcurrency! <= 2) return "lite";
  if (signals.coarsePointer && hasCores && signals.hardwareConcurrency! <= 4) return "lite";

  if (signals.coarsePointer && hasMemory && signals.deviceMemoryGb! <= 4) return "auto";
  if (hasCores && signals.hardwareConcurrency! <= 4 && hasMemory && signals.deviceMemoryGb! <= 4) {
    return "auto";
  }

  return null;
}

export function createLagMonitorState(): LagMonitorState {
  return {
    currentBatch: [],
    consecutiveModerateBatches: 0,
    consecutiveSlowBatches: 0,
    stutterDetected: false,
    recommendedPreference: null,
  };
}

/**
 * Stage 2 runtime tap-to-paint latency evaluator while running in `"full"` mode:
 * - Severe stutter: >= 3 of 5 > 280ms in 1 batch (5 taps) -> recommend `"lite"` immediately.
 * - Sustained slow: >= 3 of 5 > 200ms in 2 consecutive batches (10 taps) -> recommend `"lite"`.
 * - Moderate strain: >= 3 of 5 > 150ms in 2 consecutive batches (10 taps) -> recommend `"auto"`.
 * Ignores hidden/background samples and invalid timings; mixed/fast batches reset streaks.
 */
export function recordFullModeLagSample(
  state: LagMonitorState,
  durationMs: number,
  options?: { visible?: boolean },
): LagMonitorState {
  if (state.stutterDetected) return state;
  if (options?.visible === false) return state;
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
    return state;
  }

  const nextBatch = [...state.currentBatch, durationMs];
  if (nextBatch.length < AUTO_BATCH_SIZE) {
    return { ...state, currentBatch: nextBatch };
  }

  const severeCount = nextBatch.filter((ms) => ms > LAG_SEVERE_THRESHOLD_MS).length;
  const slowCount = nextBatch.filter((ms) => ms > AUTO_SLOW_THRESHOLD_MS).length;
  const moderateCount = nextBatch.filter((ms) => ms > LAG_MODERATE_THRESHOLD_MS).length;

  if (severeCount >= AUTO_SLOW_SAMPLES_TO_DEGRADE) {
    return {
      currentBatch: [],
      consecutiveModerateBatches: state.consecutiveModerateBatches + 1,
      consecutiveSlowBatches: state.consecutiveSlowBatches + 1,
      stutterDetected: true,
      recommendedPreference: "lite",
    };
  }

  if (slowCount >= AUTO_SLOW_SAMPLES_TO_DEGRADE) {
    const consecutiveSlowBatches = state.consecutiveSlowBatches + 1;
    const consecutiveModerateBatches = state.consecutiveModerateBatches + 1;
    if (consecutiveSlowBatches >= AUTO_CONSECUTIVE_BATCHES_REQUIRED) {
      return {
        currentBatch: [],
        consecutiveModerateBatches,
        consecutiveSlowBatches,
        stutterDetected: true,
        recommendedPreference: "lite",
      };
    }
    if (consecutiveModerateBatches >= AUTO_CONSECUTIVE_BATCHES_REQUIRED) {
      return {
        currentBatch: [],
        consecutiveModerateBatches,
        consecutiveSlowBatches,
        stutterDetected: true,
        recommendedPreference: "auto",
      };
    }
    return {
      currentBatch: [],
      consecutiveModerateBatches,
      consecutiveSlowBatches,
      stutterDetected: false,
      recommendedPreference: null,
    };
  }

  if (moderateCount >= AUTO_SLOW_SAMPLES_TO_DEGRADE) {
    const consecutiveModerateBatches = state.consecutiveModerateBatches + 1;
    const stutterDetected = consecutiveModerateBatches >= AUTO_CONSECUTIVE_BATCHES_REQUIRED;
    return {
      currentBatch: [],
      consecutiveModerateBatches,
      consecutiveSlowBatches: 0,
      stutterDetected,
      recommendedPreference: stutterDetected ? "auto" : null,
    };
  }

  return {
    currentBatch: [],
    consecutiveModerateBatches: 0,
    consecutiveSlowBatches: 0,
    stutterDetected: false,
    recommendedPreference: null,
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
      ? (state.activeMode === "lite" ? "balanced" : null)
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
  if (effectiveMode === "lite") return DISPLAY_MODE_COPY.activeLiteHint;
  if (effectiveMode === "balanced") return DISPLAY_MODE_COPY.activeBalancedHint;
  return DISPLAY_MODE_COPY.activeFullHint;
}

/**
 * Login / Auth 3D stage decision (docs/22 §1, §3, §4, MOB-01, MOB-05):
 * - Non-`full` effective mode (`lite` or `balanced`) -> `"static"` (never probes WebGL2 or loads Three.js chunk).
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
  if (input.effectiveMode !== "full") return "static";
  if (input.signals.reducedMotion) return "static";
  if (hasLowResourceSignal(input.signals)) return "static";
  if (!input.hasWebGL2) return "static";
  return "3d";
}
