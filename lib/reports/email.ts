import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import type { InspectionReportData } from "@/lib/reports/types";

export const MAX_EMAIL_PLANS = 20;
export const MAX_EMAIL_RECIPIENTS = 20;
export const MAX_INDIVIDUAL_EXCEL_ATTACHMENTS = 5;
export const MAX_EMAIL_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB limit
export const MAX_EMAIL_SUBJECT_LENGTH = 200;
export const MAX_EMAIL_NOTE_LENGTH = 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type ReportEmailBundleMode = "combined" | "separate";

export type ReportEmailPlanSizeEstimate = {
  planId: number;
  planNo: string;
  defectCount: number;
  unitCount: number;
  photoCount: number;
  photoBytes: number;
};

export type ValidatedSendReportEmailPayload = {
  planIds: number[];
  to: string[];
  cc: string[];
  subject: string | null;
  note: string | null;
  attachExcel: boolean;
  attachPdf: boolean;
  bundleMode: ReportEmailBundleMode;
  includePhotos: boolean;
};

/** Formats byte count as human-readable MB / KB string for real-time UI feedback. */
export function formatAttachmentSize(bytes: number): string {
  if (bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Computes real-time total attachment byte estimate and file count for the currently
 * selected plans and delivery options (`attachExcel`, `attachPdf`, `includePhotos`, `bundleMode`).
 */
export function calculateReportEmailAttachmentBytes(
  estimates: readonly ReportEmailPlanSizeEstimate[],
  opts: {
    attachExcel: boolean;
    attachPdf: boolean;
    includePhotos: boolean;
    bundleMode: ReportEmailBundleMode;
  },
): {
  excelBytes: number;
  pdfBytes: number;
  totalBytes: number;
  fileCount: number;
  exceedsLimit: boolean;
} {
  const count = estimates.length;
  if (count === 0 || (!opts.attachExcel && !opts.attachPdf)) {
    return { excelBytes: 0, pdfBytes: 0, totalBytes: 0, fileCount: 0, exceedsLimit: false };
  }

  let excelBytes = 0;
  let pdfBytes = 0;
  let fileCount = 0;

  if (opts.attachExcel) {
    const excelPhotos = (e: ReportEmailPlanSizeEstimate) =>
      opts.includePhotos ? Math.round(e.photoBytes * 0.98) + e.photoCount * 650 : 0;

    if (count === 1) {
      const e = estimates[0];
      excelBytes = 7_500 + e.defectCount * 380 + e.unitCount * 320 + excelPhotos(e);
      fileCount += 1;
    } else if (opts.bundleMode === "combined") {
      // 1 workbook: summary sheet + sheets per plan (shared ZIP/styles/media overhead)
      excelBytes =
        9_500 +
        count * 2_400 +
        estimates.reduce((sum, e) => sum + e.defectCount * 360 + e.unitCount * 300 + excelPhotos(e), 0);
      fileCount += 1;
    } else {
      // 1 summary workbook + N individual workbooks
      const summaryBytes = 6_500 + count * 280;
      const indivBytes = estimates.reduce(
        (sum, e) => sum + 7_500 + e.defectCount * 380 + e.unitCount * 320 + excelPhotos(e),
        0,
      );
      excelBytes = summaryBytes + indivBytes;
      fileCount += 1 + count;
    }
  }

  if (opts.attachPdf) {
    // Embedded Sarabun/PlexMono woff2 font subset in PDF is ~52 KB per PDF file
    const PDF_FONT_OVERHEAD = 54_000;
    const planContentBytes = (e: ReportEmailPlanSizeEstimate) => {
      const textLayout = 14_000 + e.defectCount * 650 + e.unitCount * 520;
      const photos = opts.includePhotos ? Math.round(e.photoBytes * 1.03) + e.photoCount * 900 : 0;
      return textLayout + photos;
    };

    if (count === 1) {
      pdfBytes = PDF_FONT_OVERHEAD + planContentBytes(estimates[0]);
      fileCount += 1;
    } else if (opts.bundleMode === "combined") {
      // 1 PDF file: fonts embedded once + summary cover page + all plan sections
      const summaryPage = 14_000 + count * 480;
      pdfBytes =
        PDF_FONT_OVERHEAD +
        summaryPage +
        estimates.reduce((sum, e) => sum + planContentBytes(e), 0);
      fileCount += 1;
    } else {
      // 1 summary PDF + N individual PDFs (each carries its own embedded font subset)
      const summaryPdf = PDF_FONT_OVERHEAD + 14_000 + count * 480;
      const indivPdfs = estimates.reduce(
        (sum, e) => sum + PDF_FONT_OVERHEAD + planContentBytes(e),
        0,
      );
      pdfBytes = summaryPdf + indivPdfs;
      fileCount += 1 + count;
    }
  }

  const totalBytes = excelBytes + pdfBytes;
  return {
    excelBytes,
    pdfBytes,
    totalBytes,
    fileCount,
    exceedsLimit: totalBytes > MAX_EMAIL_ATTACHMENT_BYTES,
  };
}

/** Splits comma / semicolon / space / newline separated email addresses, validates and deduplicates. */
export function parseEmailRecipients(
  raw: unknown,
): { ok: true; emails: string[] } | { ok: false; invalid: string } {
  const pieces: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        pieces.push(...item.split(/[\s,;]+/));
      }
    }
  } else if (typeof raw === "string") {
    pieces.push(...raw.split(/[\s,;]+/));
  }

  const seen = new Set<string>();
  const emails: string[] = [];
  for (const piece of pieces) {
    const cleaned = piece.trim().toLowerCase();
    if (!cleaned) continue;
    if (!EMAIL_RE.test(cleaned) || cleaned.length > 254) {
      return { ok: false, invalid: piece.trim() };
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      emails.push(cleaned);
    }
  }
  return { ok: true, emails };
}

