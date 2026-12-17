"use client";

import { useEffect, useSyncExternalStore } from "react";
import { invalidateApiReads } from "@/lib/api/invalidate";
import { claimUnitApi } from "./client";
import type { ActiveClaim, StoredInspection } from "./store";
import type { EntryMode, InspectionRole, SerialEntryMode } from "./types";

/**
 * Ping threshold in milliseconds.
 * If ping RTT exceeds this value (or request fails / browser is offline),
 * the system automatically switches to Offline recording mode (PAPER_BACKFILL).
 */
export const HIGH_PING_THRESHOLD_MS = 1000;

/** Ping timeout in milliseconds. */
const PING_TIMEOUT_MS = 2500;

/** Poll interval when offline or when outbox has pending items (ms). */
const OFFLINE_CHECK_INTERVAL_MS = 5000;

/** Poll interval when online and idle (ms). */
const ONLINE_CHECK_INTERVAL_MS = 12000;

/** Small step delay between background uploads so items upload gradually without spiking the connection. */
const GRADUAL_UPLOAD_STEP_MS = 650;

const OUTBOX_STORAGE_KEY = "qcheck.offlineOutbox.v1";
const CLAIM_PREFIX = "qcheck.offlineClaim.v2.";
const INSPECTIONS_STORAGE_KEY = "qcheck.offlineInspections.v1";

export type OfflineClaimQueueItem = {
  id: string;
  planId: number;
  workOrderId: string;
  woNo?: string;
  modelCode?: string;
  role: InspectionRole;
  serialPump: string;
  serialMotor: string | null;
  serialEntryMode: SerialEntryMode;
  createdAt: string;
  employeeCode?: string;
};

export type NetworkSyncStatus = "online" | "offline" | "syncing" | "synced";

export type NetworkSyncSnapshot = {
  status: NetworkSyncStatus;
  isOnline: boolean;
  pingMs: number | null;
  entryMode: EntryMode;
  pendingCount: number;
  syncingProgress: { done: number; total: number } | null;
  lastSyncedAt: number | null;
  syncError: string | null;
};

type Listener = (snapshot: NetworkSyncSnapshot) => void;

const listeners = new Set<Listener>();

let currentSnapshot: NetworkSyncSnapshot = {
  status: "online",
  isOnline: true,
  pingMs: null,
  entryMode: "LIVE",
  pendingCount: 0,
  syncingProgress: null,
  lastSyncedAt: null,
  syncError: null,
};

let isSyncing = false;
const needsReview = new Map<string, string>();
let monitorStarted = false;
let checkTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) {
    listener(currentSnapshot);
  }
}

function updateSnapshot(patch: Partial<NetworkSyncSnapshot>) {
  currentSnapshot = { ...currentSnapshot, ...patch };
  notify();
}

type LocalClaim = { inspection: StoredInspection; pending: OfflineClaimQueueItem | null; employeeCode?: string };

function employeeCode() {
  return typeof document === "undefined" ? undefined :
    document.querySelector<HTMLElement>("[data-qcheck-employee]")?.dataset.qcheckEmployee;
}

function localClaims(): LocalClaim[] {
  const storage = window.localStorage;
  const result: LocalClaim[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(CLAIM_PREFIX)) {
      const value = storage.getItem(key);
      if (value) result.push(JSON.parse(value) as LocalClaim);
    }
  }
  return result;
}

// A single setItem commits the claim and its queue state together. Separate keys
// keep concurrent tabs writing different inspections from replacing one another.
function persistClaim(record: LocalClaim) {
  window.localStorage.setItem(CLAIM_PREFIX + record.inspection.id.toLowerCase(), JSON.stringify(record));
}

export function readOfflineOutbox(): OfflineClaimQueueItem[] {
  if (typeof window === "undefined") return [];
  const records = localClaims();
  const ids = new Set(records.map((record) => record.inspection.id.toLowerCase()));
  const legacy: OfflineClaimQueueItem[] = JSON.parse(window.localStorage.getItem(OUTBOX_STORAGE_KEY) || "[]");
  return [...legacy.filter((item) => !ids.has(item.id.toLowerCase())),
    ...records.flatMap((record) => record.pending ? [record.pending] : [])];
}

