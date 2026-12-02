import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialQuality } from "@/components/canvas/quality";
import {
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_OPTIONS,
  DISPLAY_MODE_STORAGE_KEY,
  activeDisplayModeHint,
  commitPendingAutoTransition,
  createAutoEvalState,
  hasLowResourceSignal,
  initialAutoMode,
  parseDisplayPreference,
  recordInteractionSample,
  resolveEffectiveDisplayMode,
  resolveStageTierDecision,
} from "@/lib/display-mode/rules";
import {
  acquireDisplayTransitionLock,
  handleCrossTabDisplayStorage,
  isDisplayTransitionBlocked,
  notifySafeDisplayTransition,
  recordMeasuredInteraction,
  resetDisplayModeStoreForTests,
  setDisplayPreference,
} from "@/lib/display-mode/store";
import {
  UNIT_PHOTO_DRAFT_SAVE_ERROR,
  persistUnitPhotoDraft,
} from "@/lib/inspections/unit-photo-draft";
import type { UnitWalkaroundPhoto } from "@/lib/inspections/types";

function makeMemoryStorage(throwOnWrite = false) {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (throwOnWrite) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
  } satisfies Storage;
}

function stubBrowserEnv(options?: {
  storage?: Storage;
  deviceMemory?: number;
  saveData?: boolean;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  visibilityState?: DocumentVisibilityState;
  pathname?: string;
}) {
  const storage = options?.storage ?? makeMemoryStorage();
  const rootDataset: Record<string, string> = {};
  const matchMedia = vi.fn((query: string) => ({
    matches:
      query.includes("prefers-reduced-motion")
        ? Boolean(options?.reducedMotion)
        : query.includes("pointer: coarse")
          ? Boolean(options?.coarsePointer)
          : false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));

  vi.stubGlobal("window", {
    localStorage: storage,
    matchMedia,
    location: { pathname: options?.pathname ?? "/home", search: "" },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("navigator", {
    deviceMemory: options?.deviceMemory,
    connection: options?.saveData !== undefined ? { saveData: options.saveData } : undefined,
  });
  vi.stubGlobal("document", {
    documentElement: { dataset: rootDataset },
    visibilityState: options?.visibilityState ?? "visible",
    activeElement: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });

  return { storage, rootDataset };
}

describe("Mobile Display Mode Rules & Acceptance Cases (docs/22)", () => {
  beforeEach(() => {
    resetDisplayModeStoreForTests();
  });

  afterEach(() => {
    resetDisplayModeStoreForTests();
    vi.unstubAllGlobals();
  });

  it("exposes exact Thai options and parses unknown/missing storage values safely as auto", () => {
    expect(DISPLAY_MODE_OPTIONS.map((o) => o.value)).toEqual(["auto", "lite", "full"]);
    expect(DISPLAY_MODE_OPTIONS[0].label).toBe("อัตโนมัติ");
    expect(DISPLAY_MODE_OPTIONS[1].label).toBe("เน้นความลื่น");
    expect(DISPLAY_MODE_OPTIONS[2].label).toBe("แสดงเต็ม");
    expect(parseDisplayPreference(null)).toBe("auto");
    expect(parseDisplayPreference(undefined)).toBe("auto");
    expect(parseDisplayPreference("invalid")).toBe("auto");
    expect(parseDisplayPreference("lite")).toBe("lite");
    expect(parseDisplayPreference("full")).toBe("full");
    expect(activeDisplayModeHint("lite")).toBe("ขณะนี้ใช้แบบเน้นความลื่น");
    expect(activeDisplayModeHint("full")).toBe("ขณะนี้ใช้แบบแสดงเต็ม");
  });

  it("MOB-01: defaults to auto on first open, persists lite selection across reloads, and skips 3D in lite", () => {
    const storage = makeMemoryStorage();
    stubBrowserEnv({ storage, coarsePointer: false, deviceMemory: 8 });

    // Initial state defaults to auto
    const res = setDisplayPreference("lite");
    expect(res.persistence).toBe("stored");
    expect(res.notice).toBe(DISPLAY_MODE_COPY.savedNotice);
    expect(storage.getItem(DISPLAY_MODE_STORAGE_KEY)).toBe("lite");

    // Simulate reload: store re-reads persisted "lite"
    resetDisplayModeStoreForTests();
    const { rootDataset } = stubBrowserEnv({ storage, coarsePointer: false, deviceMemory: 8 });
    notifySafeDisplayTransition();
    expect(rootDataset.displayPreference).toBe("lite");
    expect(rootDataset.displayMode).toBe("lite");

    // 3D stage is strictly skipped ("static") in lite mode even when WebGL2 exists
    expect(
      resolveStageTierDecision({
        effectiveMode: "lite",
        signals: { deviceMemoryGb: 8, saveData: false, reducedMotion: false },
        hasWebGL2: true,
      }),
    ).toBe("static");
  });

  it("MOB-02: capable touch device starts fast in lite under auto and upgrades to full after 2 smooth batches on next page", () => {
    const touchSignals = { coarsePointer: true, deviceMemoryGb: 6, saveData: false };
    expect(hasLowResourceSignal(touchSignals)).toBe(false);
    expect(initialAutoMode(touchSignals)).toBe("lite");

    let state = createAutoEvalState(touchSignals);
    // Batch 1: 5 fast samples <= 200ms -> not upgraded yet
    for (let i = 0; i < 5; i++) {
      state = recordInteractionSample(state, 45, touchSignals);
    }
    expect(state.consecutiveFastBatches).toBe(1);
    expect(state.pendingMode).toBeNull();

    // Batch 2: 5 fast samples <= 200ms -> queues "full" for next safe page change
    for (let i = 0; i < 5; i++) {
      state = recordInteractionSample(state, 120, touchSignals);
    }
    expect(state.consecutiveFastBatches).toBe(2);
    expect(state.activeMode).toBe("lite");
    expect(state.pendingMode).toBe("full");

    // Safe page transition commits "full"
    state = commitPendingAutoTransition(state, true);
    expect(state.activeMode).toBe("full");
    expect(state.pendingMode).toBeNull();

    // Capable touch device allowed to run high quality 3D when full/promoted
    expect(initialQuality({ cores: 8, memoryGb: 8, coarsePointer: true, allowCoarseHigh: true })).toBe("high");
  });

  it("MOB-03: repeated slowness queues lite, defers while camera/submitting is active, and locks lite for session", () => {
    const { rootDataset } = stubBrowserEnv({ coarsePointer: false, deviceMemory: 8 });
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("full");

    // Hold transition lock (e.g. camera open or submitting)
    const releaseCamera = acquireDisplayTransitionLock("camera-scan");
    expect(isDisplayTransitionBlocked()).toBe(true);

    // 2 consecutive slow batches (>= 3 of 5 > 200ms)
    for (let batch = 0; batch < 2; batch++) {
      for (const ms of [250, 310, 220, 90, 80]) {
        recordMeasuredInteraction(ms);
      }
    }

    // Attempt transition while camera is open -> MUST NOT switch mid-task
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("full");

    // Release camera lock and navigate to next page -> switches to lite
    releaseCamera();
    expect(isDisplayTransitionBlocked()).toBe(false);
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("lite");

    // Once downgraded to lite in Auto, 2 fast batches MUST NOT climb back in same session
    for (let i = 0; i < 10; i++) {
      recordMeasuredInteraction(30);
    }
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("lite");

    // Employee can still manually override to full at any time
    setDisplayPreference("full");
    expect(rootDataset.displayMode).toBe("full");
  });

  it("MOB-03 cross-tab: defers storage changes from another tab while active in runner or locked", () => {
    const { rootDataset } = stubBrowserEnv({
      coarsePointer: false,
      deviceMemory: 8,
      pathname: "/inspections/unit-123",
    });
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("full");

    // Another tab switches preference to "lite" while this tab is in active runner
    handleCrossTabDisplayStorage("lite");
    expect(rootDataset.displayMode).toBe("full");

    // Safe route change applies the queued preference
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("lite");
  });

  it("MOB-04: missing RAM is never treated as 0, and blocked storage falls back to session-only notice", () => {
    // Missing RAM (undefined) is NOT a low-resource signal
    expect(hasLowResourceSignal({ deviceMemoryGb: undefined, saveData: false })).toBe(false);
    expect(hasLowResourceSignal({ deviceMemoryGb: 2 })).toBe(true);
    expect(hasLowResourceSignal({ saveData: true })).toBe(true);

    // Blocked storage still allows selecting lite/full for current session with accurate notice
    const failingStorage = makeMemoryStorage(true);
    const { rootDataset } = stubBrowserEnv({ storage: failingStorage, deviceMemory: undefined });

    const res = setDisplayPreference("lite");
    expect(res.persistence).toBe("session-only");
    expect(res.notice).toBe(DISPLAY_MODE_COPY.sessionOnlyNotice);
    expect(rootDataset.displayMode).toBe("lite");

    // Returning to auto restarts evaluation
    const backToAuto = setDisplayPreference("auto");
    expect(backToAuto.persistence).toBe("session-only");
    expect(rootDataset.displayPreference).toBe("auto");
  });

  it("MOB-05: full mode falls back to static login poster without WebGL2 and respects reduced motion", () => {
    expect(
      resolveStageTierDecision({
        effectiveMode: "full",
        signals: { deviceMemoryGb: 8, saveData: false, reducedMotion: false },
        hasWebGL2: false,
      }),
    ).toBe("static");

    expect(
      resolveStageTierDecision({
        effectiveMode: "full",
        signals: { deviceMemoryGb: 8, saveData: false, reducedMotion: true },
        hasWebGL2: true,
      }),
    ).toBe("static");

    expect(
      resolveStageTierDecision({
        effectiveMode: "full",
        signals: { deviceMemoryGb: 8, saveData: false, reducedMotion: false },
        hasWebGL2: true,
      }),
    ).toBe("3d");
  });

  it("MOB-09: ignores samples collected while page is hidden/backgrounded and handles mixed batches", () => {
    const signals = { coarsePointer: false, deviceMemoryGb: 8 };
    let state = createAutoEvalState(signals);

    // Background samples must be ignored completely
    for (let i = 0; i < 10; i++) {
      state = recordInteractionSample(state, 5000, signals, { visible: false });
    }
    expect(state.currentBatch).toHaveLength(0);
    expect(state.consecutiveSlowBatches).toBe(0);
    expect(state.pendingMode).toBeNull();

    // Mixed batch (2 slow, 3 fast) resets streaks and holds current mode
    for (const ms of [350, 400, 50, 60, 70]) {
      state = recordInteractionSample(state, ms, signals, { visible: true });
    }
    expect(state.consecutiveSlowBatches).toBe(0);
    expect(state.consecutiveFastBatches).toBe(0);
    expect(state.pendingMode).toBeNull();
    expect(resolveEffectiveDisplayMode("auto", state)).toBe("full");
  });

  it("MOB-10: standard desktop without low-resource signals retains full design by default", () => {
    const desktopSignals = { coarsePointer: false, deviceMemoryGb: 8, saveData: false };
    const state = createAutoEvalState(desktopSignals);
    expect(resolveEffectiveDisplayMode("auto", state)).toBe("full");
  });

  it("MOB-11: unit photo draft never marks unsaved photo as saved on storage failure and recovers on retry", async () => {
    const frontPhoto: UnitWalkaroundPhoto = {
      slot: "FRONT",
      label: "ด้านหน้า",
      uri: "data:image/jpeg;base64,AAA",
      timestamp: "2026-12-01T08:00:00.000Z",
    };
    const backPhoto: UnitWalkaroundPhoto = {
      slot: "BACK",
      label: "ด้านหลัง",
      uri: "data:image/jpeg;base64,BBB",
      timestamp: "2026-12-01T08:01:00.000Z",
    };

    // First photo writes cleanly
    const first = await persistUnitPhotoDraft("unit-1", [frontPhoto], [], async () => true);
    expect(first.ok).toBe(true);
    expect(first.state.status).toBe("saved");
    expect(first.state.savedSlots).toEqual(["FRONT"]);
    expect(first.state.errorMessage).toBeNull();

    // Second photo fails storage write (e.g. disk/quota full)
    const failed = await persistUnitPhotoDraft(
      "unit-1",
      [frontPhoto, backPhoto],
      first.state.savedSlots,
      async () => false,
    );
    expect(failed.ok).toBe(false);
    expect(failed.state.status).toBe("error");
    expect(failed.state.errorMessage).toBe(UNIT_PHOTO_DRAFT_SAVE_ERROR);
    // Only FRONT (previously confirmed) remains in savedSlots; BACK is NOT marked saved
    expect(failed.state.savedSlots).toEqual(["FRONT"]);

    // Retry succeeds -> both FRONT and BACK are confirmed saved
    const retried = await persistUnitPhotoDraft(
      "unit-1",
      [frontPhoto, backPhoto],
      failed.state.savedSlots,
      async () => true,
    );
    expect(retried.ok).toBe(true);
    expect(retried.state.status).toBe("saved");
    expect(retried.state.savedSlots).toEqual(["FRONT", "BACK"]);
    expect(retried.state.errorMessage).toBeNull();
  });
});
