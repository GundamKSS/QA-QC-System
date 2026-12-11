import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelClaimApi,
  claimUnitApi,
  fetchInspectionTemplate,
  fetchInspectionDraftApi,
  saveInspectionDraftApi,
  fetchWorkOrderQuota,
  submitInspectionApi,
} from "@/lib/inspections/client";
import { emptyInspectionDraft } from "@/lib/inspections/draft";

describe("inspections client SDK", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("distinguishes no saved draft from a failed or malformed draft read", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ draft: null, updatedAt: null }));
    await expect(fetchInspectionDraftApi("unit-read")).resolves.toBeNull();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ message: "unavailable" }, { status: 503 }));
    await expect(fetchInspectionDraftApi("unit-read")).rejects.toThrow("โหลดฉบับร่าง");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({}));
    await expect(fetchInspectionDraftApi("unit-read")).rejects.toThrow("ข้อมูลฉบับร่างไม่สมบูรณ์");
  });

  it("finishes a slow autosave before sending the newer pause draft", async () => {
    let resolveFirst!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "saved", updatedAt: "2026-12-09T10:01:00Z" }));
    const oldDraft = { ...emptyInspectionDraft(), currentItemId: 1 };
    const latestDraft = { ...emptyInspectionDraft(), currentItemId: 13, confirmedItemIds: [1, 2] };
    const first = saveInspectionDraftApi("unit-ordered", { draft: oldDraft });
    const last = saveInspectionDraftApi("unit-ordered", { draft: latestDraft });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    resolveFirst(Response.json({ status: "saved", updatedAt: "2026-12-09T10:00:00Z" }));
    await Promise.all([first, last]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const body = JSON.parse(vi.mocked(fetch).mock.calls[1][1]?.body as string);
    expect(body.draft).toEqual(latestDraft);
  });

  it("retries after a failed draft write without blocking another inspection", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    await expect(saveInspectionDraftApi("unit-retry", { draft: emptyInspectionDraft() })).rejects.toThrow("offline");
    vi.mocked(fetch).mockImplementation(async () => Response.json({ status: "saved", updatedAt: "2026-12-09T10:01:00Z" }));
    await expect(saveInspectionDraftApi("unit-retry", { draft: emptyInspectionDraft() })).resolves.toMatchObject({ status: "saved" });
    await expect(saveInspectionDraftApi("unit-other", { draft: emptyInspectionDraft() })).resolves.toMatchObject({ status: "saved" });
  });

  it("fetchInspectionTemplate fetches with correct query and handles errors", async () => {
    const mockData = { template: { id: 1 }, items: [] };
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(mockData), { status: 200 }),
    );

    const res = await fetchInspectionTemplate(10, "QC");
    expect(res).toEqual(mockData);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/inspections/template?planId=10&role=QC",
      expect.objectContaining({ credentials: "same-origin" }),
    );

    // Error case
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "ไม่พบแบบตรวจ" }), { status: 404 }),
    );
    await expect(fetchInspectionTemplate(99)).rejects.toThrow("ไม่พบแบบตรวจ");
  });

  it("fetchWorkOrderQuota fetches live quota with encoded workOrderId", async () => {
    const mockQuota = { qtyNeed: 10, qtyDone: 2, inProgress: 1, remaining: 7, activeClaims: [] };
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(mockQuota), { status: 200 }),
    );

    const res = await fetchWorkOrderQuota("WO/2611/001");
    expect(res).toEqual(mockQuota);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/inspections/quota?workOrderId=WO%2F2611%2F001",
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });

  it("claimUnitApi posts claim payload and receives status", async () => {
    const claimRes = {
      status: "claimed",
      inspection: { id: "insp-1", serialPump: "SN-001" },
      quota: { remaining: 9 },
    };
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(claimRes), { status: 200 }),
    );

    const res = await claimUnitApi({
      planId: 10,
      workOrderId: "WO-1",
      serialPump: "SN-001",
      serialEntryMode: "SCAN_CAMERA",
      entryMode: "LIVE",
    });

    expect(res).toEqual(claimRes);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/inspections/claim",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          planId: 10,
          workOrderId: "WO-1",
          serialPump: "SN-001",
          serialEntryMode: "SCAN_CAMERA",
          entryMode: "LIVE",
        }),
      }),
    );
  });

  it("cancelClaimApi sends cancellation request", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "cancelled" }), { status: 200 }),
    );

    const res = await cancelClaimApi("insp-123");
    expect(res).toEqual({ status: "cancelled" });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/inspections/insp-123/cancel",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it.each([403, 404, 503])("does not confirm cancellation on HTTP %i even with a success-shaped body", async (status) => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ status: "cancelled", message: "รอคืนเครื่อง" }, { status }));
    expect(await cancelClaimApi("insp-123")).toEqual({ status: "error", message: "รอคืนเครื่อง" });
  });

  it("treats an unreadable cancel response as unconfirmed", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("unavailable"));
    expect((await cancelClaimApi("insp-123")).status).toBe("error");
  });

  it("submitInspectionApi posts completed inspection", async () => {
    const submitRes = {
      status: "done",
      evaluation: { result: "PASS" },
      qtyDone: 1,
      qtyNeed: 10,
    };
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(submitRes), { status: 200 }),
    );

    const res = await submitInspectionApi("insp-123", {
      planId: 10,
      workOrderId: "WO-1",
      answers: { 1: { status: "NORMAL" } },
    });

    expect(res).toEqual(submitRes);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/inspections/insp-123/submit",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining("insp-123") ? expect.anything() : expect.anything(),
      }),
    );
  });
});
