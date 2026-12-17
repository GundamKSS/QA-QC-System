"use client";

import type { InspectionVideo } from "@/lib/inspections/types";

import type { InspectionDraft, StoredInspectionDraft } from "./draft";
import type { InspectionQuota, InspectionTemplateData, StoredInspection } from "./store";
import type { InspectionTemplateStatus, TemplateUpdateDiffSummary } from "./template-sync";
import type {
  EntryMode,
  InspectionRole,
  ItemAnswer,
  RequiredUnitPhotoSlot,
  SerialEntryMode,
  UnitAction,
  UnitEvaluation,
  UnitWalkaroundPhoto,
} from "./types";

export type ClaimResponse =
  | {
      status: "claimed";
      inspection: StoredInspection;
      quota: InspectionQuota;
      resumed?: boolean;
    }
  | { status: "error"; message: string; httpStatus?: number; inspectorName?: string; quota?: InspectionQuota };

export type SubmitResponse =
  | {
      status: "done";
      inspection: StoredInspection;
      evaluation: UnitEvaluation;
      qtyDone: number;
      qtyNeed: number;
    }
  | {
      status: "error";
      message: string;
      missingItemIds?: number[];
      missingSlots?: RequiredUnitPhotoSlot[];
    };

/**
 * Fetch checklist template, items, and defect catalogs for an inspection.
 */
export async function fetchInspectionTemplate(
  planId: number,
  role: InspectionRole = "QC",
  inspectionId?: string,
): Promise<InspectionTemplateData> {
  const query = new URLSearchParams({ planId: String(planId), role });
  if (inspectionId) query.set("inspectionId", inspectionId);
  const res = await fetch(`/api/inspections/template?${query}`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || "ไม่สามารถโหลดแบบตรวจได้");
  }
  return res.json();
}

/**
 * Fetch live work-order quota and active inspector claims.
 */
export async function fetchWorkOrderQuota(workOrderId: string): Promise<InspectionQuota> {
  const res = await fetch(`/api/inspections/quota?workOrderId=${encodeURIComponent(workOrderId)}`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || "ไม่สามารถโหลดข้อมูลโควตาได้");
  }
  return res.json();
}

/**
 * Claim and lock a unit for inspection (Pool-based claiming).
 */
export async function claimUnitApi(input: {
  planId: number;
  workOrderId: string;
  serialPump: string;
  serialMotor?: string | null;
  serialSupplier?: string | null;
  serialEntryMode?: SerialEntryMode;
  entryMode?: EntryMode;
  inspectionId?: string;
  employeeCode?: string;
  offlineSync?: boolean;
  role?: InspectionRole;
}): Promise<ClaimResponse> {
  const res = await fetch("/api/inspections/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.status !== "claimed" || !data.inspection?.id) {
    return { ...data, status: "error", httpStatus: res.status, message: data?.message || "เซิร์ฟเวอร์ยังไม่ยืนยันการจอง" };
  }
  return data;
}

/**
 * Cancel and release an in-progress unit claim, returning the quota to the pool.
 */
