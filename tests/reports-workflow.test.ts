import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  resolveActorId: vi.fn(),
  executeReportWorkflow: vi.fn(),
  savePlanDefectSummaries: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/audit", () => ({
  audit: mocks.audit,
  auditContext: () => ({ ip: "10.0.0.9", userAgent: "vitest" }),
}));
vi.mock("@/lib/db/actor", () => ({ resolveActorId: mocks.resolveActorId }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true }));
vi.mock("@/lib/reports/workflow", () => ({
  executeReportWorkflow: mocks.executeReportWorkflow,
}));
vi.mock("@/lib/reports/inspection-report", () => ({
  loadInspectionReport: vi.fn(),
  loadInspectionReportOverview: vi.fn(),
  loadInspectionReportDetails: vi.fn(),
  loadReportsList: vi.fn(),
  savePlanDefectSummaries: mocks.savePlanDefectSummaries,
}));

import { PUT as saveReportSummaries } from "@/app/api/plans/[id]/report/route";
import { POST as postReportWorkflow } from "@/app/api/plans/[id]/report/workflow/route";
import {
  addBusinessDays,
  canPerformReportAction,
  completeCorrectionFlags,
  computeCorrectionOverdue,
  isPlanStatusAllowedForAction,
  isReportLocked,
  parseCorrectionHistory,
  parseReturnedForCorrection,
  validateWorkflowPayload,
} from "@/lib/reports/workflow-rules";

const qcInspector = { id: "10", employeeCode: "QC01", fullName: "QC Inspector", roles: ["QC_INSPECTOR"], mustChangePassword: false };
const qcHead = { id: "11", employeeCode: "QCH01", fullName: "QC Head", roles: ["QC_HEAD"], mustChangePassword: false };
const qaHead = { id: "12", employeeCode: "QAH01", fullName: "QA Head", roles: ["QA_HEAD"], mustChangePassword: false };
const admin = { id: "13", employeeCode: "ADM01", fullName: "Admin", roles: ["ADMIN"], mustChangePassword: false };

const SAMPLE_UNIT_ID = "11111111-2222-3333-4444-555555555555";

function jsonPost(body: unknown) {
  return new Request("http://localhost:3000/api/plans/1/report/workflow", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue(qaHead);
  mocks.resolveActorId.mockResolvedValue("77");
  mocks.executeReportWorkflow.mockResolvedValue({
    kind: "done",
    action: "approve",
    planId: 1,
    planNo: "QP-2612-0001",
    fromStatus: "REPORT_REVIEW",
    toStatus: "COMPLETED",
  });
});

