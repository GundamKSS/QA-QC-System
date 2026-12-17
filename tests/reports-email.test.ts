import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  insertAuditRow: vi.fn(),
  isMailerConfigured: vi.fn(),
  sendGraphMail: vi.fn(),
  loadInspectionReport: vi.fn(),
  loadReportEmailSizeEstimates: vi.fn(),
}));

vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/audit", () => ({
  auditContext: () => ({ ip: "10.0.0.9", userAgent: "vitest" }),
}));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true }));
vi.mock("@/lib/db/audit-log", () => ({ insertAuditRow: mocks.insertAuditRow }));
vi.mock("@/lib/auth/mailer", () => ({
  isMailerConfigured: mocks.isMailerConfigured,
  sendGraphMail: mocks.sendGraphMail,
}));
vi.mock("@/lib/reports/inspection-report", () => ({
  loadInspectionReport: mocks.loadInspectionReport,
}));
vi.mock("@/lib/reports/email-estimate", () => ({
  loadReportEmailSizeEstimates: mocks.loadReportEmailSizeEstimates,
}));

import { POST as sendReportEmail } from "@/app/api/reports/email/route";
import { readReportEmailResult, REPORT_EMAIL_STREAM, type ReportEmailStage } from "@/lib/reports/email-progress";
import { GET as getEmailEstimate } from "@/app/api/reports/email/estimate/route";
import {
  buildCombinedReportsPdf,
  buildInspectionReportPdf,
  renderInspectionReportA4BodyHtml,
} from "@/lib/reports/pdf";
import {
  buildReportEmailHtml,
  calculateReportEmailAttachmentBytes,
  defaultReportEmailSubject,
  MAX_EMAIL_ATTACHMENT_BYTES,
  parseEmailRecipients,
  validateSendReportEmailPayload,
} from "@/lib/reports/email";
import type { InspectionReportData } from "@/lib/reports/types";

const qcHead = {
  id: "1",
  employeeCode: "QCH01",
  fullName: "หัวหน้า QC",
  roles: ["QC_HEAD"],
  mustChangePassword: false,
};

function makeReport(id: number, planNo: string, modelCode: string): InspectionReportData {
  return {
    plan: {
      id,
      planNo,
      status: "COMPLETED",
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-05T10:00:00Z",
      docNo: `INV-${id}`,
      docType: "INVOICE",
      department: null,
      vendorName: "ZHEJIANG ARTIX MACHINERY CO., LTD.",
      vendorCode: "CN",
      modelCode,
      fgCode: "FG1004-001154",
      modelDescription: "ปั๊มลมออยล์ฟรี",
      brandName: "PUMA",
      brandGroup: "PUMA",
      pumpType: "Oil-free",
      lotQty: 14,
      qcRequired: 3,
      qcDoneTotal: 3,
      qaRequired: 3,
      qaDoneTotal: 3,
      aqlLevel: "II",
      aqlSampleSize: 3,
      aqlAcceptNum: 0,
      aqlRejectNum: 1,
    },
    qcSummary: { totalInspected: 3, passCount: 0, concessionCount: 0, reworkCount: 3, rejectCount: 0, firstTimePassRate: 0 },
    qaSummary: { totalSampled: 3, passCount: 3, rejectCount: 0, decision: "ACCEPT", sampledSerials: [] },
    defectBreakdown: [
      {
        defectId: 19,
        defectCode: "DEF00019",
        defectName: "ถังไม่กลม",
        defectNameEn: "Tank out of round",
        category: "ถังลม และ ฐานรอง",
        severity: "MAJOR",
        causeTag: "SUPPLIER",
        affectedUnitsCount: 3,
        occurrenceRatePercent: 100,
        expectedLotCount: 14,
        percentOfLot: 21.4,
        dispositionApplied: "REWORK",
        discoveredByRole: "QC",
        fixMethod: "อนุโลมไม่แก้",
        recommendation: "แจ้งโรงงานปรับแม่พิมพ์",
        materialCost: 0,
        partsCost: 0,
        laborCost: 150,
      },
    ],
    defectPhotos: [
      {
        id: "ph-1",
        unitId: "u-1",
        kind: "PHOTO",
        role: "QC",
        roundNo: 1,
        cycleNo: 1,
        modelCode,
        serialPump: "SN69/00025",
        itemSeq: 2,
        topicCode: "T02",
        itemTitle: "ตรวจถังลม",
        defectCode: "DEF00019",
        defectName: "ถังไม่กลม",
        part: "ตัวถัง",
        severity: "MAJOR",
        uri: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        mime: "image/jpeg",
        capturedAt: "2026-12-02T08:40:00Z",
        inspectorName: "นิภาพร เพชรศิลา",
      },
    ],
    inspectedUnits: [
      {
        id: "u-1",
        serialPump: "SN69/00025",
        serialMotor: "-",
        serialSupplier: null,
        role: "QC",
        cycleNo: 1,
        roundNo: 1,
        result: "NOT_PASSED",
        failureDecision: "REWORK",
        inspectorName: "นิภาพร เพชรศิลา",
        completedAt: "2026-12-02T08:43:00Z",
        defectsList: "ถังไม่กลม",
        fixNotes: "อนุโลมไม่แก้",
      },
    ],
    approvals: [
      {
        role: "PREPARED_BY",
        title: "ผู้ตรวจสอบคุณภาพ (QC Inspector)",
        name: "นิภาพร เพชรศิลา",
        employeeCode: "QC01",
        signedAt: "2026-12-02T09:00:00Z",
        status: "APPROVED",
      },
      {
        role: "REVIEWED_BY",
        title: "หัวหน้าฝ่ายควบคุมคุณภาพ (QC Head)",
        name: "หัวหน้า QC",
        employeeCode: "QCH01",
        signedAt: "2026-12-02T10:00:00Z",
        status: "APPROVED",
      },
      {
        role: "APPROVED_BY",
        title: "หัวหน้าฝ่ายประกันคุณภาพ (QA Head)",
        name: "รอการอนุมัติ",
        employeeCode: "-",
        signedAt: null,
        status: "PENDING",
      },
    ],
  };
}