export function readOfflineInspections(): Record<string, StoredInspection> {
  if (typeof window === "undefined") return {};
  const all: Record<string, StoredInspection> = JSON.parse(window.localStorage.getItem(INSPECTIONS_STORAGE_KEY) || "{}");
  for (const record of localClaims()) {
    const id = record.inspection.id.toLowerCase();
    if (record.employeeCode && record.employeeCode !== employeeCode()) delete all[id];
    else all[id] = record.inspection;
  }
  return all;
}

export function finishOfflineInspection(id: string, status: "CANCELLED" | "COMPLETED") {
  const inspection = getOfflineInspection(id);
  if (!inspection) return;
  const existing = localClaims().find((record) => record.inspection.id.toLowerCase() === id.toLowerCase());
  persistClaim({
    inspection: { ...inspection, status },
    pending: null,
    employeeCode: existing?.employeeCode ?? employeeCode(),
  });
}

export function getOfflineInspection(id: string): StoredInspection | null {
  let all: Record<string, StoredInspection>;
  try { all = readOfflineInspections(); } catch { return null; }
  const found = all[id.toLowerCase()] ?? all[id];
  if (!found) return null;
  return {
    ...found,
    startedAt: new Date(found.startedAt),
    submittedAt: found.submittedAt ? new Date(found.submittedAt) : null,
  };
}

export function getOfflineActiveClaims(workOrderId: string): ActiveClaim[] {
  let outbox: OfflineClaimQueueItem[];
  try { outbox = readOfflineOutbox(); } catch { return []; }
  return outbox
    .filter((item) => item.workOrderId === workOrderId)
    .map((item) => ({
      inspectionId: item.id,
      serialPump: item.serialPump,
      inspectorId: "offline",
      inspectorName: "รออัปโหลด",
      startedAt: new Date(item.createdAt),
    }));
}

export function newInspectionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Enqueue a unit claim when offline (or when server is unreachable) so the inspector
 * can continue inspecting immediately and upload in the background once online.
 */
export function enqueueOfflineClaim(input: {
  planId: number;
  workOrderId: string;
  woNo?: string;
  modelCode?: string;
  role: InspectionRole;
  inspectionId?: string;
  serialPump: string;
  serialMotor?: string | null;
  serialEntryMode: SerialEntryMode;
  inspectionNo?: number;
  employeeCode?: string;
}): StoredInspection {
  const owner = (input.employeeCode ?? employeeCode())?.trim();
  if (!owner) {
    throw new Error("ไม่พบรหัสผู้ตรวจสำหรับบันทึกคิวออฟไลน์");
  }
  const id = input.inspectionId ?? newInspectionId();
  const nowIso = new Date().toISOString();
  const role = input.role;

  const queueItem: OfflineClaimQueueItem = {
    id,
    planId: input.planId,
    workOrderId: input.workOrderId,
    woNo: input.woNo,
    modelCode: input.modelCode,
    role,
    serialPump: input.serialPump,
    serialMotor: input.serialMotor ?? null,
    serialEntryMode: input.serialEntryMode,
    createdAt: nowIso,
    employeeCode: owner,
  };

  const outbox = readOfflineOutbox();
  const previous = outbox.find((item) => item.planId === input.planId && item.role === role &&
    item.workOrderId === input.workOrderId && item.serialPump === input.serialPump &&
    item.employeeCode === queueItem.employeeCode);
  if (previous) {
    const existing = getOfflineInspection(previous.id);
    if (existing) return existing;
  }

  const inspection: StoredInspection = {
    id,
    planId: input.planId,
    workOrderId: input.workOrderId,
    role,
    cycleNo: 1,
    roundNo: 1,
    inspectionNo: input.inspectionNo ?? outbox.length + 1,
    serialPump: input.serialPump,
    serialMotor: input.serialMotor ?? null,
    serialSupplier: null,
    serialEntryMode: input.serialEntryMode,
    entryMode: "PAPER_BACKFILL",
    inspectorId: "local",
    startedAt: new Date(nowIso),
    submittedAt: null,
    result: null,
    action: null,
    suggestedAction: null,
    status: "IN_PROGRESS",
    answers: {},
  };

  persistClaim({ inspection, pending: queueItem, employeeCode: queueItem.employeeCode });

  updateSnapshot({
    pendingCount: outbox.length + 1,
    status: currentSnapshot.isOnline ? "syncing" : "offline",
  });

  if (currentSnapshot.isOnline) {
    void processOutboxGradually();
  }

  return inspection;
}

