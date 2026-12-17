import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiError, apiJson } from "@/lib/api/response";
import type { SessionUser } from "@/lib/auth/types";
import { REPORT_EMAIL_STREAM, type ReportEmailEvent, type ReportEmailStage } from "@/lib/reports/email-progress";
import { auditContext } from "@/lib/auth/audit";
import { isMailerConfigured, sendGraphMail, type GraphMailAttachment } from "@/lib/auth/mailer";
import {
  buildReportEmailHtml,
  defaultReportEmailSubject,
  formatAttachmentSize,
  MAX_EMAIL_ATTACHMENT_BYTES,
  validateSendReportEmailPayload,
  type ValidatedSendReportEmailPayload,
} from "@/lib/reports/email";
import { recordReportEmail } from "@/lib/reports/email-audit";
import {
  buildCombinedReportsExcel,
  buildInspectionReportExcel,
  buildReportsIndexExcel,
} from "@/lib/reports/excel";
import { loadInspectionReport } from "@/lib/reports/inspection-report";
import {
  buildCombinedReportsPdf,
  buildInspectionReportPdf,
  buildReportsIndexPdf,
  optimizeReportsPhotosForAttachments,
  ReportPdfUnavailableError,
} from "@/lib/reports/pdf";
import type { InspectionReportData, ReportsListItem } from "@/lib/reports/types";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PDF_MIME = "application/pdf";

function safeFilename(base: string, ext: "xlsx" | "pdf"): string {
  const safe = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "QA_QC_System_Report";
  return `${safe}.${ext}`;
}

function toListItem(rep: InspectionReportData): ReportsListItem {
  const createdMs = Date.parse(rep.plan.createdAt);
  const ageDays = Number.isNaN(createdMs) ? 0 : Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000));
  return {
    id: rep.plan.id,
    planNo: rep.plan.planNo,
    docNo: rep.plan.docNo,
    docType: rep.plan.docType,
    vendorId: null,
    vendorName: rep.plan.vendorName,
    modelId: 0,
    modelCode: rep.plan.modelCode,
    brandName: rep.plan.brandName,
    pumpTypeId: null,
    pumpType: rep.plan.pumpType,
    lotQty: rep.plan.lotQty,
    qcDoneTotal: rep.qcSummary.totalInspected,
    qcRequired: rep.plan.qcRequired,
    qaDoneTotal: rep.qaSummary.totalSampled,
    qaRequired: rep.plan.qaRequired,
    status: rep.plan.status,
    createdAt: rep.plan.createdAt,
    qcCompletedAt: null,
    defectsCount: rep.defectBreakdown.length,
    ageDays,
  };
}

/**
 * Sends one or multiple Quality Inspection Reports via Microsoft 365 Graph Mailer,
 * supporting both Combined (Summary + all full reports in 1 file) and Separate
 * (Summary file + individual full report files) modes for Excel (.xlsx) and A4 PDF (.pdf),
 * with strict 25 MB attachment size enforcement.
 */
export async function POST(request: Request) {
  const at = Date.now();
  const guard = await guardApi(request, { page: "reports", returnTo: "/reports" });
  if ("response" in guard) return guard.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiError(400, "ข้อมูลที่ส่งมาไม่ถูกต้อง", { at });
  }

  const parsed = validateSendReportEmailPayload(rawBody);
  if (!parsed.ok) {
    return apiError(422, parsed.message, { at });
  }

  if (!isMailerConfigured()) {
    return apiError(
      503,
      "ระบบส่งอีเมล (Microsoft 365 Graph) ยังไม่ได้ตั้งค่าในเครื่องนี้ — กรุณาติดต่อฝ่าย IT เพื่อตั้งค่า M365_TENANT_ID / CLIENT_ID / CLIENT_SECRET / SENDER_EMAIL",
      { at },
    );
  }

  const { payload } = parsed;
  if (request.headers.get("accept") !== REPORT_EMAIL_STREAM) {
    return sendReportEmail(request, guard.user, at, payload, () => {});
  }

  const encoder = new TextEncoder();
  let disconnected = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      function write(event: ReportEmailEvent) {
        if (!disconnected) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      }
      try {
        const response = await sendReportEmail(request, guard.user, at, payload, (stage) => write({ type: "progress", stage }));
        write({ type: "result", result: await response.json() });
      } catch (error) {
        console.error("[reports] email progress failed", error);
        write({ type: "result", result: { status: "error", message: "ตรวจสอบผลการส่งไม่ได้ กรุณาตรวจประวัติการส่งก่อนลองอีกครั้ง" } });
      } finally {
        if (!disconnected) controller.close();
      }
    },
    cancel() {
      disconnected = true;
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": REPORT_EMAIL_STREAM,
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
      Vary: "Cookie, Accept",
    },
  });
}