function postJson(body: unknown, accept = "application/json") {
  return new Request("http://localhost:3000/api/reports/email", {
    method: "POST",
    headers: { accept, "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue(qcHead);
  mocks.isMailerConfigured.mockReturnValue(true);
  mocks.sendGraphMail.mockResolvedValue(undefined);
  mocks.insertAuditRow.mockResolvedValue(undefined);
  mocks.loadInspectionReport.mockImplementation(async (id: number) =>
    id === 1
      ? makeReport(1, "QP-2612-0001", "XM-2525")
      : id === 2
        ? makeReport(2, "QP-2612-0002", "PP-23P")
        : null,
  );
  mocks.loadReportEmailSizeEstimates.mockResolvedValue([
    { planId: 1, planNo: "QP-2612-0001", defectCount: 1, unitCount: 1, photoCount: 1, photoBytes: 250_000 },
  ]);
});

describe("Report email validation, real-time 25MB calculator & A4 FM-QA-S15 PDF HTML", () => {
  it("parses, validates, and deduplicates multiple email recipients", () => {
    expect(parseEmailRecipients("A@trw.com, b@trw.com; a@trw.com\nc@trw.com")).toEqual({
      ok: true,
      emails: ["a@trw.com", "b@trw.com", "c@trw.com"],
    });
    expect(parseEmailRecipients("good@trw.com, not-an-email")).toEqual({
      ok: false,
      invalid: "not-an-email",
    });
  });

  it("validates single and multi-plan payloads cleanly with bundleMode and includePhotos", () => {
    expect(validateSendReportEmailPayload({ planIds: [], to: "a@trw.com" }).ok).toBe(false);
    expect(validateSendReportEmailPayload({ planIds: [1], to: "" }).ok).toBe(false);

    const ok = validateSendReportEmailPayload({
      planIds: [1, 2, 1],
      to: "purchasing@trw.com, pm@trw.com",
      cc: "qa@trw.com",
      note: "ส่งสรุปรายงานครับ",
      attachExcel: true,
      attachPdf: true,
      bundleMode: "separate",
      includePhotos: false,
    });
    expect(ok).toEqual({
      ok: true,
      payload: {
        planIds: [1, 2],
        to: ["purchasing@trw.com", "pm@trw.com"],
        cc: ["qa@trw.com"],
        subject: null,
        note: "ส่งสรุปรายงานครับ",
        attachExcel: true,
        attachPdf: true,
        bundleMode: "separate",
        includePhotos: false,
        showCorrections: false,
      },
    });
  });

  it("calculates real-time attachment sizes and flags over-25MB batches", () => {
    const heavyPlans = [
      { planId: 1, planNo: "QP-1", defectCount: 5, unitCount: 10, photoCount: 15, photoBytes: 14 * 1024 * 1024 },
      { planId: 2, planNo: "QP-2", defectCount: 4, unitCount: 8, photoCount: 15, photoBytes: 13 * 1024 * 1024 },
    ];
    const over = calculateReportEmailAttachmentBytes(heavyPlans, {
      attachExcel: true,
      attachPdf: true,
      includePhotos: true,
      bundleMode: "combined",
    });
    expect(over.exceedsLimit).toBe(true);
    expect(over.totalBytes).toBeGreaterThan(MAX_EMAIL_ATTACHMENT_BYTES);
    expect(over.fileCount).toBe(2);

    const withoutPhotos = calculateReportEmailAttachmentBytes(heavyPlans, {
      attachExcel: true,
      attachPdf: true,
      includePhotos: false,
      bundleMode: "separate",
    });
    expect(withoutPhotos.exceedsLimit).toBe(false);
    expect(withoutPhotos.fileCount).toBe(6); // (1 summary + 2 plans) * 2 formats
  });

  it("renders complete 6-section A4 FM-QA-S15 Thai HTML (including Thai defects, rework, photos & approvals) and PDF buffers", async () => {
    const rep = makeReport(1, "QP-2612-0001", "XM-2525");
    const htmlWithPhotos = renderInspectionReportA4BodyHtml(rep, { includePhotos: true });
    expect(htmlWithPhotos).toContain("FM-QA-S15 (Rev.02)");
    expect(htmlWithPhotos).toContain("ถังไม่กลม");
    expect(htmlWithPhotos).toContain("อนุโลมไม่แก้");
    expect(htmlWithPhotos).toContain("นิภาพร เพชรศิลา");
    expect(htmlWithPhotos).toContain("ส่วนที่ 5: ทะเบียนภาพถ่ายหลักฐาน");
    expect(htmlWithPhotos).toContain("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    expect(htmlWithPhotos).toContain("ELECTRONICALLY SIGNED");

    const pdfBuf = await buildInspectionReportPdf(rep);
    expect(pdfBuf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdfBuf.toString("latin1")).toContain("%%EOF");

    const combinedBuf = await buildCombinedReportsPdf([rep], [
      {
        id: 1,
        planNo: "QP-2612-0001",
        docNo: "INV-1",
        docType: "INVOICE",
        vendorId: null,
        vendorName: "ZHEJIANG ARTIX",
        modelId: 0,
        modelCode: "XM-2525",
        brandName: "PUMA",
        pumpTypeId: null,
        pumpType: "Oil-free",
        lotQty: 14,
        qcDoneTotal: 3,
        qcRequired: 3,
        qaDoneTotal: 3,
        qaRequired: 3,
        status: "COMPLETED",
        createdAt: "2026-12-01T10:00:00Z",
        qcCompletedAt: null,
        defectsCount: 1,
        ageDays: 4,
      },
    ]);
    expect(combinedBuf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("builds executive HTML email with links and attachment badges for multiple reports", () => {
    const reports = [makeReport(1, "QP-2612-0001", "XM-2525"), makeReport(2, "QP-2612-0002", "PP-23P")];
    expect(defaultReportEmailSubject(reports)).toContain("2 รายการ");
    const html = buildReportEmailHtml({
      reports,
      senderName: "หัวหน้า QC",
      senderCode: "QCH01",
      note: "รบกวนตรวจสอบครับ",
      originUrl: "https://qcheck.tirawatgroup.com",
      attachmentNames: ["QA_QC_System_Reports_Combined_2026-12-10.pdf"],
    });
    expect(html).toContain("QP-2612-0001");
    expect(html).toContain("QP-2612-0002");
    expect(html).toContain("https://qcheck.tirawatgroup.com/plans/1/report");
    expect(html).toContain("QA_QC_System_Reports_Combined_2026-12-10.pdf");
    expect(html).toContain("รบกวนตรวจสอบครับ");
  });
});

describe("GET /api/reports/email/estimate & POST /api/reports/email", () => {
  it("streams PDF and Excel progress before sending and confirms only after Microsoft 365 returns", async () => {
    let releaseMail!: () => void;
    const pendingMail = new Promise<void>((resolve) => { releaseMail = resolve; });
    mocks.sendGraphMail.mockReturnValueOnce(pendingMail);
    const res = await sendReportEmail(postJson({
      planIds: [1], to: ["purchasing@trw.com"], attachPdf: true, attachExcel: true, includePhotos: false,
    }, REPORT_EMAIL_STREAM));
    expect(res.headers.get("content-type")).toBe(REPORT_EMAIL_STREAM);
    const seen: ReportEmailStage[] = [];
    const read = readReportEmailResult(res, (stage) => { seen.push(stage); });
    try {
      await vi.waitFor(() => expect(seen).toEqual(["prepare", "pdf", "excel", "send"]));
      expect(mocks.insertAuditRow).not.toHaveBeenCalled();
    } finally {
      releaseMail();
    }
    await expect(read).resolves.toMatchObject({ status: "done", sentCount: 1 });
    expect(seen.at(-1)).toBe("record");
  });

  it("streams the error result without success or a recording stage if the mail provider rejects it", async () => {
    mocks.sendGraphMail.mockRejectedValueOnce(new Error("M365 sendMail failed"));
    const res = await sendReportEmail(postJson({
      planIds: [1], to: ["purchasing@trw.com"], attachPdf: false, attachExcel: false,
    }, REPORT_EMAIL_STREAM));
    const seen: ReportEmailStage[] = [];
    await expect(readReportEmailResult(res, (stage) => { seen.push(stage); })).resolves.toMatchObject({ status: "error" });
    expect(seen).toEqual(["prepare", "send"]);
  });

  it("returns per-plan real-time size estimates and enforces auth", async () => {
    mocks.getCurrentUser.mockResolvedValueOnce(null);
    const r401 = await getEmailEstimate(new Request("http://localhost:3000/api/reports/email/estimate?planIds=1"));
    expect(r401.status).toBe(401);

    const r200 = await getEmailEstimate(new Request("http://localhost:3000/api/reports/email/estimate?planIds=1"));
    expect(r200.status).toBe(200);
    const json = await r200.json();
    expect(json.maxBytes).toBe(MAX_EMAIL_ATTACHMENT_BYTES);
    expect(json.estimates).toHaveLength(1);
    expect(json.estimates[0].photoBytes).toBe(250_000);
  });

  it("returns 401 when signed out and 503 when M365 mailer is not configured", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const r401 = await sendReportEmail(postJson({ planIds: [1], to: ["a@trw.com"] }));
    expect(r401.status).toBe(401);

    mocks.getCurrentUser.mockResolvedValue(qcHead);
    mocks.isMailerConfigured.mockReturnValue(false);
    const r503 = await sendReportEmail(postJson({ planIds: [1], to: ["a@trw.com"] }));
    expect(r503.status).toBe(503);
    expect(mocks.insertAuditRow).not.toHaveBeenCalled();
  });

  it("supports both Combined (1 unified file per format) and Separate (Summary + N individual files) modes", async () => {
    // 1. Combined mode (default) for 2 reports with Excel + PDF -> 1 combined xlsx + 1 combined pdf
    const resCombined = await sendReportEmail(
      postJson({
        planIds: [1, 2],
        to: ["purchasing@trw.com"],
        cc: ["qa@trw.com"],
        subject: "สรุปผลตรวจ",
        note: "เฉพาะในอีเมล",
        attachExcel: true,
        attachPdf: true,
        bundleMode: "combined",
      }),
    );
    expect(resCombined.status).toBe(200);
    const jsonCombined = await resCombined.json();
    expect(jsonCombined.attachmentNames).toHaveLength(2);
    expect(jsonCombined.attachmentNames[0]).toMatch(/^QA_QC_System_Reports_Combined_.*\.xlsx$/);
    expect(jsonCombined.attachmentNames[1]).toMatch(/^QA_QC_System_Reports_Combined_.*\.pdf$/);
    expect(jsonCombined.historyRecorded).toBe(true);
    const row = mocks.insertAuditRow.mock.calls[0][0];
    expect(row).toMatchObject({ action: "report.send_email", actorCode: qcHead.employeeCode });
    expect(JSON.parse(row.detailJson)).toEqual({
      subject: "สรุปผลตรวจ",
      senderName: qcHead.fullName,
      planNos: ["QP-2612-0001", "QP-2612-0002"],
      to: ["purchasing@trw.com"],
      cc: ["qa@trw.com"],
      attachmentNames: jsonCombined.attachmentNames,
    });

    // 2. Separate mode for 2 reports with Excel + PDF -> (1 summary + 2 plans) * 2 = 6 files
    const resSeparate = await sendReportEmail(
      postJson({
        planIds: [1, 2],
        to: ["purchasing@trw.com"],
        attachExcel: true,
        attachPdf: true,
        bundleMode: "separate",
      }),
    );
    expect(resSeparate.status).toBe(200);
    const jsonSeparate = await resSeparate.json();
    expect(jsonSeparate.attachmentNames).toEqual([
      expect.stringMatching(/^00_QA_QC_System_Reports_Summary_.*\.xlsx$/),
      "QIR_QP-2612-0001_XM-2525.xlsx",
      "QIR_QP-2612-0002_PP-23P.xlsx",
      expect.stringMatching(/^00_QA_QC_System_Reports_Summary_.*\.pdf$/),
      "QIR_QP-2612-0001_XM-2525.pdf",
      "QIR_QP-2612-0002_PP-23P.pdf",
    ]);
  });

  it("records a rejected Microsoft 365 attempt as failed", async () => {
    mocks.sendGraphMail.mockRejectedValueOnce(new Error("M365 sendMail failed (ErrorAccessDenied)"));
    const res = await sendReportEmail(postJson({ planIds: [1], to: ["purchasing@trw.com"] }));
    expect(res.status).toBe(502);
    expect(mocks.insertAuditRow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      action: "report.send_email.failure",
      detailJson: expect.stringContaining("purchasing@trw.com"),
    }));
  });

  it("reports when the email was sent but the history write failed", async () => {
    mocks.insertAuditRow.mockRejectedValueOnce(new Error("Database unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await sendReportEmail(postJson({ planIds: [1], to: ["purchasing@trw.com"] }));
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ status: "done", historyRecorded: false });
      expect(mocks.sendGraphMail).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it("supports single-report Excel + PDF and link-only mode", async () => {
    const resBoth = await sendReportEmail(
      postJson({
        planIds: [1],
        to: ["purchasing@trw.com"],
        attachExcel: true,
        attachPdf: true,
      }),
    );
    expect(resBoth.status).toBe(200);
    const jsonBoth = await resBoth.json();
    expect(jsonBoth.attachmentNames).toEqual([
      "QIR_QP-2612-0001_XM-2525.xlsx",
      "QIR_QP-2612-0001_XM-2525.pdf",
    ]);

    const resLinkOnly = await sendReportEmail(
      postJson({
        planIds: [1],
        to: ["purchasing@trw.com"],
        attachExcel: false,
        attachPdf: false,
      }),
    );
    expect(resLinkOnly.status).toBe(200);
    const jsonLinkOnly = await resLinkOnly.json();
    expect(jsonLinkOnly.attachmentNames).toEqual([]);
  });
});

it("includes opted-in correction reasons in PDF HTML and email, while default reports omit them", () => {
  const plain = makeReport(1, "QP-ONE", "MODEL1");
  const withReason: InspectionReportData = {
    ...plain,
    qcCorrections: [{
      id: "1", planNo: "QP-ONE", serialPump: "SN-1", roundNo: 2, itemTitle: "ตรวจ",
      reason: "แก้ตามหลักฐาน <1>", at: "2026-12-01T10:00:00Z", actor: "DEV",
    }],
  };
  const email = (report: InspectionReportData) => buildReportEmailHtml({
    reports: [report], senderName: "DEV", senderCode: "001", note: null, originUrl: "https://example.test",
    attachmentNames: [],
  });
  expect(renderInspectionReportA4BodyHtml(plain)).not.toContain("เหตุผลการแก้ไขผลตรวจ QC");
  expect(email(plain)).not.toContain("showCorrections=1");
  expect(renderInspectionReportA4BodyHtml(withReason)).toContain("แก้ตามหลักฐาน &lt;1&gt;");
  expect(email(withReason)).toContain("แก้ตามหลักฐาน &lt;1&gt;");
  expect(email(withReason)).toContain("showCorrections=1");
});
