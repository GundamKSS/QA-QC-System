import { describe, expect, it } from "vitest";
import { getReportWorkflowIslandBadge } from "@/components/reports/ReportIslandPanel";
import {
  ADMIN_EDITING_TTL_MS,
  ADMIN_STATUS_LABELS,
  canChangeQcCorrectionResult,
  correctionDefectChanges,
  decisionToUnitOutcome,
  outcomeToAdminDecision,
  parseAdminFlowRequest,
  resolveUnitAdminStatus,
} from "@/lib/inspections/correction";
import { correctionCaptures, parseCorrectionMedia } from "@/lib/inspections/correction-evidence";
import { reworkResult } from "@/lib/inspections/rework";
import { buildReportEmailHtml } from "@/lib/reports/email";
import { buildInspectionReportExcel } from "@/lib/reports/excel";
import { renderInspectionReportA4BodyHtml } from "@/lib/reports/pdf";
import type { InspectionReportData } from "@/lib/reports/types";

describe("correction of a completed inspection result (Admin flow)", () => {
  it.each([
    "QC_IN_PROGRESS",
    "QC_REVIEW",
    "QA_PENDING",
    "QA_IN_PROGRESS",
    "REPORT_REVIEW",
    "COMPLETED",
  ])("allows Admin to change the latest result in %s (unlocking COMPLETED automatically)", (planStatus) => {
    expect(canChangeQcCorrectionResult({ planStatus, hasLaterQcInspection: false })).toBe(true);
  });

  it("keeps earlier rounds locked when a newer round already exists", () => {
    expect(canChangeQcCorrectionResult({ planStatus: "QA_PENDING", hasLaterQcInspection: true })).toBe(false);
    expect(canChangeQcCorrectionResult({ planStatus: "QA_IN_PROGRESS", hasLaterInspection: true })).toBe(false);
  });

  it("keeps cancelled plans locked", () => {
    expect(canChangeQcCorrectionResult({ planStatus: "CANCELLED", hasLaterQcInspection: false })).toBe(false);
  });

  it("uses the results of the items actually checked in a rework round", () => {
    expect(reworkResult({ 9: { status: "NORMAL" }, 12: { status: "NA" } })).toBe("PASS");
    expect(reworkResult({ 9: { status: "NORMAL" }, 12: { status: "FAIL" } })).toBe("NOT_PASSED");
  });

  it("maps 4-way Admin decisions cleanly to unit result and action", () => {
    expect(decisionToUnitOutcome("PASS")).toEqual({ result: "PASS", action: null });
    expect(decisionToUnitOutcome("CONCESSION")).toEqual({ result: "CONCESSION", action: null });
    expect(decisionToUnitOutcome("REWORK")).toEqual({ result: "NOT_PASSED", action: "REWORK" });
    expect(decisionToUnitOutcome("REJECT")).toEqual({ result: "NOT_PASSED", action: "REJECT" });

    expect(outcomeToAdminDecision("PASS", null)).toBe("PASS");
    expect(outcomeToAdminDecision("CONCESSION", null)).toBe("CONCESSION");
    expect(outcomeToAdminDecision("NOT_PASSED", "REWORK")).toBe("REWORK");
    expect(outcomeToAdminDecision("NOT_PASSED", "REJECT")).toBe("REJECT");
  });
});

