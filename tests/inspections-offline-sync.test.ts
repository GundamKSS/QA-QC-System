import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkNetworkAndSync,
  enqueueOfflineClaim,
  getOfflineActiveClaims,
  getOfflineInspection,
  HIGH_PING_THRESHOLD_MS,
  measureNetworkPing,
  processOutboxGradually,
  readOfflineOutbox,
} from "@/lib/inspections/offline-sync";

describe("offline-sync — automatic ping detection and background upload", () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;
  const storage = new Map<string, string>();
  let activeEmployeeCode: string | undefined = "QC001";

  beforeEach(() => {
    storage.clear();
    activeEmployeeCode = "QC001";
    globalThis.fetch = vi.fn();

    const mockLocalStorage = {
      get length() { return storage.size; },
      key: (index: number) => Array.from(storage.keys())[index] ?? null,
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storage.set(key, val);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => storage.clear(),
    };

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {
        localStorage: mockLocalStorage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: {
        querySelector: () =>
          activeEmployeeCode ? { dataset: { qcheckEmployee: activeEmployeeCode } } : null,
      },
    });

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: { onLine: true },
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: originalDocument,
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  });

  it("reports online when ping is low and response is ok", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "ok", ts: Date.now() }), { status: 200 }),
    );

    const res = await measureNetworkPing();
    expect(res.online).toBe(true);
    expect(res.pingMs).not.toBeNull();
    expect(res.pingMs!).toBeLessThanOrEqual(HIGH_PING_THRESHOLD_MS);
  });

  it("switches to offline when navigator.onLine is false or fetch fails", async () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: { onLine: false },
    });

    const resOffline = await measureNetworkPing();
    expect(resOffline.online).toBe(false);

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: { onLine: true },
    });
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error("Network error"));

    const snap = await checkNetworkAndSync();
    expect(snap.isOnline).toBe(false);
    expect(snap.status).toBe("offline");
    expect(snap.entryMode).toBe("PAPER_BACKFILL");
  });

  it("enqueues offline claims and gradually uploads them when back online", async () => {
    // Force offline state first
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new Error("Offline"));
    await checkNetworkAndSync();

    const insp = enqueueOfflineClaim({
      planId: 5,
      role: "QC",
      workOrderId: "11111111-2222-4333-8444-555555555555",
      woNo: "QP-2610-0005-1",
      modelCode: "FALCON-22150M",
      serialPump: "SN-OFFLINE-001",
      serialMotor: "MTR-01",
      serialEntryMode: "SCAN_CAMERA",
      inspectionNo: 1,
    });

    expect(insp.entryMode).toBe("PAPER_BACKFILL");
    expect(readOfflineOutbox()).toHaveLength(1);
    expect(getOfflineInspection(insp.id)?.serialPump).toBe("SN-OFFLINE-001");
    expect(getOfflineActiveClaims("11111111-2222-4333-8444-555555555555")).toHaveLength(1);

    // Mock claimUnitApi response when connection returns
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "claimed",
          inspection: { ...insp, entryMode: "PAPER_BACKFILL" },
          quota: { qtyNeed: 10, qtyDone: 0, inProgress: 1, remaining: 9, activeClaims: [] },
        }),
        { status: 200 },
      ),
    );

    await processOutboxGradually();

    expect(readOfflineOutbox()).toHaveLength(0);
    // Ping check after upload keeps "synced" status (cloud with green check)
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "ok", ts: Date.now() }), { status: 200 }),
    );
    const syncedSnap = await checkNetworkAndSync();
    expect(syncedSnap.status).toBe("synced");
    expect(syncedSnap.pendingCount).toBe(0);
  });

  async function startQueued(serialPump = "SN-QA-DRAFT") {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    await checkNetworkAndSync();
    return enqueueOfflineClaim({ role: "QA", workOrderId: "qa-wo", planId: 12, serialPump, serialEntryMode: "MANUAL" });
  }

  it.each([401, 409, 503])("keeps the original QA draft and never reports synced on HTTP %i", async (status) => {
    const inspection = await startQueued();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockResolvedValueOnce(Response.json({ status: "error", message: "รอส่ง" }, { status }));
    const snapshot = await checkNetworkAndSync();
    expect(snapshot).toMatchObject({ status: "online", pendingCount: 1 });
    expect(snapshot.syncError).toContain(inspection.serialPump);
    expect(getOfflineInspection(inspection.id)?.role).toBe("QA");
    expect(readOfflineOutbox()[0]).toMatchObject({ id: inspection.id, role: "QA" });
    if (status === 503) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "claimed", inspection }));
      await processOutboxGradually();
      expect(JSON.parse(String(vi.mocked(fetch).mock.lastCall?.[1]?.body))).toMatchObject({ inspectionId: inspection.id, role: "QA" });
      expect(readOfflineOutbox()).toHaveLength(0);
    }
  });

  it("keeps a draft if the server resumes a different claim id", async () => {
    const inspection = await startQueued();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "claimed", inspection: { ...inspection, id: "other" } }));
    await processOutboxGradually();
    expect(readOfflineOutbox().map((item) => item.id)).toEqual([inspection.id]);
  });

  it("fails atomically when storage is full and preserves prior claims", async () => {
    const first = await startQueued("FIRST-SERIAL");
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(() => enqueueOfflineClaim({ role: "QA", workOrderId: "qa-wo", planId: 12, serialPump: "SECOND", serialEntryMode: "MANUAL" })).toThrow();
    expect(readOfflineOutbox().map((item) => item.id)).toEqual([first.id]);
    expect(getOfflineInspection(first.id)?.serialPump).toBe("FIRST-SERIAL");
  });

  it("acknowledges legacy entries with owner once and retains their original draft", async () => {
    const inspection = await startQueued();
    const pending = readOfflineOutbox();
    storage.clear();
    storage.set("qcheck.offlineOutbox.v1", JSON.stringify(pending));
    storage.set("qcheck.offlineInspections.v1", JSON.stringify({ [inspection.id]: inspection }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "claimed", inspection }));
    await processOutboxGradually();
    expect(readOfflineOutbox()).toEqual([]);
    expect(getOfflineInspection(inspection.id)?.serialPump).toBe(inspection.serialPump);
  });

  it("refuses to enqueue a new offline claim when inspector employeeCode is missing", () => {
    activeEmployeeCode = undefined;
    expect(() =>
      enqueueOfflineClaim({
        role: "QC",
        workOrderId: "wo-1",
        planId: 5,
        serialPump: "SN-NO-OWNER",
        serialEntryMode: "MANUAL",
      }),
    ).toThrow("ไม่พบรหัสผู้ตรวจ");
    expect(readOfflineOutbox()).toHaveLength(0);
  });

  it("holds ownerless legacy offline entries for review without uploading under another user", async () => {
    const inspection = await startQueued("SN-LEGACY-001");
    const legacyWithoutOwner = readOfflineOutbox().map((item) => {
      const { employeeCode: _dropped, ...rest } = item;
      void _dropped;
      return rest;
    });
    storage.clear();
    storage.set("qcheck.offlineOutbox.v1", JSON.stringify(legacyWithoutOwner));
    storage.set("qcheck.offlineInspections.v1", JSON.stringify({ [inspection.id]: inspection }));

    // Next user signs in on the shared device
    activeEmployeeCode = "QC002";
    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "ok" }));

    const snapshot = await checkNetworkAndSync();

    // Only the ping request was made; claim API was NEVER called for the ownerless legacy item
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(snapshot.status).toBe("online");
    expect(snapshot.pendingCount).toBe(1);
    expect(snapshot.syncError).toContain("SN-LEGACY-001");
    expect(snapshot.syncError).toContain("ตรวจสอบก่อนส่ง");
    // Data is preserved locally for review
    expect(readOfflineOutbox().map((item) => item.id)).toEqual([inspection.id]);
    expect(getOfflineInspection(inspection.id)?.serialPump).toBe("SN-LEGACY-001");
  });
});