async function sendReportEmail(
  request: Request,
  user: SessionUser,
  at: number,
  payload: ValidatedSendReportEmailPayload,
  progress: (stage: ReportEmailStage) => void,
) {
  try {
    progress("prepare");
    const loaded = await Promise.all(payload.planIds.map((id) => payload.showCorrections ? loadInspectionReport(id, true) : loadInspectionReport(id)));
    const rawReports = loaded.filter((item): item is InspectionReportData => item !== null);
    if (rawReports.length === 0) {
      return apiError(404, "ไม่พบรายงานที่เลือกในระบบ", { at });
    }

    if (payload.includePhotos && (payload.attachExcel || payload.attachPdf)) progress("photos");
    const reports =
      payload.includePhotos && (payload.attachExcel || payload.attachPdf)
        ? await optimizeReportsPhotosForAttachments(rawReports)
        : rawReports;

    const originUrl = new URL(request.url).origin;
    const today = new Date().toISOString().slice(0, 10);
    const listItems = reports.map(toListItem);
    const corrections = reports.flatMap((report) => report.qcCorrections ?? []);
    const rawAttachments: Array<{ name: string; contentType: string; buf: Buffer }> = [];

    const pdfAttachments: typeof rawAttachments = [];
    if (payload.attachPdf) {
      progress("pdf");
      const pdfOpts = { includePhotos: payload.includePhotos, originUrl };
      if (reports.length === 1) {
        const rep = reports[0];
        pdfAttachments.push({
          name: safeFilename(`QIR_${rep.plan.planNo}_${rep.plan.modelCode}`, "pdf"),
          contentType: PDF_MIME,
          buf: await buildInspectionReportPdf(rep, pdfOpts),
        });
      } else if (payload.bundleMode === "combined") {
        pdfAttachments.push({
          name: safeFilename(`QA_QC_System_Reports_Combined_${today}`, "pdf"),
          contentType: PDF_MIME,
          buf: await buildCombinedReportsPdf(reports, listItems, pdfOpts),
        });
      } else {
        pdfAttachments.push({
          name: safeFilename(`00_QA_QC_System_Reports_Summary_${today}`, "pdf"),
          contentType: PDF_MIME,
          buf: await buildReportsIndexPdf(listItems, corrections),
        });
        for (const rep of reports) {
          pdfAttachments.push({
            name: safeFilename(`QIR_${rep.plan.planNo}_${rep.plan.modelCode}`, "pdf"),
            contentType: PDF_MIME,
            buf: await buildInspectionReportPdf(rep, pdfOpts),
          });
        }
      }
    }

    if (payload.attachExcel) {
      progress("excel");
      await new Promise<void>((resolve) => setImmediate(resolve));
      const excelOpts = { includePhotos: payload.includePhotos };
      if (reports.length === 1) {
        const rep = reports[0];
        rawAttachments.push({
          name: safeFilename(`QIR_${rep.plan.planNo}_${rep.plan.modelCode}`, "xlsx"),
          contentType: XLSX_MIME,
          buf: buildInspectionReportExcel(rep, excelOpts),
        });
      } else if (payload.bundleMode === "combined") {
        rawAttachments.push({
          name: safeFilename(`QA_QC_System_Reports_Combined_${today}`, "xlsx"),
          contentType: XLSX_MIME,
          buf: buildCombinedReportsExcel(reports, listItems, excelOpts),
        });
      } else {
        rawAttachments.push({
          name: safeFilename(`00_QA_QC_System_Reports_Summary_${today}`, "xlsx"),
          contentType: XLSX_MIME,
          buf: buildReportsIndexExcel(listItems, corrections),
        });
        for (const rep of reports) {
          rawAttachments.push({
            name: safeFilename(`QIR_${rep.plan.planNo}_${rep.plan.modelCode}`, "xlsx"),
            contentType: XLSX_MIME,
            buf: buildInspectionReportExcel(rep, excelOpts),
          });
        }
      }
    }

    rawAttachments.push(...pdfAttachments);
    const totalAttachmentBytes = rawAttachments.reduce((sum, item) => sum + item.buf.length, 0);
    if (totalAttachmentBytes > MAX_EMAIL_ATTACHMENT_BYTES) {
      return apiError(
        422,
        `ขนาดไฟล์แนบรวมเกินกำหนด 25 MB (ปัจจุบัน ${formatAttachmentSize(totalAttachmentBytes)}) กรุณาเลือกไฟล์ส่งใหม่ ลดจำนวนรายการ หรือปิดการแนบรูปภาพใน PDF`,
        { at },
      );
    }

    const attachments: GraphMailAttachment[] = rawAttachments.map((item) => ({
      name: item.name,
      contentType: item.contentType,
      contentBase64: item.buf.toString("base64"),
    }));

    const subject = payload.subject ?? defaultReportEmailSubject(reports);
    const html = buildReportEmailHtml({
      reports,
      senderName: user.fullName || user.employeeCode,
      senderCode: user.employeeCode,
      note: payload.note,
      originUrl,
      attachmentNames: attachments.map((a) => a.name),
    });

    const planNos = reports.map((r) => r.plan.planNo);
    const attachmentNames = attachments.map((a) => a.name);
    const context = auditContext(request.headers);
    const history = { subject, planNos, to: payload.to, cc: payload.cc, attachmentNames };
    progress("send");
    try {
      await sendGraphMail({
        to: payload.to,
        cc: payload.cc,
        subject,
        html,
        attachments,
        saveToSentItems: true,
      });
    } catch (error) {
      await recordReportEmail(user, context, false, history);
      throw error;
    }
    progress("record");
    const historyRecorded = await recordReportEmail(user, context, true, history);

    return apiJson({
      status: "done",
      at,
      sentCount: reports.length,
      recipientCount: payload.to.length + payload.cc.length,
      planNos,
      attachmentNames,
      totalAttachmentBytes,
      historyRecorded,
    });
  } catch (error) {
    if (error instanceof ReportPdfUnavailableError) {
      console.error("[reports] PDF unavailable", error.message);
      return apiError(503, "สร้าง PDF ฉบับเต็มไม่ได้ กรุณาติดต่อฝ่าย IT หรือใช้ปุ่มพิมพ์ / บันทึก PDF จากหน้ารายงาน", { at });
    }
    if (error instanceof Error && error.message.startsWith("M365")) {
      return apiError(502, `ส่งอีเมลผ่าน Microsoft 365 ไม่สำเร็จ: ${error.message}`, { at });
    }
    return dbFailure(error, "send report email", { at });
  }
}