/**
 * Measure actual network RTT ping to the QCheck server.
 * Returns `{ online: boolean; pingMs: number | null }`.
 */
export async function measureNetworkPing(): Promise<{ online: boolean; pingMs: number | null }> {
  if (typeof window !== "undefined" && navigator.onLine === false) {
    return { online: false, pingMs: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();

  try {
    const res = await fetch(`/api/inspections/quota?ping=1&_t=${Date.now()}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok && res.status >= 500) {
      return { online: false, pingMs: null };
    }

    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    const pingMs = Math.max(1, Math.round(end - start));
    const online = pingMs <= HIGH_PING_THRESHOLD_MS;
    return { online, pingMs };
  } catch {
    clearTimeout(timer);
    return { online: false, pingMs: null };
  }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gradually upload queued offline claims one by one in the background
 * when connection returns to Online.
 */
export async function processOutboxGradually(): Promise<void> {
  if (isSyncing) return;
  const initialOutbox = readOfflineOutbox();
  if (initialOutbox.length === 0) return;

  isSyncing = true;
  const total = initialOutbox.length;
  let done = 0;

  updateSnapshot({
    status: "syncing",
    pendingCount: total,
    syncingProgress: { done: 0, total },
  });

  try {
    let failure: string | null = null;
    for (const item of initialOutbox) {
      const owner = item.employeeCode?.trim();
      if (!owner) {
        failure = `${item.serialPump} · ไม่พบรหัสเจ้าของรายการออฟไลน์รุ่นเก่า เก็บไว้เพื่อตรวจสอบก่อนส่ง`;
        needsReview.set(item.id, failure);
        continue;
      }
      const currentOwner = employeeCode()?.trim();
      if (!currentOwner || owner !== currentOwner) {
        failure = "มีรายการรอส่งของผู้ตรวจอีกบัญชี กรุณาเข้าสู่ระบบด้วยบัญชีเดิม";
        continue;
      }
      const blocked = needsReview.get(item.id);
      if (blocked) {
        failure = blocked;
        continue;
      }
      // Small delay so the user sees the gradual background progress and connection isn't spiked
      await delay(GRADUAL_UPLOAD_STEP_MS);

      try {
        const res = await claimUnitApi({
          inspectionId: item.id,
          employeeCode: owner,
          offlineSync: true,
          planId: item.planId,
          workOrderId: item.workOrderId,
          role: item.role,
          serialPump: item.serialPump,
          serialMotor: item.serialMotor,
          serialEntryMode: item.serialEntryMode,
          entryMode: "PAPER_BACKFILL",
        });

        if (res.status === "error") {
          failure = item.serialPump + " · " + res.message;
          if (res.httpStatus && res.httpStatus >= 400 && res.httpStatus < 500 && res.httpStatus !== 429) {
            needsReview.set(item.id, failure);
          }
          if (res.httpStatus === 401) break;
          continue;
        }
        const claimed = res.inspection;
        if (claimed.id.toLowerCase() !== item.id.toLowerCase() || claimed.planId !== item.planId ||
            claimed.workOrderId?.toLowerCase() !== item.workOrderId.toLowerCase() ||
            claimed.role !== item.role || claimed.serialPump !== item.serialPump || claimed.status !== "IN_PROGRESS") {
          failure = item.serialPump + " · รายการที่ยืนยันไม่ตรงกับร่าง กรุณาตรวจสอบใบงาน";
          needsReview.set(item.id, failure);
          continue;
        }
        // Another tab may have finished this inspection while the request was in flight.
        if (readOfflineOutbox().some((pending) => pending.id === item.id)) {
          persistClaim({ inspection: { ...res.inspection, id: item.id }, pending: null, employeeCode: item.employeeCode });
        }
        done += 1;
        updateSnapshot({ pendingCount: readOfflineOutbox().length, syncingProgress: { done, total } });
      } catch {
        // Network dropped during upload; switch back to offline and retry on next cycle
        updateSnapshot({
          status: "offline",
          isOnline: false,
          entryMode: "PAPER_BACKFILL",
          syncingProgress: null,
        });
        return;
      }
    }

    const left = readOfflineOutbox().length;
    if (done > 0) invalidateApiReads();
    if (left > 0) {
      updateSnapshot({ status: "online", pendingCount: left, syncingProgress: null, syncError: failure });
    }
    if (left === 0 && done > 0) {
      updateSnapshot({
        status: "synced",
        isOnline: true,
        entryMode: "LIVE",
        pendingCount: 0,
        syncingProgress: null,
        lastSyncedAt: Date.now(),
        syncError: null,
      });
    }
  } finally {
    isSyncing = false;
  }
}

/**
 * Run a single connection & ping check cycle, updating status and triggering
 * background upload if connection returned to online.
 */
export async function checkNetworkAndSync(): Promise<NetworkSyncSnapshot> {
  const { online, pingMs } = await measureNetworkPing();
  let outbox: OfflineClaimQueueItem[];
  try {
    outbox = readOfflineOutbox();
  } catch {
    updateSnapshot({ status: "offline", isOnline: false, syncingProgress: null, syncError: "อ่านคิวในเครื่องไม่ได้ กรุณาตรวจสอบพื้นที่จัดเก็บ" });
    return currentSnapshot;
  }

  if (!online) {
    updateSnapshot({
      status: "offline",
      isOnline: false,
      pingMs,
      entryMode: "PAPER_BACKFILL",
      pendingCount: outbox.length,
      syncingProgress: null,
    });
    return currentSnapshot;
  }

  // Connection is online with low ping
  if (outbox.length > 0) {
    updateSnapshot({
      isOnline: true,
      pingMs,
      entryMode: "LIVE",
      pendingCount: outbox.length,
    });
    await processOutboxGradually();
    return currentSnapshot;
  }

  // Keep "synced" cloud-check icon visible if a background sync completed recently
  const keepSyncedBadge =
    currentSnapshot.status === "synced" &&
    currentSnapshot.lastSyncedAt !== null &&
    Date.now() - currentSnapshot.lastSyncedAt < 60_000;

  updateSnapshot({
    syncError: null,
    status: keepSyncedBadge ? "synced" : "online",
    isOnline: true,
    pingMs,
    entryMode: "LIVE",
    pendingCount: 0,
    syncingProgress: null,
  });

  return currentSnapshot;
}

function scheduleNextCheck() {
  if (typeof window === "undefined") return;
  if (checkTimer) clearTimeout(checkTimer);

  const interval =
    !currentSnapshot.isOnline || currentSnapshot.pendingCount > 0
      ? OFFLINE_CHECK_INTERVAL_MS
      : ONLINE_CHECK_INTERVAL_MS;

  checkTimer = setTimeout(async () => {
    await checkNetworkAndSync();
    scheduleNextCheck();
  }, interval);
}

function startMonitorIfNeeded() {
  if (monitorStarted || typeof window === "undefined") return;
  monitorStarted = true;

  const handleOnline = () => {
    void checkNetworkAndSync().then(scheduleNextCheck);
  };
  const handleOffline = () => {
    updateSnapshot({
      status: "offline",
      isOnline: false,
      pingMs: null,
      entryMode: "PAPER_BACKFILL",
      syncingProgress: null,
    });
    scheduleNextCheck();
  };

  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);

  void checkNetworkAndSync().then(scheduleNextCheck);
}

function subscribe(callback: () => void) {
  const listener: Listener = () => callback();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): NetworkSyncSnapshot {
  return currentSnapshot;
}

const serverSnapshot: NetworkSyncSnapshot = {
  status: "online",
  isOnline: true,
  pingMs: null,
  entryMode: "LIVE",
  pendingCount: 0,
  syncingProgress: null,
  lastSyncedAt: null,
  syncError: null,
};

function getServerSnapshot(): NetworkSyncSnapshot {
  return serverSnapshot;
}

/**
 * React hook for subscribing to automatic Online/Offline ping detection
 * and background upload status.
 */
export function useNetworkSync(): NetworkSyncSnapshot & { recheck: () => Promise<void> } {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    startMonitorIfNeeded();
  }, []);

  return {
    ...snapshot,
    recheck: async () => {
      needsReview.clear();
      await checkNetworkAndSync();
    },
  };
}
