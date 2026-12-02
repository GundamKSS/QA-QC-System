import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialQuality } from "@/components/canvas/quality";
import {
  DEFAULT_DISPLAY_PREFERENCE,
  DISPLAY_MODE_COPY,
  DISPLAY_MODE_LAG_DISMISSED_KEY,
  DISPLAY_MODE_OPTIONS,
  DISPLAY_MODE_STORAGE_KEY,
  activeDisplayModeHint,
  assessInitialHardwareRecommendation,
  commitPendingAutoTransition,
  createAutoEvalState,
  createLagMonitorState,
  hasLowResourceSignal,
  initialAutoMode,
  parseDisplayPreference,
  recordFullModeLagSample,
  recordInteractionSample,
  resolveEffectiveDisplayMode,
  resolveStageTierDecision,
} from "@/lib/display-mode/rules";
import {
  acquireDisplayTransitionLock,
  dismissDisplayLagPrompt,
  evaluateInitialHardwarePrompt,
  getDisplayModeSnapshot,
  handleCrossTabDisplayStorage,
  isDisplayTransitionBlocked,
  isLagPromptBlocked,
  notifySafeDisplayTransition,
  recordMeasuredInteraction,
  reportDisplayLagSignal,
  resetDisplayModeStoreForTests,
  resolveDisplayLagPrompt,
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
  sessionStorage?: Storage;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  saveData?: boolean;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  visibilityState?: DocumentVisibilityState;
  pathname?: string;
  hasOtherOpenDialog?: boolean;
  activeInputFocused?: boolean;
}) {
  const storage = options?.storage ?? makeMemoryStorage();
  const sessionStorage = options?.sessionStorage ?? makeMemoryStorage();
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

  const documentStub = {
    documentElement: { dataset: rootDataset },
    visibilityState: options?.visibilityState ?? ("visible" as DocumentVisibilityState),
    activeElement: options?.activeInputFocused ? { matches: () => true } : null,
    querySelector: vi.fn((selector: string) => {
      if (options?.hasOtherOpenDialog && selector.includes("dialog[open]")) {
        return {};
      }
      return null;
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  vi.stubGlobal("window", {
    localStorage: storage,
    sessionStorage,
    matchMedia,
    location: { pathname: options?.pathname ?? "/home", search: "" },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("navigator", {
    deviceMemory: options?.deviceMemory,
    hardwareConcurrency: options?.hardwareConcurrency,
    connection: options?.saveData !== undefined ? { saveData: options.saveData } : undefined,
  });
  vi.stubGlobal("document", documentStub);

  return { storage, sessionStorage, rootDataset, documentStub };
}

describe("Mobile Display Mode Rules & Acceptance Cases (docs/22)", () => {
  beforeEach(() => {
    resetDisplayModeStoreForTests();
  });

  afterEach(() => {
    resetDisplayModeStoreForTests();
    vi.unstubAllGlobals();
  });

  it("exposes exact Thai options and parses unknown/missing storage values safely as full", () => {
    expect(DEFAULT_DISPLAY_PREFERENCE).toBe("full");
    expect(DISPLAY_MODE_OPTIONS.map((o) => o.value)).toEqual(["full", "auto", "lite"]);
    expect(DISPLAY_MODE_OPTIONS[0].label).toBe("แสดงเต็ม");
    expect(DISPLAY_MODE_OPTIONS[1].label).toBe("อัตโนมัติ");
    expect(DISPLAY_MODE_OPTIONS[2].label).toBe("เรียบง่าย");
    expect(parseDisplayPreference(null)).toBe("full");
    expect(parseDisplayPreference(undefined)).toBe("full");
    expect(parseDisplayPreference("invalid")).toBe("full");
    expect(parseDisplayPreference("auto")).toBe("auto");
    expect(parseDisplayPreference("lite")).toBe("lite");
    expect(parseDisplayPreference("full")).toBe("full");
    expect(activeDisplayModeHint("lite")).toBe("ขณะนี้ใช้แบบเรียบง่าย");
    expect(activeDisplayModeHint("balanced")).toBe("ขณะนี้ใช้แบบสมดุล (ผสมแสดงเต็มกับเรียบง่าย)");
    expect(activeDisplayModeHint("full")).toBe("ขณะนี้ใช้แบบแสดงเต็ม");
  });

  it("MOB-01: defaults to full on first open for mobile and desktop, persists lite across reloads, and skips 3D in lite", () => {
    const mobileStorage = makeMemoryStorage();
    const mobileEnv = stubBrowserEnv({ storage: mobileStorage, coarsePointer: true, deviceMemory: 2 });
    expect(getDisplayModeSnapshot().preference).toBe("full");
    expect(getDisplayModeSnapshot().effectiveMode).toBe("full");
    expect(mobileEnv.rootDataset.displayPreference).toBe("full");
    expect(mobileEnv.rootDataset.displayMode).toBe("full");

    resetDisplayModeStoreForTests();
    const storage = makeMemoryStorage();
    const desktopEnv = stubBrowserEnv({ storage, coarsePointer: false, deviceMemory: 8 });
    expect(getDisplayModeSnapshot().preference).toBe("full");
    expect(getDisplayModeSnapshot().effectiveMode).toBe("full");
    expect(desktopEnv.rootDataset.displayPreference).toBe("full");
    expect(desktopEnv.rootDataset.displayMode).toBe("full");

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

  it("MOB-02: capable devices run hybrid balanced mode under auto (skipping 3D) while low-resource devices start in lite", () => {
    const touchSignals = { coarsePointer: true, deviceMemoryGb: 6, saveData: false };
    expect(hasLowResourceSignal(touchSignals)).toBe(false);
    expect(initialAutoMode(touchSignals)).toBe("balanced");

    const desktopSignals = { coarsePointer: false, deviceMemoryGb: 8, saveData: false };
    expect(initialAutoMode(desktopSignals)).toBe("balanced");

    // Low-resource devices start and stay in lite under auto
    const lowSignals = { coarsePointer: true, deviceMemoryGb: 2, saveData: false };
    expect(initialAutoMode(lowSignals)).toBe("lite");
    let lowState = createAutoEvalState(lowSignals);
    for (let b = 0; b < 2; b++) {
      for (let i = 0; i < 5; i++) {
        lowState = recordInteractionSample(lowState, 40, lowSignals);
      }
    }
    expect(lowState.pendingMode).toBeNull();
    expect(lowState.activeMode).toBe("lite");

    // Capable device in auto stays balanced when smooth (never jumps to heavy full)
    let state = createAutoEvalState(touchSignals);
    for (let b = 0; b < 2; b++) {
      for (let i = 0; i < 5; i++) {
        state = recordInteractionSample(state, 45, touchSignals);
      }
    }
    expect(state.consecutiveFastBatches).toBe(2);
    expect(state.activeMode).toBe("balanced");
    expect(state.pendingMode).toBeNull();

    // Balanced mode skips 3D stage (hybrid: no WebGL 3D / blur, keeps light UI transitions)
    expect(
      resolveStageTierDecision({
        effectiveMode: "balanced",
        signals: { deviceMemoryGb: 8, saveData: false, reducedMotion: false },
        hasWebGL2: true,
      }),
    ).toBe("static");

    // 2 slow batches in balanced queue "lite", deferred until safe transition
    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        state = recordInteractionSample(state, ms, touchSignals);
      }
    }
    expect(state.pendingMode).toBe("lite");
    expect(commitPendingAutoTransition(state, false).activeMode).toBe("balanced");
    const committed = commitPendingAutoTransition(state, true);
    expect(committed.activeMode).toBe("lite");
    expect(committed.pendingMode).toBeNull();

    // Capable touch device allowed to run high quality 3D when explicitly in full mode
    expect(initialQuality({ cores: 8, memoryGb: 8, coarsePointer: true, allowCoarseHigh: true })).toBe("high");
  });

  it("MOB-03: in auto mode, starts in balanced, repeated slowness queues lite, defers while camera/submitting is active, and locks lite for session", () => {
    const { rootDataset } = stubBrowserEnv({ coarsePointer: false, deviceMemory: 8 });
    setDisplayPreference("auto");
    notifySafeDisplayTransition();
    expect(rootDataset.displayMode).toBe("balanced");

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
    expect(rootDataset.displayMode).toBe("balanced");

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
    expect(resolveEffectiveDisplayMode("auto", state)).toBe("balanced");
  });

  it("MOB-10: standard desktop without low-resource signals retains full design by default and uses balanced in auto", () => {
    const desktopSignals = { coarsePointer: false, deviceMemoryGb: 8, saveData: false };
    const state = createAutoEvalState(desktopSignals);
    expect(resolveEffectiveDisplayMode("auto", state)).toBe("balanced");

    stubBrowserEnv(desktopSignals);
    expect(getDisplayModeSnapshot().preference).toBe("full");
    expect(getDisplayModeSnapshot().effectiveMode).toBe("full");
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

describe("Default Full Mode & Lag Prompt Behavior", () => {
  beforeEach(() => {
    resetDisplayModeStoreForTests();
  });

  afterEach(() => {
    resetDisplayModeStoreForTests();
    vi.unstubAllGlobals();
  });

  it("pure lag monitor ignores hidden samples, resets on mixed batches, and detects 2 consecutive slow batches", () => {
    let state = createLagMonitorState();

    // Hidden samples must be ignored
    for (let i = 0; i < 10; i++) {
      state = recordFullModeLagSample(state, 500, { visible: false });
    }
    expect(state.stutterDetected).toBe(false);
    expect(state.currentBatch).toHaveLength(0);

    // 1 slow batch + 1 mixed batch resets consecutive slow count
    for (const ms of [250, 260, 270, 50, 60]) {
      state = recordFullModeLagSample(state, ms, { visible: true });
    }
    expect(state.consecutiveSlowBatches).toBe(1);
    for (const ms of [250, 260, 50, 60, 70]) {
      state = recordFullModeLagSample(state, ms, { visible: true });
    }
    expect(state.consecutiveSlowBatches).toBe(0);
    expect(state.stutterDetected).toBe(false);

    // 2 consecutive slow batches trigger stutterDetected
    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        state = recordFullModeLagSample(state, ms, { visible: true });
      }
    }
    expect(state.stutterDetected).toBe(true);
  });

  it("opens lag popup in full mode after 2 consecutive slow batches when safe, and ignores background/mixed samples", () => {
    const env = stubBrowserEnv({ coarsePointer: true, deviceMemory: 4 });

    // Background samples never trigger popup
    env.documentStub.visibilityState = "hidden";
    for (let i = 0; i < 10; i++) {
      recordMeasuredInteraction(500);
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // Mixed batch resets streak and never triggers popup
    env.documentStub.visibilityState = "visible";
    for (const ms of [250, 260, 50, 60, 70]) {
      recordMeasuredInteraction(ms);
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // 2 consecutive slow batches open lag popup immediately when safe
    for (let b = 0; b < 2; b++) {
      for (const ms of [240, 290, 220, 80, 90]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(false);
  });

  it("defers lag popup while camera/submission lock, focused input, or another dialog is active, then flushes when safe", () => {
    const env = stubBrowserEnv({
      coarsePointer: true,
      deviceMemory: 4,
      activeInputFocused: true,
      hasOtherOpenDialog: true,
    });
    const releaseCamera = acquireDisplayTransitionLock("camera-scan");
    expect(isLagPromptBlocked()).toBe(true);

    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(true);

    // Releasing camera lock while input is focused and another dialog is open MUST stay deferred
    releaseCamera();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(true);

    // Blur input & close other dialog -> safe transition opens popup
    env.documentStub.activeElement = null;
    env.documentStub.querySelector.mockReturnValue(null);
    expect(isLagPromptBlocked()).toBe(false);
    notifySafeDisplayTransition();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(false);
  });

  it("resolves lag popup choices: lite persists lite immediately, auto enters balanced on capable devices and lite on low-resource devices", () => {
    const storage = makeMemoryStorage();
    const sessionStorage = makeMemoryStorage();
    const { rootDataset } = stubBrowserEnv({ storage, sessionStorage, coarsePointer: true, deviceMemory: 6 });

    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);

    // Choose "lite"
    const liteRes = resolveDisplayLagPrompt("lite");
    expect(liteRes.persistence).toBe("stored");
    expect(storage.getItem(DISPLAY_MODE_STORAGE_KEY)).toBe("lite");
    expect(sessionStorage.getItem(DISPLAY_MODE_LAG_DISMISSED_KEY)).toBe("1");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(rootDataset.displayPreference).toBe("lite");
    expect(rootDataset.displayMode).toBe("lite");

    // Choose "auto" on capable device -> balanced hybrid mode, still able to downgrade to lite on 2 slow batches
    resetDisplayModeStoreForTests();
    const autoStorage = makeMemoryStorage();
    const autoSession = makeMemoryStorage();
    const autoEnv = stubBrowserEnv({
      storage: autoStorage,
      sessionStorage: autoSession,
      coarsePointer: true,
      deviceMemory: 6,
    });
    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);

    resolveDisplayLagPrompt("auto");
    expect(autoStorage.getItem(DISPLAY_MODE_STORAGE_KEY)).toBe("auto");
    expect(autoSession.getItem(DISPLAY_MODE_LAG_DISMISSED_KEY)).toBe("1");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(getDisplayModeSnapshot().preference).toBe("auto");
    expect(getDisplayModeSnapshot().effectiveMode).toBe("balanced");
    expect(getDisplayModeSnapshot().autoLockedLite).toBe(false);
    expect(autoEnv.rootDataset.displayPreference).toBe("auto");
    expect(autoEnv.rootDataset.displayMode).toBe("balanced");

    // Subsequent 2 slow batches in balanced mode downgrade to lite on next safe transition
    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    notifySafeDisplayTransition();
    expect(getDisplayModeSnapshot().effectiveMode).toBe("lite");
    expect(getDisplayModeSnapshot().autoLockedLite).toBe(true);

    // Choose "auto" on low-resource device -> directly enters lite
    resetDisplayModeStoreForTests();
    const lowStorage = makeMemoryStorage();
    const lowSession = makeMemoryStorage();
    stubBrowserEnv({
      storage: lowStorage,
      sessionStorage: lowSession,
      coarsePointer: true,
      deviceMemory: 2,
    });
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    resolveDisplayLagPrompt("auto");
    expect(getDisplayModeSnapshot().preference).toBe("auto");
    expect(getDisplayModeSnapshot().effectiveMode).toBe("lite");
  });

  it("suppresses repeat lag prompts in the same session after choosing full or dismissing, even across reload", () => {
    const storage = makeMemoryStorage();
    const sessionStorage = makeMemoryStorage();
    stubBrowserEnv({ storage, sessionStorage, coarsePointer: false, deviceMemory: 8 });

    for (let b = 0; b < 2; b++) {
      for (const ms of [250, 260, 270, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);

    // Dismiss ("ไว้ก่อน")
    dismissDisplayLagPrompt();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(getDisplayModeSnapshot().preference).toBe("full");
    expect(sessionStorage.getItem(DISPLAY_MODE_LAG_DISMISSED_KEY)).toBe("1");

    // Further lag samples in same session do not reopen popup
    for (let b = 0; b < 2; b++) {
      for (const ms of [350, 360, 370, 50, 60]) {
        recordMeasuredInteraction(ms);
      }
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // Simulated reload in same browser tab (same sessionStorage) still suppresses prompt
    resetDisplayModeStoreForTests();
    stubBrowserEnv({ storage, sessionStorage, coarsePointer: false, deviceMemory: 8 });
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // Test choosing "full" from popup also suppresses repeat prompts
    resetDisplayModeStoreForTests();
    const fullSession = makeMemoryStorage();
    stubBrowserEnv({ sessionStorage: fullSession });
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    resolveDisplayLagPrompt("full");
    expect(getDisplayModeSnapshot().preference).toBe("full");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(fullSession.getItem(DISPLAY_MODE_LAG_DISMISSED_KEY)).toBe("1");
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
  });

  it("reportDisplayLagSignal only triggers in visible full mode when not dismissed", () => {
    const env = stubBrowserEnv({ coarsePointer: false, deviceMemory: 8 });

    // Hidden document -> ignored
    env.documentStub.visibilityState = "hidden";
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // Lite or Auto mode -> ignored
    env.documentStub.visibilityState = "visible";
    setDisplayPreference("lite");
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    setDisplayPreference("auto");
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // Full mode & visible -> opens
    setDisplayPreference("full");
    reportDisplayLagSignal("webgl-low-fps");
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptReason).toBe("runtime-lag");
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("lite");
  });

  it("Stage 1 hardware assessment classifies low-spec (lite), mid-spec OPPO A6 Pro 5G (auto), and high-spec/iPhone (null)", () => {
    // Low-spec devices -> recommend "lite" (เรียบง่าย)
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: 2, hardwareConcurrency: 8, coarsePointer: true })).toBe("lite");
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: undefined, hardwareConcurrency: 4, coarsePointer: true })).toBe("lite");
    expect(assessInitialHardwareRecommendation({ hardwareConcurrency: 2, coarsePointer: false })).toBe("lite");
    expect(assessInitialHardwareRecommendation({ saveData: true, deviceMemoryGb: 8, hardwareConcurrency: 8 })).toBe("lite");
    expect(assessInitialHardwareRecommendation({ reducedMotion: true, deviceMemoryGb: 8, hardwareConcurrency: 8 })).toBe("lite");

    // Mid-spec devices (OPPO A6 Pro 5G: Dimensity 6300 8-core, 6GB RAM reported as Chrome 4GB bucket) -> recommend "auto"
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: 4, hardwareConcurrency: 8, coarsePointer: true })).toBe("auto");
    // 4-core non-touch with <=4GB RAM -> recommend "auto"
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: 4, hardwareConcurrency: 4, coarsePointer: false })).toBe("auto");

    // Modern iPhone (Safari: deviceMemory undefined, 6 cores) -> stay silently on "full" (null)
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: undefined, hardwareConcurrency: 6, coarsePointer: true })).toBeNull();
    // High-spec Android & Desktop -> stay silently on "full" (null)
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: 8, hardwareConcurrency: 8, coarsePointer: true })).toBeNull();
    expect(assessInitialHardwareRecommendation({ deviceMemoryGb: 8, hardwareConcurrency: 4, coarsePointer: false })).toBeNull();
  });

  it("Stage 1 evaluateInitialHardwarePrompt opens only on first visit without stored preference, respects blocks, and never repeats once saved", () => {
    // First visit on low-spec phone -> opens with hardware-spec + lite recommendation
    const lowStorage = makeMemoryStorage();
    stubBrowserEnv({ storage: lowStorage, coarsePointer: true, deviceMemory: 2, hardwareConcurrency: 4 });
    evaluateInitialHardwarePrompt();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptReason).toBe("hardware-spec");
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("lite");

    // User chooses "full" -> saved in localStorage; reload in new session must NOT trigger Stage 1 again
    resolveDisplayLagPrompt("full");
    expect(lowStorage.getItem(DISPLAY_MODE_STORAGE_KEY)).toBe("full");
    resetDisplayModeStoreForTests();
    stubBrowserEnv({ storage: lowStorage, coarsePointer: true, deviceMemory: 2, hardwareConcurrency: 4 });
    evaluateInitialHardwarePrompt();
    expect(getDisplayModeSnapshot().hasStoredPreference).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);

    // First visit on mid-spec OPPO A6 Pro 5G (coarsePointer, RAM 4GB bucket, 8 cores) while input is focused -> defers then opens with auto recommendation
    resetDisplayModeStoreForTests();
    const midEnv = stubBrowserEnv({
      coarsePointer: true,
      deviceMemory: 4,
      hardwareConcurrency: 8,
      activeInputFocused: true,
    });
    evaluateInitialHardwarePrompt();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptReason).toBe("hardware-spec");
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("auto");

    midEnv.documentStub.activeElement = null;
    notifySafeDisplayTransition();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("auto");
  });

  it("Stage 2 runtime lag detects 1-batch severe (>280ms -> lite), 2-batch moderate (150-200ms -> auto), and upgrades deferred auto to lite", () => {
    // Severe stutter: just 1 batch (5 taps) with >=3 > 280ms triggers immediately with lite
    stubBrowserEnv({ coarsePointer: true, deviceMemory: undefined, hardwareConcurrency: 6 });
    for (const ms of [310, 340, 295, 60, 70]) {
      recordMeasuredInteraction(ms);
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptReason).toBe("runtime-lag");
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("lite");

    // Moderate lag: 2 consecutive batches with >=3 in 150-200ms recommends "auto"
    resetDisplayModeStoreForTests();
    stubBrowserEnv({ coarsePointer: true, deviceMemory: undefined, hardwareConcurrency: 6 });
    for (const ms of [165, 180, 190, 50, 60]) {
      recordMeasuredInteraction(ms);
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(false);
    for (const ms of [170, 185, 195, 55, 65]) {
      recordMeasuredInteraction(ms);
    }
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptReason).toBe("runtime-lag");
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("auto");

    // Pending moderate "auto" signal upgrades to "lite" when severe 3D lag arrives while still blocked
    resetDisplayModeStoreForTests();
    const blockedEnv = stubBrowserEnv({
      coarsePointer: true,
      deviceMemory: 8,
      hardwareConcurrency: 8,
      activeInputFocused: true,
    });
    reportDisplayLagSignal("webgl-medium-to-low", "auto");
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("auto");

    reportDisplayLagSignal("webgl-low-fps", "lite");
    expect(getDisplayModeSnapshot().lagPromptPending).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("lite");

    blockedEnv.documentStub.activeElement = null;
    notifySafeDisplayTransition();
    expect(getDisplayModeSnapshot().lagPromptOpen).toBe(true);
    expect(getDisplayModeSnapshot().lagPromptRecommended).toBe("lite");
  });
});
