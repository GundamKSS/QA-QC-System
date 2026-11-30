"use client";

import type { InspectionQuota, InspectionTemplateData, StoredInspection } from "./store";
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