describe("Report workflow pure rules — RBAC, SLA business days, lock & flags", () => {
  it("enforces strict role separation between QC Head, QA Head, Inspectors, and Admin/Dev", () => {
    // Inspectors cannot perform any review/approval/return action
    expect(canPerformReportAction(["QC_INSPECTOR"], "qc_review")).toBe(false);
    expect(canPerformReportAction(["QC_INSPECTOR"], "return_unit")).toBe(false);
    expect(canPerformReportAction(["QA_INSPECTOR"], "approve")).toBe(false);
    expect(canPerformReportAction(["PURCHASING"], "reopen")).toBe(false);

    // QC Head can review QC and return units, but CANNOT approve/lock or reopen locked reports
    expect(canPerformReportAction(["QC_HEAD"], "qc_review")).toBe(true);
    expect(canPerformReportAction(["QC_HEAD"], "submit_report_review")).toBe(true);
    expect(canPerformReportAction(["QC_HEAD"], "return_unit")).toBe(true);
    expect(canPerformReportAction(["QC_HEAD"], "approve")).toBe(false);
    expect(canPerformReportAction(["QC_HEAD"], "reopen")).toBe(false);

    // QA Head can approve, reopen, submit review, and return units, but not qc_review
    expect(canPerformReportAction(["QA_HEAD"], "approve")).toBe(true);
    expect(canPerformReportAction(["QA_HEAD"], "reopen")).toBe(true);
    expect(canPerformReportAction(["QA_HEAD"], "return_unit")).toBe(true);
    expect(canPerformReportAction(["QA_HEAD"], "qc_review")).toBe(false);

    // ADMIN and DEV can perform all workflow actions
    expect(canPerformReportAction(["ADMIN"], "approve")).toBe(true);
    expect(canPerformReportAction(["ADMIN"], "reopen")).toBe(true);
    expect(canPerformReportAction([], "approve", "DEV")).toBe(true);
  });

  it("enforces locked state and valid status transitions", () => {
    expect(isReportLocked("COMPLETED")).toBe(true);
    expect(isReportLocked("REPORT_REVIEW")).toBe(false);

    expect(isPlanStatusAllowedForAction("COMPLETED", "reopen")).toBe(true);
    expect(isPlanStatusAllowedForAction("COMPLETED", "return_unit")).toBe(false);
    expect(isPlanStatusAllowedForAction("COMPLETED", "approve")).toBe(false);
    expect(isPlanStatusAllowedForAction("CANCELLED", "return_unit")).toBe(false);
    expect(isPlanStatusAllowedForAction("REPORT_REVIEW", "approve")).toBe(true);
    expect(isPlanStatusAllowedForAction("REPORT_REVIEW", "return_unit")).toBe(true);
  });

  it("computes business-day correction deadlines skipping weekends in Bangkok time", () => {
    // 2026-12-11 is a Friday (10:00 Bangkok = 03:00 UTC) -> +1 business day = Monday 2026-12-14 03:00 UTC
    const friday = new Date("2026-12-11T03:00:00.000Z");
    const monday = addBusinessDays(friday, 1);
    expect(monday.toISOString()).toBe("2026-12-14T03:00:00.000Z");

    // 2026-12-10 is Thursday -> +1 business day = Friday 2026-12-11
    const thursday = new Date("2026-12-10T03:00:00.000Z");
    expect(addBusinessDays(thursday, 1).toISOString()).toBe("2026-12-11T03:00:00.000Z");

    // Overdue detection
    expect(computeCorrectionOverdue("2026-12-10T03:00:00.000Z", new Date("2026-12-10T05:30:00.000Z"))).toEqual({
      isOverdue: true,
      overdueHours: 3,
      remainingHours: 0,
    });
    expect(computeCorrectionOverdue("2026-12-10T08:00:00.000Z", new Date("2026-12-10T05:30:00.000Z"))).toEqual({
      isOverdue: false,
      overdueHours: 0,
      remainingHours: 3,
    });
  });

  it("validates workflow payloads strictly (required reasons, GUID, business days)", () => {
    expect(validateWorkflowPayload({ action: "reopen", reason: "สั้น" }).ok).toBe(false);
    expect(validateWorkflowPayload({ action: "reopen", reason: "พบตัวเลขค่าแรงผิดพลาด ต้องแก้ไข" })).toEqual({
      ok: true,
      payload: { action: "reopen", reason: "พบตัวเลขค่าแรงผิดพลาด ต้องแก้ไข" },
    });

    expect(validateWorkflowPayload({ action: "return_unit", unitInspectionId: "bad-id", reason: "เลือกอาการผิด" }).ok).toBe(false);
    expect(
      validateWorkflowPayload({
        action: "return_unit",
        unitInspectionId: SAMPLE_UNIT_ID,
        reason: "เลือกอาการข้อ 4 ผิด กรุณาแก้ให้ตรงรูป",
      }),
    ).toEqual({
      ok: true,
      payload: {
        action: "return_unit",
        unitInspectionId: SAMPLE_UNIT_ID,
        reason: "เลือกอาการข้อ 4 ผิด กรุณาแก้ให้ตรงรูป",
        dueBusinessDays: 1,
      },
    });
  });

  it("archives active returnedForCorrection flag into immutable correctionHistory on re-submit", () => {
    const raw = JSON.stringify({
      duplicatePhoto: true,
      __draft: { version: 2 },
      returnedForCorrection: {
        reason: "เลือกหัวข้อผิด",
        returnedBy: "QA Head",
        returnedById: "12",
        returnedAt: "2026-12-10T03:00:00.000Z",
        dueAt: "2026-12-11T03:00:00.000Z",
        previousPlanStatus: "REPORT_REVIEW",
        revisionNo: 1,
      },
    });

    expect(parseReturnedForCorrection(raw)?.reason).toBe("เลือกหัวข้อผิด");

    const updated = completeCorrectionFlags(raw, {
      correctedAt: "2026-12-10T06:00:00.000Z",
      correctedBy: "10",
      previousResult: "NOT_PASSED",
      newResult: "PASS",
    });

    expect(parseReturnedForCorrection(updated)).toBeNull();
    const history = parseCorrectionHistory(updated);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      reason: "เลือกหัวข้อผิด",
      previousResult: "NOT_PASSED",
      newResult: "PASS",
      revisionNo: 1,
    });
    // Preserves unrelated flags while stripping __draft
    expect(JSON.parse(updated!)).toMatchObject({ duplicatePhoto: true });
    expect(JSON.parse(updated!).__draft).toBeUndefined();
  });
});