export async function cancelClaimApi(
  inspectionId: string,
): Promise<{ status: "cancelled" } | { status: "error"; message: string }> {
  const res = await fetch(`/api/inspections/${encodeURIComponent(inspectionId)}/cancel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => null);
  return res.ok && data?.status === "cancelled"
    ? { status: "cancelled" }
    : { status: "error", message: data?.message || "ยังยืนยันการคืนเครื่องไม่ได้ กรุณาลองอีกครั้ง" };
}

/**
 * Submit completed inspection answers and evaluate machine outcome (BR-04).
 */
export async function submitInspectionApi(
  inspectionId: string,
  payload: {
    planId: number;
    workOrderId: string;
    role?: InspectionRole;
    answers: Record<number, ItemAnswer>;
    decision?: UnitAction | null;
    unitPhotos?: UnitWalkaroundPhoto[];
    overviewVideo?: InspectionVideo | null;
  },
): Promise<SubmitResponse> {
  const res = await fetch(`/api/inspections/${encodeURIComponent(inspectionId)}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  return res.json();
}

/**
 * Load the latest saved server-side draft for an in-progress unit inspection (cross-device resume).
 */
export async function fetchInspectionDraftApi(
  inspectionId: string,
): Promise<StoredInspectionDraft | null> {
  const res = await fetch(`/api/inspections/${encodeURIComponent(inspectionId)}/draft`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) throw new Error("โหลดฉบับร่างจากเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองอีกครั้งก่อนเริ่มตรวจ");
  const data = (await res.json().catch(() => null)) as {
    draft?: InspectionDraft | null;
    unitPhotos?: UnitWalkaroundPhoto[];
    updatedAt?: string | null;
  } | null;
  if (data?.draft === null) return null;
  if (!data?.draft || !data.updatedAt) {
    throw new Error("ข้อมูลฉบับร่างไม่สมบูรณ์ กรุณาลองโหลดอีกครั้ง");
  }
  return {
    draft: data.draft,
    unitPhotos: Array.isArray(data.unitPhotos) ? data.unitPhotos : [],
    updatedAt: data.updatedAt,
  };
}

/**
 * Persist an in-progress checklist draft to the server so it can be resumed from another device.
 */
type DraftSaveResult = { status: "saved"; updatedAt: string } | { status: "error"; message: string; httpStatus?: number };
const pendingDraftSaves = new Map<string, Promise<DraftSaveResult>>();

export function saveInspectionDraftApi(
  inspectionId: string,
  payload: {
    draft: InspectionDraft;
    unitPhotos?: UnitWalkaroundPhoto[];
    updatedAt?: string;
  },
  options?: { keepalive?: boolean },
): Promise<DraftSaveResult> {
  // A slow autosave must finish before a later confirmation or explicit pause save.
  const body = JSON.stringify(payload);
  const previous = pendingDraftSaves.get(inspectionId) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(async (): Promise<DraftSaveResult> => {
    const res = await fetch(`/api/inspections/${encodeURIComponent(inspectionId)}/draft`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      keepalive: options?.keepalive,
      body,
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.status === "saved") {
      return { status: "saved", updatedAt: data.updatedAt ?? payload.updatedAt ?? new Date().toISOString() };
    }
    return {
      status: "error",
      httpStatus: res.status,
      message: data?.message || "ยังบันทึกร่างขึ้นเซิร์ฟเวอร์ไม่ได้",
    };
  });
  pendingDraftSaves.set(inspectionId, pending);
  const clear = () => {
    if (pendingDraftSaves.get(inspectionId) === pending) pendingDraftSaves.delete(inspectionId);
  };
  void pending.then(clear, clear);
  return pending;
}

export type SyncTemplateResponse =
  | {
      status: "synced";
      mode: "merge";
      template: InspectionTemplateData;
      draft: InspectionDraft;
      unitPhotos: UnitWalkaroundPhoto[];
      diff: TemplateUpdateDiffSummary;
      preservedItemCount: number;
      reopenedStepSeqs: number[];
      nextCurrentIndex: number;
    }
  | {
      status: "synced";
      mode: "reset";
      template: InspectionTemplateData;
      draft: InspectionDraft;
      unitPhotos: UnitWalkaroundPhoto[];
    }
  | { status: "error"; message: string; httpStatus?: number };

/**
 * Poll whether Head QC / Admin updated the template version (same template)
 * or switched the model to a different template while this inspection is in progress.
 */
export async function fetchInspectionTemplateStatusApi(
  inspectionId: string,
  currentVersionId?: number,
): Promise<InspectionTemplateStatus | null> {
  const query = new URLSearchParams();
  if (currentVersionId && Number.isFinite(currentVersionId)) {
    query.set("currentVersionId", String(currentVersionId));
  }
  const qs = query.toString();
  const res = await fetch(
    `/api/inspections/${encodeURIComponent(inspectionId)}/template-status${qs ? `?${qs}` : ""}`,
    {
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as InspectionTemplateStatus | null;
}

/**
 * Apply a template update to an in-progress inspection:
 * - mode = "merge": keep checked items/defects/photos and pull in newly added defects/steps
 * - mode = "reset": confirm switching to a brand-new template and start fresh with the same serial claim
 */
export async function syncInspectionTemplateApi(
  inspectionId: string,
  payload: {
    mode: "merge" | "reset";
    currentVersionId?: number;
    draft?: InspectionDraft;
    unitPhotos?: UnitWalkaroundPhoto[];
  },
): Promise<SyncTemplateResponse> {
  const res = await fetch(`/api/inspections/${encodeURIComponent(inspectionId)}/sync-template`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.status === "synced" && data.template) {
    return data as SyncTemplateResponse;
  }
  return {
    status: "error",
    httpStatus: res.status,
    message: data?.message || "อัปเดตแบบตรวจไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
  };
}