export function validateSendReportEmailPayload(
  body: unknown,
): { ok: true; payload: ValidatedSendReportEmailPayload } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "รูปแบบคำขอส่งอีเมลไม่ถูกต้อง" };
  }
  const rec = body as Record<string, unknown>;

  if (!Array.isArray(rec.planIds) || rec.planIds.length === 0) {
    return { ok: false, message: "กรุณาเลือกรายงานอย่างน้อย 1 รายการ" };
  }
  const planIdSet = new Set<number>();
  for (const item of rec.planIds) {
    const id = typeof item === "number" ? item : Number(item);
    if (!Number.isInteger(id) || id < 1) {
      return { ok: false, message: "รหัสแผนรายงานไม่ถูกต้อง" };
    }
    planIdSet.add(id);
  }
  if (planIdSet.size > MAX_EMAIL_PLANS) {
    return { ok: false, message: `เลือกส่งได้สูงสุดครั้งละ ${MAX_EMAIL_PLANS} รายงาน` };
  }

  const parsedTo = parseEmailRecipients(rec.to);
  if (!parsedTo.ok) {
    return { ok: false, message: `รูปแบบอีเมลผู้รับไม่ถูกต้อง: ${parsedTo.invalid}` };
  }
  if (parsedTo.emails.length === 0) {
    return { ok: false, message: "กรุณาระบุอีเมลผู้รับอย่างน้อย 1 รายการ" };
  }
  if (parsedTo.emails.length > MAX_EMAIL_RECIPIENTS) {
    return { ok: false, message: `ระบุอีเมลผู้รับได้สูงสุด ${MAX_EMAIL_RECIPIENTS} รายการ` };
  }

  const parsedCc = parseEmailRecipients(rec.cc ?? []);
  if (!parsedCc.ok) {
    return { ok: false, message: `รูปแบบอีเมลสำเนา (CC) ไม่ถูกต้อง: ${parsedCc.invalid}` };
  }
  if (parsedCc.emails.length > MAX_EMAIL_RECIPIENTS) {
    return { ok: false, message: `ระบุอีเมลสำเนา (CC) ได้สูงสุด ${MAX_EMAIL_RECIPIENTS} รายการ` };
  }

  let subject: string | null = null;
  if (typeof rec.subject === "string" && rec.subject.trim()) {
    const trimmed = rec.subject.trim();
    if (trimmed.length > MAX_EMAIL_SUBJECT_LENGTH) {
      return { ok: false, message: `หัวข้ออีเมลต้องไม่เกิน ${MAX_EMAIL_SUBJECT_LENGTH} ตัวอักษร` };
    }
    subject = trimmed;
  }

  let note: string | null = null;
  if (typeof rec.note === "string" && rec.note.trim()) {
    const trimmed = rec.note.trim();
    if (trimmed.length > MAX_EMAIL_NOTE_LENGTH) {
      return { ok: false, message: `ข้อความเพิ่มเติมต้องไม่เกิน ${MAX_EMAIL_NOTE_LENGTH} ตัวอักษร` };
    }
    note = trimmed;
  }

  const attachExcel = rec.attachExcel !== false;
  const attachPdf = rec.attachPdf === true;
  const bundleMode: ReportEmailBundleMode = rec.bundleMode === "separate" ? "separate" : "combined";
  const includePhotos = rec.includePhotos !== false;

  return {
    ok: true,
    payload: {
      planIds: Array.from(planIdSet),
      to: parsedTo.emails,
      cc: parsedCc.emails,
      subject,
      note,
      attachExcel,
      attachPdf,
      bundleMode,
      includePhotos,
    },
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function defaultReportEmailSubject(reports: readonly InspectionReportData[]): string {
  if (reports.length === 1) {
    const p = reports[0].plan;
    return `[QA & QC System] รายงานผลตรวจสอบคุณภาพ ${p.planNo} · ${p.modelCode} (${p.docType} ${p.docNo})`;
  }
  return `[QA & QC System] สรุปรายงานผลตรวจสอบคุณภาพ (${reports.length} รายการ)`;
}

export function buildReportEmailHtml(params: {
  reports: readonly InspectionReportData[];
  senderName: string;
  senderCode: string;
  note: string | null;
  originUrl: string;
  attachmentNames: readonly string[];
}): string {
  const safeSender = escapeHtml(params.senderName || params.senderCode);
  const safeNote = params.note ? escapeHtml(params.note).replace(/\n/g, "<br/>") : null;
  const sentAt = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());

  const rowsHtml = params.reports
    .map((rep) => {
      const p = rep.plan;
      const reportUrl = `${params.originUrl.replace(/\/$/, "")}/plans/${p.id}/report`;
      const defectCount = rep.defectBreakdown.length;
      const statusText = planStatusLabel(p.status as PlanStatus);
      return `
        <tr>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; font-family: ui-monospace, monospace; font-weight: 700;">
            <a href="${escapeHtml(reportUrl)}" style="color: #c2410c; text-decoration: none;">${escapeHtml(p.planNo)}</a>
          </td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb;">
            <div style="font-weight: 600; color: #111827;">${escapeHtml(p.modelCode)}</div>
            <div style="font-size: 12px; color: #6b7280;">${escapeHtml(p.docType)} ${escapeHtml(p.docNo)} · ${escapeHtml(p.vendorName ?? "ในประเทศ")}</div>
          </td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: center; font-family: ui-monospace, monospace;">${p.lotQty}</td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: center; font-family: ui-monospace, monospace;">
            QC ${rep.qcSummary.totalInspected}/${p.qcRequired}<br/>
            <span style="color: #0e7490;">QA ${rep.qaSummary.totalSampled}/${p.qaRequired}</span>
          </td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: center; font-weight: 600; color: ${defectCount > 0 ? "#b45309" : "#15803d"};">
            ${defectCount} อาการ
          </td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: center;">
            <span style="display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; background: ${p.status === "COMPLETED" ? "#dcfce7" : "#fef3c7"}; color: ${p.status === "COMPLETED" ? "#166534" : "#92400e"};">
              ${escapeHtml(statusText)}
            </span>
          </td>
          <td style="padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: right;">
            <a href="${escapeHtml(reportUrl)}" style="display: inline-block; padding: 6px 12px; border-radius: 8px; background: #ea580c; color: #ffffff; font-size: 12px; font-weight: 600; text-decoration: none;">เปิดรายงาน</a>
          </td>
        </tr>
      `.trim();
    })
    .join("\n");

  const attachmentsHtml =
    params.attachmentNames.length > 0
      ? `
        <div style="margin-top: 16px; padding: 12px 16px; border-radius: 10px; background: #f0fdf4; border: 1px solid #bbf7d0; font-size: 12px; color: #166534;">
          <strong>ไฟล์แนบมากับอีเมลนี้ (${params.attachmentNames.length} ไฟล์):</strong>
          ${params.attachmentNames.map((n) => `<span style="font-family: ui-monospace, monospace; margin-left: 6px;">${escapeHtml(n)}</span>`).join(", ")}
        </div>
      `
      : "";

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Sarabun', sans-serif; max-width: 760px; margin: 0 auto; padding: 24px; color: #111827; background-color: #f6f3ec;">
      <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px;">
        <p style="margin: 0 0 6px; font-size: 12px; font-weight: 700; color: #c2410c; letter-spacing: 0.04em;">
          TIRAWAT AIR COMPRESSORS · QA &amp; QC SYSTEM QUALITY REPORT
        </p>
        <h2 style="margin: 0 0 8px; font-size: 20px; color: #1f3a2e;">
          รายงานผลการตรวจสอบคุณภาพ (${params.reports.length} รายการ)
        </h2>
        <p style="margin: 0 0 16px; font-size: 13px; color: #4b5563;">
          ส่งโดย <strong>${safeSender}</strong> (${escapeHtml(params.senderCode)}) · เมื่อ ${escapeHtml(sentAt)}
        </p>

        ${
          safeNote
            ? `<div style="margin: 0 0 18px; padding: 14px 16px; border-radius: 10px; background: #fff7ed; border: 1px solid #fed7aa; font-size: 13px; line-height: 1.6; color: #7c2d12;">${safeNote}</div>`
            : ""
        }

        <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
          <thead>
            <tr style="background: #1f3a2e; color: #ffffff; text-align: left;">
              <th style="padding: 10px 12px;">เลขที่แผน</th>
              <th style="padding: 10px 12px;">รุ่น / เอกสาร</th>
              <th style="padding: 10px 12px; text-align: center;">ล็อต</th>
              <th style="padding: 10px 12px; text-align: center;">QC / QA</th>
              <th style="padding: 10px 12px; text-align: center;">Defect</th>
              <th style="padding: 10px 12px; text-align: center;">สถานะ</th>
              <th style="padding: 10px 12px; text-align: right;">ลิงก์</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        ${attachmentsHtml}

        <p style="margin: 20px 0 0; font-size: 12px; color: #6b7280; border-top: 1px solid #f3f4f6; padding-top: 14px;">
          อีเมลนี้ส่งอัตโนมัติจากระบบ QA &amp; QC System — สามารถกดปุ่ม "เปิดรายงาน" เพื่อดูรูปหลักฐานและพิมพ์เอกสาร PDF (A4) ในระบบได้ทันที
        </p>
      </div>
    </div>
  `.trim();
}