describe("Report Workflow API & Lock Enforcement", () => {
  it("blocks unauthorized roles (401/403) including QC_HEAD trying to approve or reopen", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const r401 = await postReportWorkflow(jsonPost({ action: "approve" }), { params: Promise.resolve({ id: "1" }) });
    expect(r401.status).toBe(401);

    mocks.getCurrentUser.mockResolvedValue(qcInspector);
    const rInsp = await postReportWorkflow(
      jsonPost({ action: "return_unit", unitInspectionId: SAMPLE_UNIT_ID, reason: "ขอแก้ข้อมูลข้อ 4" }),
      { params: Promise.resolve({ id: "1" }) },
    );
    expect(rInsp.status).toBe(403);

    mocks.getCurrentUser.mockResolvedValue(qcHead);
    const rQcApprove = await postReportWorkflow(jsonPost({ action: "approve" }), { params: Promise.resolve({ id: "1" }) });
    expect(rQcApprove.status).toBe(403);
    const rQcReopen = await postReportWorkflow(jsonPost({ action: "reopen", reason: "ขอเปิดแก้ใหม่" }), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(rQcReopen.status).toBe(403);
    expect(mocks.executeReportWorkflow).not.toHaveBeenCalled();
  });

  it("blocks approval with 409 when returned units or rework are still pending", async () => {
    mocks.executeReportWorkflow.mockResolvedValue({ kind: "returns_pending", count: 2 });
    const res = await postReportWorkflow(jsonPost({ action: "approve" }), { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.message).toContain("2 เครื่อง");
  });

  it("approves and locks report for QA_HEAD, writes audit log, and revalidates paths", async () => {
    const res = await postReportWorkflow(jsonPost({ action: "approve", remarks: "ตรวจสอบครบถ้วน" }), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(res.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "report.approve",
        before: { status: "REPORT_REVIEW" },
        after: { status: "COMPLETED" },
      }),
      expect.anything(),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/plans/1/report");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/reports");
  });

  it("allows QA_HEAD/ADMIN to reopen a locked report with mandatory reason and logs audit", async () => {
    mocks.getCurrentUser.mockResolvedValue(admin);
    mocks.executeReportWorkflow.mockResolvedValue({
      kind: "done",
      action: "reopen",
      planId: 1,
      planNo: "QP-2612-0001",
      fromStatus: "COMPLETED",
      toStatus: "REPORT_REVIEW",
    });

    const res = await postReportWorkflow(jsonPost({ action: "reopen", reason: "แก้ไขค่าแรง Rework ผิดพลาด" }), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(res.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "report.reopen",
        detail: expect.objectContaining({ reason: "แก้ไขค่าแรง Rework ผิดพลาด" }),
      }),
      expect.anything(),
    );
  });

  it("blocks editing defect summaries (PUT /api/plans/[id]/report) with 409 when report is locked", async () => {
    mocks.getCurrentUser.mockResolvedValue(qaHead);
    mocks.savePlanDefectSummaries.mockResolvedValue({ kind: "locked", planNo: "QP-2612-0001" });

    const res = await saveReportSummaries(
      new Request("http://localhost:3000/api/plans/1/report", {
        method: "PUT",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ items: [{ defectId: 1, fixMethod: "แก้ใหม่" }] }),
      }),
      { params: Promise.resolve({ id: "1" }) },
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.message).toContain("อนุมัติและล็อกแล้ว");
  });
});