describe("2-phase Admin status resolution & validation", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");

  it("resolves Phase 1 editing status while fresh and expires stale editing sessions", () => {
    const freshFlags = JSON.stringify({
      adminEditing: {
        actorId: "101",
        actorName: "แอดมินสมชาย",
        startedAt: "2026-12-15T11:30:00.000Z",
        updatedAt: "2026-12-15T11:45:00.000Z",
      },
    });
    expect(resolveUnitAdminStatus(freshFlags, { now })).toMatchObject({
      phase: "EDITING",
      label: ADMIN_STATUS_LABELS.EDITING,
      actorName: "แอดมินสมชาย",
    });

    const expiredAt = new Date(now.getTime() - ADMIN_EDITING_TTL_MS - 60_000).toISOString();
    const staleFlags = JSON.stringify({
      adminEditing: {
        actorId: "101",
        actorName: "แอดมินสมชาย",
        startedAt: expiredAt,
        updatedAt: expiredAt,
      },
    });
    expect(resolveUnitAdminStatus(staleFlags, { now })).toBeNull();
  });

  it("resolves Phase 2 pending Rework and transitions to completed once child round exists", () => {
    const reworkFlags = JSON.stringify({
      adminOrder: {
        kind: "REWORK",
        orderedBy: "แอดมินสมชาย",
        orderedById: "101",
        orderedAt: "2026-12-15T10:00:00.000Z",
        reason: "ค่าแรงดันคลาดเคลื่อน ให้ตรวจซ้ำ",
        assignedInspectorId: "5",
        assignedInspectorName: "ช่างเอก",
        qcWoNo: "QP-2612-0001-1",
      },
    });

    expect(
      resolveUnitAdminStatus(reworkFlags, { hasChildInspection: false, action: "REWORK", now }),
    ).toMatchObject({
      phase: "REWORK_PENDING",
      label: ADMIN_STATUS_LABELS.REWORK_PENDING,
      assignedInspectorId: "5",
      assignedInspectorName: "ช่างเอก",
      reason: "ค่าแรงดันคลาดเคลื่อน ให้ตรวจซ้ำ",
    });

    expect(
      resolveUnitAdminStatus(reworkFlags, { hasChildInspection: true, action: "REWORK", now }),
    ).toMatchObject({
      phase: "REWORK_COMPLETED",
      label: ADMIN_STATUS_LABELS.REWORK_COMPLETED,
    });

    const childFlags = JSON.stringify({
      adminOrderCompleted: {
        orderedBy: "แอดมินสมชาย",
        orderedAt: "2026-12-15T10:00:00.000Z",
        reason: "ค่าแรงดันคลาดเคลื่อน ให้ตรวจซ้ำ",
        completedBy: "ช่างเอก",
        completedAt: "2026-12-15T11:20:00.000Z",
      },
    });
    expect(resolveUnitAdminStatus(childFlags, { now })).toMatchObject({
      phase: "REWORK_COMPLETED",
      label: ADMIN_STATUS_LABELS.REWORK_COMPLETED,
      actorName: "แอดมินสมชาย",
    });
  });

  it("validates Admin flow batch submit payloads and rejects short reasons or external image URLs", () => {
    expect(parseAdminFlowRequest({ mode: "begin_edit" })).toEqual({
      ok: true,
      value: { mode: "begin_edit" },
    });
    expect(parseAdminFlowRequest({ mode: "cancel_edit" })).toEqual({
      ok: true,
      value: { mode: "cancel_edit" },
    });

    const validItem = {
      itemResultId: "1f81f428-ced0-4c56-9fa6-6681575c447a",
      itemId: 10,
      status: "FAIL",
      value: "8.2",
      remark: "ปรับค่าให้ตรง",
      defects: [{ defectId: 3, itemDefectId: 11, measuredValue: "8.2" }],
      photos: [{ uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==" }],
    };

    const parsed = parseAdminFlowRequest({
      mode: "submit_flow",
      revision: "a".repeat(64),
      decision: "REWORK",
      reason: "พบค่าแรงดันเกินเกณฑ์ สั่งตรวจเช็คซ้ำ",
      assignedInspectorId: "12",
      items: [validItem],
      unitPhotos: [],
    });
    expect(parsed.ok).toBe(true);

    expect(
      parseAdminFlowRequest({
        mode: "submit_flow",
        revision: "a".repeat(64),
        decision: "PASS",
        reason: "ab",
        items: [validItem],
      }).ok,
    ).toBe(false);

    expect(
      parseAdminFlowRequest({
        mode: "submit_flow",
        revision: "a".repeat(64),
        decision: "PASS",
        reason: "แก้ไขผลถูกต้อง",
        items: [{ ...validItem, photos: [{ uri: "https://evil.example/x.png" }] }],
      }).ok,
    ).toBe(false);
  });
});

describe("consistent Admin statuses across Report Island, Excel, PDF, and Email", () => {
  const sampleReport: InspectionReportData = {
    plan: {
      id: 1,
      planNo: "QP-2612-0001",
      status: "QC_IN_PROGRESS",
      createdAt: "2026-12-15T08:00:00.000Z",
      updatedAt: "2026-12-15T10:00:00.000Z",
      docNo: "INV-99",
      docType: "INVOICE",
      department: null,
      vendorName: "PUMA Factory",
      vendorCode: "TW",
      modelCode: "PM-200",
      fgCode: "FG-200",
      modelDescription: "Air Compressor 2HP",
      brandName: "PUMA",
      brandGroup: "PUMA",
      pumpType: "Piston",
      lotQty: 30,
      qcRequired: 3,
      qcDoneTotal: 3,
      qaRequired: 3,
      qaDoneTotal: 0,
      aqlLevel: "NORMAL",
      aqlSampleSize: 3,
      aqlAcceptNum: 0,
      aqlRejectNum: 1,
    },
    qcSummary: {
      totalInspected: 3,
      passCount: 2,
      concessionCount: 0,
      reworkCount: 1,
      rejectCount: 0,
      firstTimePassRate: 66.7,
    },
    qaSummary: {
      totalSampled: 0,
      passCount: 0,
      rejectCount: 0,
      decision: "PENDING",
      sampledSerials: [],
    },
    defectBreakdown: [],
    defectPhotos: [],
    unitPhotos: [],
    approvals: [],
    inspectedUnits: [
      {
        id: "7c5a83e9-ec5f-46d7-89ab-1ddd13f58a56",
        serialPump: "SN-ADMIN-01",
        serialMotor: "M-01",
        serialSupplier: null,
        role: "QC",
        cycleNo: 1,
        roundNo: 1,
        result: "NOT_PASSED",
        status: "COMPLETED",
        failureDecision: "REWORK",
        inspectorName: "ช่างเอก",
        completedAt: "2026-12-15T09:00:00.000Z",
        defectsList: "แรงดันตก",
        adminStatus: {
          phase: "REWORK_PENDING",
          label: ADMIN_STATUS_LABELS.REWORK_PENDING,
          actorName: "แอดมินสมชาย",
          at: "2026-12-15T10:00:00.000Z",
          reason: "ให้ตรวจเช็คแรงดันซ้ำ",
        },
      },
    ],
  };

  it("surfaces Admin Editing and Admin Rework badges in Report Dynamic Island, PDF, Excel, and Email", () => {
    expect(getReportWorkflowIslandBadge("QA_IN_PROGRESS", 0, 0, 1, 0).label).toContain(
      "กำลังแก้ไขโดย Admin",
    );
    expect(getReportWorkflowIslandBadge("QC_IN_PROGRESS", 0, 1, 0, 1).label).toContain(
      "Rework คำสั่ง Admin",
    );

    const pdfHtml = renderInspectionReportA4BodyHtml(sampleReport, { includePhotos: false });
    expect(pdfHtml).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(pdfHtml).toContain("ให้ตรวจเช็คแรงดันซ้ำ");

    const emailHtml = buildReportEmailHtml({
      reports: [sampleReport],
      senderName: "แอดมินสมชาย",
      senderCode: "TRW101",
      note: null,
      originUrl: "http://localhost:3000",
      attachmentNames: [],
    });
    expect(emailHtml).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(emailHtml).toContain("SN-ADMIN-01");

    const excelBuf = buildInspectionReportExcel(sampleReport);
    expect(excelBuf.length).toBeGreaterThan(500);
  });
});

describe("live evidence for a changed checklist choice", () => {
  it("requires a new photo for the changed point even if the topic was already NG", () => {
    const defect = {
      defectId: 3,
      itemDefectId: 10,
      code: "DEF01",
      nameTh: "รั่ว",
      severity: "MAJOR",
      disposition: "REWORK" as const,
      photoRule: "ALWAYS" as const,
    } as const;
    const capture = correctionCaptures(
      {
        id: 1,
        title: "ตรวจแรงดัน",
        seq: 1,
        topicCode: null,
        inputType: "PASS_FAIL",
        isRequired: true,
        videoRule: "NONE",
        defectBindings: [defect],
      },
      { status: "FAIL", defects: [defect] },
      { status: "FAIL", defects: [] },
      { result: "NOT_PASSED", roundNo: 1, photoSlots: [], hasVideo: false },
      "NOT_PASSED",
    );
    expect(capture).toEqual([expect.objectContaining({ key: "id:10", photo: true, pass: true })]);
  });

  it("identifies points with changed results or measurements independently of evidence requirements", () => {
    const measured = {
      defectId: 3,
      itemDefectId: 10,
      code: "DEF01",
      nameTh: "แรงดัน",
      severity: "MAJOR",
      disposition: "REWORK",
      photoRule: "NONE",
      measuredValue: "5",
    } as const;
    const cleared = { ...measured, defectId: 4, itemDefectId: 11, nameTh: "รั่ว" };
    const unchanged = { ...measured, defectId: 5, itemDefectId: 12, nameTh: "สติกเกอร์" };
    expect(
      correctionDefectChanges(
        [measured, cleared, unchanged],
        { status: "FAIL", defects: [measured, cleared] },
        { status: "FAIL", defects: [{ ...measured, measuredValue: "6" }] },
      ),
    ).toEqual([
      { key: "id:10", label: "แรงดัน" },
      { key: "id:11", label: "รั่ว" },
    ]);
  });

  it("validates data URLs (JPEG/PNG/WebP) and rejects external links as replacement evidence", () => {
    expect(
      parseCorrectionMedia(JSON.stringify({ topic: { photo: "https://example.test/photo.jpg" } })),
    ).toBeNull();
    expect(
      parseCorrectionMedia(
        JSON.stringify({ topic: { photo: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" } }),
      ),
    ).toEqual({ topic: { photo: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" } });
    expect(
      parseCorrectionMedia(
        JSON.stringify({ topic: { photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==" } }),
      ),
    ).toEqual({ topic: { photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==" } });
  });
});
