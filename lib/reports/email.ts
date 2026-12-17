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
  showCorrections: boolean;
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
      showCorrections: rec.showCorrections === true,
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

  const reportCards = params.reports.map(({ plan, qcSummary, qaSummary, defectBreakdown, inspectedUnits, qcCorrections }) => {
    const reportUrl = escapeHtml(`${params.originUrl.replace(/\/$/, "")}/plans/${plan.id}/report${qcCorrections ? "?showCorrections=1" : ""}`);
    const statusColor = plan.status === "COMPLETED" ? "#1e6b47" : "#78350f";
    const adminEditingUnits = (inspectedUnits ?? []).filter((u) => u.adminStatus?.phase === "EDITING");
    const adminReworkUnits = (inspectedUnits ?? []).filter((u) => u.adminStatus?.phase === "REWORK_PENDING");
    const adminCompletedUnits = (inspectedUnits ?? []).filter((u) => u.adminStatus?.phase === "REWORK_COMPLETED");
    const adminAdjustedUnits = (inspectedUnits ?? []).filter((u) => u.adminStatus?.phase === "ADJUSTED");

    const adminCalloutHtml =
      adminEditingUnits.length > 0 ||
      adminReworkUnits.length > 0 ||
      adminCompletedUnits.length > 0 ||
      adminAdjustedUnits.length > 0
        ? `<div style="margin:0 0 12px;padding:10px 12px;background:#fff3e0;border:1px solid #e6a23c;border-radius:6px;font-size:12.5px;line-height:1.5;color:#5c2d0c;">
            ${
              adminEditingUnits.length > 0
                ? `<div><strong>กำลังแก้ไขโดย Admin:</strong> ${escapeHtml(adminEditingUnits.map((u) => u.serialPump).join(", "))}</div>`
                : ""
            }
            ${
              adminReworkUnits.length > 0
                ? `<div><strong>รอตรวจซ้ำ Rework (คำสั่ง Admin):</strong> ${escapeHtml(adminReworkUnits.map((u) => `${u.serialPump}${u.adminStatus?.assignedInspectorName ? ` → ${u.adminStatus.assignedInspectorName}` : ""}${u.adminStatus?.reason ? ` (${u.adminStatus.reason})` : ""}`).join(", "))}</div>`
                : ""
            }
            ${
              adminCompletedUnits.length > 0 && adminEditingUnits.length === 0 && adminReworkUnits.length === 0
                ? `<div style="color:#1e6b47;"><strong>ตรวจซ้ำแล้ว · คำสั่ง Admin:</strong> ${escapeHtml(adminCompletedUnits.map((u) => u.serialPump).join(", "))}</div>`
                : ""
            }
            ${
              adminAdjustedUnits.length > 0
                ? `<div style="color:#263c2e;"><strong>แก้ไขผลโดย Admin:</strong> ${escapeHtml(adminAdjustedUnits.map((u) => u.serialPump).join(", "))}</div>`
                : ""
            }
          </div>`
        : "";

    return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fff9ed" style="border:1px solid #d5d5c5;border-radius:8px;">
        <tr>
          <td style="padding:16px 18px 12px;">
            <p style="margin:0 0 4px;font-size:13px;color:#53624c;">เลขที่แผน <strong>${escapeHtml(plan.planNo)}</strong></p>
            <p style="margin:0 0 4px;font-size:20px;line-height:1.35;font-weight:700;color:#263c2e;overflow-wrap:anywhere;">${escapeHtml(plan.modelCode)}</p>
            <p style="margin:0;font-size:13px;line-height:1.5;color:#53624c;overflow-wrap:anywhere;">
              ${escapeHtml(plan.docType)} ${escapeHtml(plan.docNo)}<br>${escapeHtml(plan.vendorName ?? "ในประเทศ")}
            </p>
          </td>
        </tr>
        <tr>
          <td bgcolor="#f8f2e6" style="padding:12px 18px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;line-height:1.5;">
              <tr>
                <td width="50%" valign="top" style="padding:0 8px 4px 0;color:#53624c;">ขนาดล็อต <strong style="color:#263c2e;">${plan.lotQty} เครื่อง</strong></td>
                <td width="50%" valign="top" style="padding:0 0 4px;color:#53624c;">ข้อบกพร่อง <strong style="color:#263c2e;">${defectBreakdown.length} อาการ</strong></td>
              </tr>
              <tr>
                <td valign="top" style="padding-right:8px;color:#53624c;">ตรวจ QC <strong style="color:#263c2e;">${qcSummary.totalInspected}/${plan.qcRequired}</strong></td>
                <td valign="top" style="color:#53624c;">สุ่ม QA <strong style="color:#263c2e;">${qaSummary.totalSampled}/${plan.qaRequired}</strong></td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:14px 18px 16px;">
            <p style="margin:0 0 10px;font-size:13px;line-height:1.45;color:#53624c;">สถานะ <strong style="color:${statusColor};">${escapeHtml(planStatusLabel(plan.status as PlanStatus))}</strong></p>
            ${adminCalloutHtml}
            ${qcCorrections?.length ? `<div style="margin-bottom:12px;color:#263c2e;">
              <strong>ประวัติการแก้ไขผลตรวจและคำสั่ง Admin</strong>
              <ul>${qcCorrections.map((row) => `<li>${escapeHtml(row.serialPump)} · ${escapeHtml(row.itemTitle)}${row.decisionLabel ? ` [${escapeHtml(row.decisionLabel)}]` : ""}${row.assignedInspectorName ? ` → มอบหมาย ${escapeHtml(row.assignedInspectorName)}` : ""}
                · ${escapeHtml(row.actor)} · ${escapeHtml(new Intl.DateTimeFormat("th-TH", {
                  timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short",
                }).format(new Date(row.at)))}: ${escapeHtml(row.reason)}</li>`).join("")}</ul>
              </div>` : ""}
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr><td align="center" bgcolor="#a34922" style="border-radius:5px;mso-padding-alt:11px 18px;">
                <a href="${reportUrl}" style="display:inline-block;padding:11px 18px;mso-padding-alt:0;border-radius:5px;background-color:#a34922;color:#fff9ed;font-size:14px;line-height:20px;font-weight:700;text-decoration:none;">เปิดรายงาน</a>
              </td></tr>
            </table>
          </td>
        </tr>
      </table>`;
  });

  const attachments = params.attachmentNames.map((name) =>
    `<div style="margin-top:5px;font-size:13px;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(name)}</div>`,
  ).join("");

  // QCheck sand colors are inlined because mail clients cannot load the app theme.
  return `
    <div lang="th" style="font-family:'Segoe UI',Tahoma,Arial,sans-serif;font-size:14px;line-height:1.5;color:#263c2e;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f1ebdf">
        <tr><td align="center" style="padding:16px 10px;">
          <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left;">
            <tr><td bgcolor="#263c2e" style="padding:18px 20px;color:#fff9ed;border-radius:8px 8px 0 0;">
              <p style="margin:0 0 6px;color:#e6ddce;font-size:12px;font-weight:700;">TIRAWAT AIR COMPRESSORS · QA &amp; QC SYSTEM</p>
              <h1 style="margin:0;font-size:22px;line-height:1.4;font-weight:700;color:#fff9ed;">รายงานผลการตรวจสอบคุณภาพ</h1>
            </td></tr>
            <tr><td bgcolor="#fff9ed" style="padding:16px 16px 6px;border:1px solid #d5d5c5;border-top:0;">
              <p style="margin:0 0 12px;font-size:14px;color:#53624c;">
                <strong style="color:#263c2e;">${params.reports.length} รายการ</strong><br>
                ส่งโดย ${safeSender} (${escapeHtml(params.senderCode)}) · ${escapeHtml(sentAt)}
              </p>
              ${safeNote ? `<div style="margin:0 0 14px;padding:12px 14px;background:#f8f2e6;border-left:3px solid #a34922;font-size:14px;line-height:1.55;"><strong>ข้อความจากผู้ส่ง</strong><br>${safeNote}</div>` : ""}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                ${reportCards.map((card) => `<tr><td style="padding-bottom:12px;">${card}</td></tr>`).join("")}
              </table>
              ${attachments ? `<div style="margin:2px 0 12px;padding:12px 14px;background:#f8f2e6;border:1px solid #d5d5c5;border-radius:6px;color:#53624c;">
                <strong style="color:#263c2e;">ไฟล์แนบ (${params.attachmentNames.length} ไฟล์)</strong>${attachments}
              </div>` : ""}
            </td></tr>
            <tr><td style="padding:12px 6px 0;font-size:12px;line-height:1.5;color:#53624c;">
              ส่งอัตโนมัติจาก QA &amp; QC System
            </td></tr>
          </table>
          <!--[if mso]></td></tr></table><![endif]-->
        </td></tr>
      </table>
    </div>
  `.trim();
}
