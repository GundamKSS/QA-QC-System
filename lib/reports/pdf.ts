import type { ReportQcCorrection } from "@/lib/reports/types";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import { formatSeverityLabel, getReportSlaState, REPORT_SLA_DAYS } from "@/lib/reports/metrics";
import type {
  InspectionReportData,
  ReportPhoto,
  ReportsListItem,
  ReportUnitItem,
  ReportUnitPhoto,
} from "@/lib/reports/types";

function getRuntimeFs() {
  return process.getBuiltinModule("node:fs");
}

function getRuntimeFsp() {
  return process.getBuiltinModule("node:fs/promises");
}

function getRuntimeChildProcess() {
  return process.getBuiltinModule("node:child_process");
}

export type PdfBuildOptions = {
  /** Whether to embed Section 5 photographic evidence in the PDF (default: true). */
  includePhotos?: boolean;
  /** Optional base URL to resolve relative photo URIs if not already `data:` URIs. */
  originUrl?: string;
};

export class ReportPdfUnavailableError extends Error {}

// ─── Font Embedding (Sarabun) ────────────────────────────────────────────────

let cachedFontFaceCss: string | null = null;

function loadEmbeddedFontFaceCss(): string {
  if (cachedFontFaceCss !== null) return cachedFontFaceCss;

  try {
    const fonts = [
      [400, readFileSync(path.join(process.cwd(), "app/fonts/sarabun-400.woff2"))],
      [500, readFileSync(path.join(process.cwd(), "app/fonts/sarabun-500.woff2"))],
      [600, readFileSync(path.join(process.cwd(), "app/fonts/sarabun-600.woff2"))],
      [700, readFileSync(path.join(process.cwd(), "app/fonts/sarabun-700.woff2"))],
    ] as const;
    cachedFontFaceCss = fonts.map(([weight, font]) => `
        @font-face {
          font-family: 'Sarabun';
          src: url('data:font/woff2;base64,${font.toString("base64")}') format('woff2');
          font-weight: ${weight};
          font-style: normal;
        }
      `).join("\n");
    return cachedFontFaceCss;
  } catch (cause) {
    throw new ReportPdfUnavailableError("Cannot load Sarabun fonts for the report PDF", { cause });
  }
}

// ─── HTML Helpers (Matching Official A4 Print Document FM-QA-S15 Rev.02) ─────

function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatThaiDateShort(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatThaiDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok" });
}

function formatCostCell(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return value.toLocaleString("th-TH", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function formatStageLabel(role?: "QC" | "QA", roundNo?: number): string {
  const r = roundNo ?? 1;
  if (role === "QA") {
    return r > 1 ? `QA สุ่มตรวจซ้ำ (รอบ #${r})` : "QA สุ่มตรวจ AQL (#1)";
  }
  return r > 1 ? `QC ตรวจซ้ำ Rework (รอบ #${r})` : "QC ตรวจรับรอบแรก (#1)";
}

function formatTopicHeader(itemSeq?: number | null, topicCode?: string | null, itemTitle?: string | null): string {
  const prefix = itemSeq != null ? `ข้อที่ ${itemSeq}` : topicCode ? `หัวข้อ ${topicCode}` : "หัวข้อการตรวจ";
  return itemTitle ? `${prefix}: ${itemTitle}` : prefix;
}

function resolveImageUri(uri: string, originUrl?: string): string {
  const trimmed = uri.trim();
  if (trimmed.startsWith("data:") || /^https?:\/\//i.test(trimmed)) return trimmed;
  if (originUrl && trimmed.startsWith("/")) {
    return `${originUrl.replace(/\/$/, "")}${trimmed}`;
  }
  return trimmed;
}

function unitPhotoToReportPhoto(photo: ReportUnitPhoto): ReportPhoto {
  return {
    id: photo.id,
    unitId: photo.unitId,
    kind: "PHOTO",
    role: photo.role,
    roundNo: photo.roundNo,
    cycleNo: photo.cycleNo,
    modelCode: photo.modelCode,
    serialPump: photo.serialPump,
    serialMotor: photo.serialMotor ?? undefined,
    defectName: photo.caption,
    part: photo.slot,
    isUnitPhoto: true,
    photoSlot: photo.slot,
    uri: photo.uri,
    mime: photo.mime,
    capturedAt: photo.capturedAt,
    inspectorName: photo.inspectorName,
  };
}

function getMediaForUnit(unit: ReportUnitItem, defectPhotos: ReportPhoto[], unitPhotosAsReport: ReportPhoto[]): ReportPhoto[] {
  const matchFn = (m: ReportPhoto) =>
    (m.unitId && m.unitId === unit.id) ||
    (m.serialPump === unit.serialPump && (m.role ?? "QC") === unit.role && (m.roundNo ?? 1) === unit.roundNo);
  return [...defectPhotos.filter(matchFn), ...unitPhotosAsReport.filter(matchFn)];
}

function formatMediaCountText(items: ReportPhoto[]): string {
  if (items.length === 0) return "-";
  const pCount = items.filter((i) => (i.kind ?? "PHOTO") === "PHOTO").length;
  const vCount = items.filter((i) => i.kind === "VIDEO").length;
  const parts: string[] = [];
  if (pCount > 0) parts.push(`ภาพถ่าย ${pCount} ไฟล์`);
  if (vCount > 0) parts.push(`วิดีโอ ${vCount} ไฟล์`);
  return parts.join(", ");
}

function officialA4Stylesheet(): string {
  return `
    ${loadEmbeddedFontFaceCss()}
    @page {
      size: A4 portrait;
      margin: 10mm 11mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Sarabun', 'TH Sarabun New', sans-serif;
      font-size: 12px;
      line-height: 1.45;
    }
    .mono {
      font-variant-numeric: tabular-nums;
    }
    .doc-page {
      width: 100%;
    }
    .page-break {
      break-before: page;
      page-break-before: always;
    }
    .avoid-break {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
    }
    .brand-tag {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      border: 1px solid #0f172a;
      padding: 1px 7px;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.1em;
    }
    .brand-en {
      font-size: 10.5px;
      font-weight: 600;
      color: #475569;
      letter-spacing: 0.05em;
      margin-left: 6px;
    }
    .company-th {
      margin: 4px 0 2px;
      font-size: 16px;
      font-weight: 700;
      color: #020617;
    }
    .report-title {
      margin: 0;
      font-size: 13.5px;
      font-weight: 700;
      color: #1e293b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    .iso-box {
      width: auto;
      flex-shrink: 0;
      border: 1px solid #1e293b;
      font-size: 9.5px;
    }
    .iso-box td {
      border: 1px solid #94a3b8;
      padding: 3px 8px;
      white-space: nowrap;
    }
    .iso-box .lbl {
      background: #f1f5f9;
      font-weight: 600;
      color: #334155;
    }
    .sec {
      margin-top: 12px;
    }
    .sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 5px;
    }
    .sec-title {
      margin: 0;
      border-left: 3.5px solid #0f172a;
      padding-left: 7px;
      font-size: 11.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .sec-sub {
      font-size: 9.5px;
      color: #475569;
      font-weight: 600;
    }
    .tbl th, .tbl td {
      border: 1px solid #94a3b8;
      padding: 4px 6px;
      vertical-align: middle;
    }
    .tbl th {
      background: #f1f5f9;
      color: #1e293b;
      font-weight: 700;
    }
    .tbl-xs th, .tbl-xs td {
      font-size: 9.2px;
      padding: 3.5px 5px;
    }
    .bg-amber-head { background: #fef3c7 !important; color: #0f172a !important; }
    .bg-amber-sub { background: #fffbeb !important; color: #334155 !important; }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .text-left { text-align: left; }
    .font-bold { font-weight: 700; }
    .font-semibold { font-weight: 600; }
    .text-emerald { color: #065f46; }
    .text-amber { color: #92400e; }
    .text-red { color: #991b1b; }
    .text-muted { color: #475569; }
    .empty-box {
      border: 1px solid #94a3b8;
      background: #f8fafc;
      padding: 9px 12px;
      text-align: center;
      font-size: 11px;
      font-weight: 600;
      color: #334155;
    }
    .photo-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .photo-card {
      border: 1px solid #64748b;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .photo-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #94a3b8;
      background: #f1f5f9;
      padding: 3.5px 8px;
      font-size: 9.5px;
    }
    .photo-stage {
      height: 155px;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f8fafc;
      border-bottom: 1px solid #cbd5e1;
      padding: 4px;
      overflow: hidden;
    }
    .photo-stage img {
      max-width: 100%;
      max-height: 145px;
      object-fit: contain;
    }
    .photo-meta td, .photo-meta th {
      font-size: 9.2px;
      padding: 3px 6px;
      border-bottom: 1px solid #cbd5e1;
    }
    .photo-meta tr:last-child td, .photo-meta tr:last-child th {
      border-bottom: none;
    }
    .photo-meta th {
      width: 30%;
      background: #f8fafc;
      text-align: left;
      color: #334155;
      font-weight: 600;
    }
    .video-box {
      margin-top: 10px;
      border: 1px solid #475569;
      background: #f8fafc;
      padding: 8px 10px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sig-grid {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 10px;
    }
    .sig-card {
      border: 1px solid #64748b;
      background: #ffffff;
      padding: 8px 10px;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sig-title {
      margin: 0;
      padding-bottom: 5px;
      border-bottom: 1px solid #cbd5e1;
      font-size: 10.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .sig-body {
      min-height: 46px;
      margin: 8px 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .sig-badge {
      display: inline-block;
      border: 1px solid #047857;
      background: #ecfdf5;
      color: #064e3b;
      padding: 1px 7px;
      font-size: 8.5px;
      font-weight: 700;
      letter-spacing: 0.05em;
    }
    .sig-pending {
      width: 82%;
      border-bottom: 1px dashed #94a3b8;
      padding-top: 14px;
      font-size: 9.5px;
      color: #64748b;
    }
    .sig-foot {
      border-top: 1px solid #cbd5e1;
      padding-top: 5px;
      font-size: 9.2px;
      color: #334155;
    }
    .sig-foot p {
      margin: 1px 0;
    }
    .doc-footer {
      margin-top: 14px;
      padding-top: 6px;
      border-top: 2px solid #0f172a;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 9px;
      color: #475569;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-top: 10px;
    }
    .kpi-card {
      border: 1px solid #94a3b8;
      background: #f8fafc;
      padding: 8px 10px;
    }
    .kpi-label {
      font-size: 9.5px;
      font-weight: 600;
      color: #475569;
    }
    .kpi-val {
      font-size: 16px;
      font-weight: 700;
      color: #0f172a;
      margin: 2px 0;
    }
    .kpi-sub {
      font-size: 9px;
      color: #64748b;
    }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 3px;
      font-size: 8.8px;
      font-weight: 700;
      border: 1px solid transparent;
    }
    .badge-green { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
    .badge-red { background: #fef2f2; color: #991b1b; border-color: #fecaca; }
    .badge-amber { background: #fffbeb; color: #92400e; border-color: #fde68a; }
    .badge-slate { background: #f1f5f9; color: #334155; border-color: #cbd5e1; }
  `;
}

/**
 * Renders the exact 6-section Official A4 Print Certificate HTML (`FM-QA-S15 Rev.02`) for a single plan.
 */
function correctionHistoryHtml(entries: readonly ReportQcCorrection[] = []): string {
  if (!entries.length) return "";
  return `<section class="sec"><div class="sec-head"><h3 class="sec-title">ประวัติการแก้ไขผลตรวจและคำสั่ง Admin</h3></div>
    <table class="tbl tbl-xs"><thead><tr><th>แผน / Serial / รอบ</th><th>หัวข้อตรวจ / การตัดสินใจ</th><th>ผู้แก้ไข / วันที่แก้ไข</th><th>เหตุผล</th></tr></thead>
    <tbody>${entries.map((row) => `<tr>
      <td class="mono font-semibold">${escapeHtml(row.planNo)} / ${escapeHtml(row.serialPump)} / #${row.roundNo}</td>
      <td>${escapeHtml(row.itemTitle)}${row.decisionLabel ? ` <span class="badge badge-amber">${escapeHtml(row.decisionLabel)}</span>` : ""}</td>
      <td>${escapeHtml(row.actor)} · ${escapeHtml(formatThaiDateTime(row.at))}</td>
      <td style="overflow-wrap:anywhere;white-space:pre-wrap">${escapeHtml(row.reason)}</td></tr>`).join("")}</tbody></table>
    </section>`;
}

export function renderInspectionReportA4BodyHtml(
  report: InspectionReportData,
  options: PdfBuildOptions = {},
): string {
  const { plan, qcSummary, qaSummary, defectBreakdown, inspectedUnits, defectPhotos, unitPhotos = [], approvals } = report;
  const includePhotos = options.includePhotos !== false;
  const docNoLabel = plan.docType === "PO" ? "PO No." : "INVOICE No.";
  const lotQtyLabel = plan.docType === "PO" ? "จำนวนตาม PO" : "จำนวนตาม INVOICE";
  const vendorLabel =
    plan.vendorName ?? (plan.department ? `ผลิตเอง แผนก ${plan.department}` : "ภายในประเทศ (Domestic)");

  const printPhotosOnly = defectPhotos.filter((m) => (m.kind ?? "PHOTO") === "PHOTO");
  const printVideosOnly = defectPhotos.filter((m) => m.kind === "VIDEO");
  const unitPhotosAsReport = unitPhotos.map(unitPhotoToReportPhoto);
  const uniqueUnitPhotoMachines = new Set(unitPhotos.map((p) => p.unitId)).size;
  const printedAt = formatThaiDateTime(new Date().toISOString());

  let totalMat = 0;
  let totalParts = 0;
  let totalLabor = 0;
  for (const d of defectBreakdown) {
    totalMat += d.materialCost ?? 0;
    totalParts += d.partsCost ?? 0;
    totalLabor += d.laborCost ?? 0;
  }
  const hasAnyCost = totalMat + totalParts + totalLabor > 0;

  const defectTableHtml =
    defectBreakdown.length > 0
      ? `
        <table class="tbl tbl-xs">
          <thead>
            <tr>
              <th rowspan="2" class="text-center" style="width: 26px;">No.</th>
              <th colspan="2" class="text-center">ปัญหาที่พบ : QC สุ่มตรวจ</th>
              <th rowspan="2" class="text-center" style="width: 38px;">จำนวน</th>
              <th rowspan="2" class="text-center" style="width: 52px;">อัตราการเกิดปัญหา</th>
              <th rowspan="2" class="text-center" style="width: 56px;">Severity Levels</th>
              <th rowspan="2" class="text-center" style="width: 54px;">จำนวนที่คาดว่าจะเกิด</th>
              <th colspan="5" class="text-center bg-amber-head">สรุปผล</th>
            </tr>
            <tr>
              <th class="text-left">ภาษาไทย</th>
              <th class="text-left" style="width: 95px;">English</th>
              <th class="text-center bg-amber-sub">วิธีแก้ไข</th>
              <th class="text-center bg-amber-sub">คำแนะนำ</th>
              <th class="text-center bg-amber-sub" style="width: 48px;">ค่าวัสดุที่ใช้</th>
              <th class="text-center bg-amber-sub" style="width: 52px;">ค่าอะไหล่ Rework</th>
              <th class="text-center bg-amber-sub" style="width: 52px;">ค่าแรง Rework</th>
            </tr>
          </thead>
          <tbody>
            ${defectBreakdown
              .map(
                (item, idx) => `
              <tr class="avoid-break">
                <td class="text-center mono">${idx + 1}</td>
                <td class="font-semibold">${escapeHtml(item.defectCode)} · ${escapeHtml(item.defectName)}</td>
                <td class="text-muted">${escapeHtml(item.defectNameEn ?? "-")}</td>
                <td class="text-center mono font-bold">${item.affectedUnitsCount}</td>
                <td class="text-center mono font-semibold">${item.occurrenceRatePercent}%</td>
                <td class="text-center font-semibold ${item.severity === "CRITICAL" ? "text-red" : ""}">${escapeHtml(formatSeverityLabel(item.severity))}</td>
                <td class="text-center mono font-bold">${item.expectedLotCount.toLocaleString("th-TH")}</td>
                <td>${escapeHtml(item.fixMethod ?? "-")}</td>
                <td>${escapeHtml(item.recommendation ?? "-")}</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(item.materialCost))}</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(item.partsCost))}</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(item.laborCost))}</td>
              </tr>
            `,
              )
              .join("")}
            ${
              hasAnyCost
                ? `
              <tr class="avoid-break bg-amber-sub font-bold">
                <td colspan="9" class="text-right">รวมค่าใช้จ่าย Rework (วัสดุ + อะไหล่ + ค่าแรง = ${(totalMat + totalParts + totalLabor).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท)</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(totalMat))}</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(totalParts))}</td>
                <td class="text-right mono">${escapeHtml(formatCostCell(totalLabor))}</td>
              </tr>
            `
                : ""
            }
          </tbody>
        </table>
      `
      : `<div class="empty-box">✓ ไม่พบข้อบกพร่องหรือรายการไม่ผ่านเกณฑ์ในล็อตการตรวจสอบนี้</div>`;

  const unitsTableHtml =
    inspectedUnits.length > 0
      ? `
        <table class="tbl tbl-xs">
          <thead>
            <tr>
              <th class="text-center" style="width: 28px;">ลำดับ</th>
              <th class="text-left">Serial ปั๊ม</th>
              <th class="text-left">Serial มอเตอร์</th>
              <th class="text-center" style="width: 34px;">ฝ่าย</th>
              <th class="text-center" style="width: 66px;">รอบการตรวจ</th>
              <th class="text-center" style="width: 58px;">ผลการตรวจ</th>
              <th class="text-left">อาการบกพร่องที่พบ</th>
              <th class="text-left">วิธีแก้ไข (Rework)</th>
              <th class="text-left" style="width: 68px;">หลักฐานแนบ</th>
              <th class="text-left" style="width: 78px;">ผู้ตรวจสอบ</th>
              <th class="text-left" style="width: 82px;">วัน-เวลาที่บันทึก</th>
            </tr>
          </thead>
          <tbody>
            ${inspectedUnits
              .map((unit, idx) => {
                const unitMedia = getMediaForUnit(unit, defectPhotos, unitPhotosAsReport);
                const resultText = unit.result === "PASS" ? "PASS" : unit.failureDecision ?? "FAIL";
                const resultClass = unit.result === "PASS" ? "text-emerald" : "text-red";
                const adminBadgeClass =
                  unit.adminStatus?.phase === "EDITING"
                    ? "badge-amber"
                    : unit.adminStatus?.phase === "REWORK_PENDING"
                      ? "badge-red"
                      : unit.adminStatus?.phase === "REWORK_COMPLETED"
                        ? "badge-green"
                        : "badge-slate";
                const reworkCellText =
                  unit.adminStatus?.phase === "REWORK_PENDING" && unit.adminStatus.reason
                    ? unit.fixNotes
                      ? `${unit.fixNotes} (คำสั่ง Admin: ${unit.adminStatus.reason})`
                      : `คำสั่ง Admin (${unit.adminStatus.actorName}): ${unit.adminStatus.reason}`
                    : (unit.fixNotes ?? "-");
                return `
                  <tr class="avoid-break">
                    <td class="text-center mono">${idx + 1}</td>
                    <td class="mono font-bold">
                      ${escapeHtml(unit.serialPump)}
                      ${unit.adminStatus ? `<div style="margin-top:2px;"><span class="badge ${adminBadgeClass}">${escapeHtml(unit.adminStatus.label)}</span></div>` : ""}
                    </td>
                    <td class="mono text-muted">${escapeHtml(unit.serialMotor || "-")}</td>
                    <td class="text-center mono font-semibold">${escapeHtml(unit.role)}</td>
                    <td class="text-center mono">${unit.roundNo > 1 ? `Rework (#${unit.roundNo})` : "รอบปกติ (#1)"}</td>
                    <td class="text-center mono font-bold ${resultClass}">${escapeHtml(resultText)}</td>
                    <td>${escapeHtml(unit.defectsList ?? "-")}</td>
                    <td>${escapeHtml(reworkCellText)}</td>
                    <td class="text-muted">${escapeHtml(formatMediaCountText(unitMedia))}</td>
                    <td>${escapeHtml(unit.inspectorName)}</td>
                    <td class="mono text-muted">${escapeHtml(formatThaiDateTime(unit.completedAt))}</td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      `
      : `<div class="empty-box">ยังไม่มีรายการบันทึกการตรวจรายเครื่องในแผนนี้</div>`;

  let evidenceHtml = "";
  if (!includePhotos && (printPhotosOnly.length > 0 || printVideosOnly.length > 0 || unitPhotos.length > 0)) {
    evidenceHtml = `
      <section class="sec avoid-break">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 5: ทะเบียนภาพถ่ายหลักฐานและรายการสื่อประกอบการตรวจสอบ</h3>
        </div>
        <div class="empty-box">
          รายการนี้มีภาพถ่ายหลักฐาน ${printPhotosOnly.length} ภาพ, ภาพรอบตัวเครื่อง ${unitPhotos.length} ภาพ และวิดีโอ ${printVideosOnly.length} ไฟล์ บันทึกอยู่ในระบบ QA &amp; QC System (ปิดการแนบรูปในไฟล์ PDF ชุดนี้เพื่อประหยัดขนาดไฟล์ สามารถกดลิงก์ในอีเมลเพื่อดูรูปต้นฉบับได้ทั้งหมด)
        </div>
      </section>
    `;
  } else {
    if (printPhotosOnly.length > 0 || printVideosOnly.length > 0) {
      evidenceHtml += `
        <section class="sec page-break">
          <div class="sec-head" style="border-bottom: 1px solid #94a3b8; padding-bottom: 4px;">
            <h3 class="sec-title">ส่วนที่ 5: ทะเบียนภาพถ่ายหลักฐานและรายการสื่อประกอบการตรวจสอบ (Inspection Evidence Record)</h3>
            <span class="sec-sub mono">ภาพถ่ายแนบเอกสาร ${printPhotosOnly.length} ภาพ · วิดีโออ้างอิงในระบบ ${printVideosOnly.length} ไฟล์</span>
          </div>
          ${
            printPhotosOnly.length > 0
              ? `
            <div class="photo-grid">
              ${printPhotosOnly
                .map(
                  (photo, idx) => `
                <div class="photo-card">
                  <div class="photo-card-head">
                    <span class="font-bold">ภาพถ่ายหลักฐานที่ #${idx + 1} · ${escapeHtml(formatStageLabel(photo.role, photo.roundNo))}</span>
                    <span class="mono font-bold">ความรุนแรง: ${escapeHtml(photo.severity ?? "MAJOR")}</span>
                  </div>
                  <div class="photo-stage">
                    <img data-pdf-opt="1" src="${escapeHtml(resolveImageUri(photo.uri, options.originUrl))}" alt="${escapeHtml(photo.defectName)}" />
                  </div>
                  <table class="photo-meta">
                    <tbody>
                      <tr>
                        <th>รุ่น / Serial เครื่อง:</th>
                        <td class="mono font-semibold">${escapeHtml(photo.modelCode ?? plan.modelCode)} · S/N ปั๊ม: ${escapeHtml(photo.serialPump)}</td>
                      </tr>
                      <tr>
                        <th>หัวข้อการตรวจ:</th>
                        <td>${escapeHtml(formatTopicHeader(photo.itemSeq, photo.topicCode, photo.itemTitle))}</td>
                      </tr>
                      <tr>
                        <th>อาการและจุดที่พบ:</th>
                        <td class="font-semibold">${photo.defectCode ? `${escapeHtml(photo.defectCode)} · ` : ""}${escapeHtml(photo.defectName)} (จุด/ชิ้นส่วน: ${escapeHtml(photo.part ?? "ไม่ระบุ")})</td>
                      </tr>
                      <tr>
                        <th>ผู้ถ่าย / วัน-เวลา:</th>
                        <td>${escapeHtml(photo.inspectorName)} · ${escapeHtml(formatThaiDateTime(photo.capturedAt))}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              `,
                )
                .join("")}
            </div>
          `
              : ""
          }
          ${
            printVideosOnly.length > 0
              ? `
            <div class="video-box">
              <div class="sec-head">
                <span class="font-bold">บันทึกอ้างอิงไฟล์วิดีโอหลักฐานในระบบดิจิทัล (Digital Video Evidence Record — รวม ${printVideosOnly.length} ไฟล์)</span>
                <span class="mono sec-sub">อ้างอิงแผนเลขที่: ${escapeHtml(plan.planNo)}</span>
              </div>
              <table class="tbl tbl-xs" style="background: #ffffff;">
                <thead>
                  <tr>
                    <th class="text-center">รหัสไฟล์</th>
                    <th class="text-left">ขั้นตอนการตรวจ</th>
                    <th class="text-left">รุ่น / Serial ปั๊ม</th>
                    <th class="text-left">หัวข้อและรายการที่ตรวจ</th>
                    <th class="text-left">อาการและจุดที่พบ</th>
                    <th class="text-left">ผู้บันทึก / เวลา</th>
                  </tr>
                </thead>
                <tbody>
                  ${printVideosOnly
                    .map(
                      (vid, idx) => `
                    <tr>
                      <td class="text-center mono font-bold">VID-${String(idx + 1).padStart(2, "0")}</td>
                      <td>${escapeHtml(formatStageLabel(vid.role, vid.roundNo))}</td>
                      <td class="mono font-semibold">${escapeHtml(vid.modelCode ?? plan.modelCode)} / ${escapeHtml(vid.serialPump)}</td>
                      <td>${escapeHtml(formatTopicHeader(vid.itemSeq, vid.topicCode, vid.itemTitle))}</td>
                      <td class="font-semibold">${vid.defectCode ? `${escapeHtml(vid.defectCode)} · ` : ""}${escapeHtml(vid.defectName)} (${escapeHtml(vid.part ?? "ไม่ระบุชิ้นส่วน")})</td>
                      <td>${escapeHtml(vid.inspectorName)} · ${escapeHtml(formatThaiDateTime(vid.capturedAt))}</td>
                    </tr>
                  `,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          `
              : ""
          }
        </section>
      `;
    }

    if (unitPhotos.length > 0) {
      evidenceHtml += `
        <section class="sec page-break">
          <div class="sec-head" style="border-bottom: 1px solid #94a3b8; padding-bottom: 4px;">
            <h3 class="sec-title">ภาพถ่ายรอบตัวเครื่องหลังตรวจผ่าน (Unit Delivery Photo Record)</h3>
            <span class="sec-sub mono">รวม ${unitPhotos.length} ภาพ (${uniqueUnitPhotoMachines} เครื่อง)</span>
          </div>
          <div class="photo-grid">
            ${unitPhotos
              .map(
                (photo, idx) => `
              <div class="photo-card">
                <div class="photo-card-head">
                  <span class="font-bold">ภาพตัวเครื่อง #${idx + 1} · ${escapeHtml(photo.caption)}</span>
                  <span class="mono font-bold text-emerald">${escapeHtml(photo.result)}</span>
                </div>
                <div class="photo-stage">
                  <img data-pdf-opt="1" src="${escapeHtml(resolveImageUri(photo.uri, options.originUrl))}" alt="${escapeHtml(photo.caption)}" />
                </div>
                <table class="photo-meta">
                  <tbody>
                    <tr>
                      <th>รุ่น / Serial ปั๊ม:</th>
                      <td class="mono font-semibold">${escapeHtml(photo.modelCode)} · S/N: ${escapeHtml(photo.serialPump)}</td>
                    </tr>
                    <tr>
                      <th>มุมกล้อง / จุดถ่าย:</th>
                      <td class="font-semibold">${escapeHtml(photo.caption)} (${escapeHtml(photo.slot)})</td>
                    </tr>
                    <tr>
                      <th>ผู้ตรวจ / วัน-เวลา:</th>
                      <td>${escapeHtml(photo.inspectorName)} · ${escapeHtml(formatThaiDateTime(photo.capturedAt))}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            `,
              )
              .join("")}
          </div>
        </section>
      `;
    }
  }

  return `
    <div class="doc-page">
      <header class="doc-header">
        <div>
          <div>
            <span class="brand-tag mono">TRW × PUMA</span>
            <span class="brand-en mono">TIRAWAT AIR COMPRESSORS LIMITED</span>
          </div>
          <h1 class="company-th">บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED)</h1>
          <h2 class="report-title">ใบรับรองและรายงานผลการตรวจสอบคุณภาพสินค้า (Official Quality Inspection Report)</h2>
        </div>

        <table class="iso-box">
          <tbody>
            <tr>
              <td class="lbl">เลขที่รายงาน (Report No.)</td>
              <td class="mono font-bold">QIR-${escapeHtml(plan.planNo)}</td>
            </tr>
            <tr>
              <td class="lbl">รหัสเอกสาร (Form Code)</td>
              <td class="mono">FM-QA-S15 (Rev.02)</td>
            </tr>
            <tr>
              <td class="lbl">วันที่ออกเอกสาร (Issue Date)</td>
              <td class="mono">${escapeHtml(formatThaiDateShort(plan.updatedAt || plan.createdAt))}</td>
            </tr>
            <tr>
              <td class="lbl">สถานะแผน (Lot Status)</td>
              <td class="font-bold">
                ${escapeHtml(planStatusLabel(plan.status as PlanStatus))}
                ${
                  inspectedUnits.some((u) => u.adminStatus?.phase === "EDITING")
                    ? ` <span class="badge badge-amber">กำลังแก้ไขโดย Admin</span>`
                    : inspectedUnits.some((u) => u.adminStatus?.phase === "REWORK_PENDING")
                      ? ` <span class="badge badge-red">รอตรวจซ้ำ Rework (คำสั่ง Admin)</span>`
                      : ""
                }
              </td>
            </tr>
          </tbody>
        </table>
      </header>

      <section class="sec">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 1: ข้อมูลประจำล็อต (Lot Identification)</h3>
        </div>
        <table class="tbl">
          <tbody>
            <tr>
              <th class="text-left" style="width: 18%;">เลขที่แผนตรวจ</th>
              <td class="mono font-bold" style="width: 32%;">${escapeHtml(plan.planNo)}</td>
              <th class="text-left" style="width: 18%;">${escapeHtml(docNoLabel)}</th>
              <td class="mono font-semibold" style="width: 32%;">${escapeHtml(plan.docNo)}</td>
            </tr>
            <tr>
              <th class="text-left">รุ่นสินค้า (Model)</th>
              <td class="mono font-bold">${escapeHtml(plan.modelCode)}${plan.modelDescription ? ` (${escapeHtml(plan.modelDescription)})` : ""}</td>
              <th class="text-left">รหัสสินค้า FG</th>
              <td class="mono font-bold">${escapeHtml(plan.fgCode ?? "-")}</td>
            </tr>
            <tr>
              <th class="text-left">ผู้จำหน่าย / โรงงาน</th>
              <td>${escapeHtml(vendorLabel)}</td>
              <th class="text-left">${escapeHtml(lotQtyLabel)}</th>
              <td class="mono font-bold">${plan.lotQty.toLocaleString("th-TH")} เครื่อง</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="sec">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 2: สรุปผลการตรวจสอบคุณภาพ (Executive Inspection Summary)</h3>
        </div>
        <table class="tbl text-center">
          <thead>
            <tr>
              <th>ตรวจ QC ทั้งหมด</th>
              <th>ผ่านรอบแรก (Pass)</th>
              <th>แก้ไขงาน (Rework)</th>
              <th>อนุโลม (Concession)</th>
              <th>คัดออก (Reject)</th>
              <th>สุ่มตรวจ QA AQL</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="mono font-bold">${qcSummary.totalInspected} / ${plan.qcRequired} เครื่อง</td>
              <td class="mono font-bold text-emerald">${qcSummary.passCount} เครื่อง (${qcSummary.firstTimePassRate}%)</td>
              <td class="mono font-semibold text-amber">${qcSummary.reworkCount} เครื่อง</td>
              <td class="mono">${qcSummary.concessionCount} เครื่อง</td>
              <td class="mono font-semibold text-red">${qcSummary.rejectCount} เครื่อง</td>
              <td class="mono font-semibold">${qaSummary.totalSampled} / ${plan.qaRequired} เครื่อง (${escapeHtml(qaSummary.decision)})</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="sec">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 3: ตารางวิเคราะห์ข้อบกพร่องที่ตรวจพบ (Defect Analysis &amp; Rework Summary)</h3>
          <span class="sec-sub">ค่าแรงนี้ใช้ในการคำนวณค่าแรงที่โรงงานทำการแก้ไข</span>
        </div>
        ${defectTableHtml}
      </section>

      <section class="sec">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 4: บันทึกผลการตรวจสอบรายเครื่อง (Serial Unit Inspection Log — รวม ${inspectedUnits.length} รายการ)</h3>
        </div>
        ${unitsTableHtml}
      </section>

      ${evidenceHtml}

      <section class="sec avoid-break" style="margin-top: 16px;">
        <div class="sec-head">
          <h3 class="sec-title">ส่วนที่ 6: การลงนามรับรองผลการตรวจสอบคุณภาพ (Official Certification &amp; Electronic Approvals)</h3>
        </div>
        <div class="sig-grid">
          ${approvals
            .map(
              (appr) => `
            <div class="sig-card">
              <p class="sig-title">${escapeHtml(appr.title)}</p>
              <div class="sig-body">
                ${
                  appr.status === "APPROVED"
                    ? `
                  <span class="sig-badge mono">ELECTRONICALLY SIGNED</span>
                  <div class="font-bold" style="margin-top: 4px; font-size: 11px;">(${escapeHtml(appr.name)})</div>
                `
                    : `<div class="sig-pending">(รอการตรวจสอบและลงนาม)</div>`
                }
              </div>
              <div class="sig-foot">
                <p>รหัสพนักงาน: ${escapeHtml(appr.employeeCode || "-")}</p>
                <p>วันที่: ${appr.signedAt ? escapeHtml(formatThaiDateTime(appr.signedAt)) : "......../......../........"}</p>
              </div>
            </div>
          `,
            )
            .join("")}
        </div>
      </section>

      ${correctionHistoryHtml(report.qcCorrections)}
      <footer class="doc-footer">
        <span>บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED) · ระบบบริหารและควบคุมคุณภาพ QA &amp; QC System (FM-QA-S15)</span>
        <span class="mono">พิมพ์เมื่อ: ${escapeHtml(printedAt)}</span>
      </footer>
    </div>
  `;
}

/**
 * Renders the Executive Summary Cover Page HTML for a batch of selected plans.
 */
export function renderReportsSummaryA4BodyHtml(reports: readonly ReportsListItem[]): string {
  const totalLot = reports.reduce((sum, r) => sum + r.lotQty, 0);
  const totalDefects = reports.reduce((sum, r) => sum + r.defectsCount, 0);
  const overdueCount = reports.filter((r) => getReportSlaState(r.status, r.ageDays) === "overdue").length;
  const printedAt = formatThaiDateTime(new Date().toISOString());

  return `
    <div class="doc-page">
      <header class="doc-header">
        <div>
          <div>
            <span class="brand-tag mono">TRW × PUMA</span>
            <span class="brand-en mono">TIRAWAT AIR COMPRESSORS LIMITED</span>
          </div>
          <h1 class="company-th">บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED)</h1>
          <h2 class="report-title">สรุปภาพรวมรายงานผลการตรวจสอบคุณภาพสินค้า (Quality Inspection Reports Summary)</h2>
        </div>

        <table class="iso-box">
          <tbody>
            <tr>
              <td class="lbl">จำนวนแผนที่เลือก</td>
              <td class="mono font-bold">${reports.length} รายการ</td>
            </tr>
            <tr>
              <td class="lbl">รหัสเอกสาร</td>
              <td class="mono">FM-QA-S15-INDEX</td>
            </tr>
            <tr>
              <td class="lbl">เกณฑ์อายุงาน (SLA)</td>
              <td class="mono">${REPORT_SLA_DAYS} วัน</td>
            </tr>
            <tr>
              <td class="lbl">วันที่ออกเอกสาร</td>
              <td class="mono">${escapeHtml(formatThaiDateShort(new Date().toISOString()))}</td>
            </tr>
          </tbody>
        </table>
      </header>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">จำนวนแผนตรวจทั้งหมด</div>
          <div class="kpi-val mono">${reports.length.toLocaleString("th-TH")} แผน</div>
          <div class="kpi-sub">รายการที่เลือกส่งรายงาน</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">จำนวนล็อตสินค้ารวม</div>
          <div class="kpi-val mono">${totalLot.toLocaleString("th-TH")} เครื่อง</div>
          <div class="kpi-sub">ยอดรวมทุกแผนที่เลือก</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">ข้อบกพร่องที่พบรวม</div>
          <div class="kpi-val mono ${totalDefects > 0 ? "text-amber" : "text-emerald"}">${totalDefects.toLocaleString("th-TH")} อาการ</div>
          <div class="kpi-sub">${totalDefects === 0 ? "ไม่พบข้อบกพร่อง" : "รวมทุกแผนที่เลือก"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">ค้างเกินกำหนด SLA (&gt;${REPORT_SLA_DAYS} วัน)</div>
          <div class="kpi-val mono ${overdueCount > 0 ? "text-red" : "text-emerald"}">${overdueCount.toLocaleString("th-TH")} แผน</div>
          <div class="kpi-sub">${overdueCount > 0 ? "ต้องเร่งติดตามปิดแผน" : "อยู่ในเกณฑ์ SLA ทั้งหมด"}</div>
        </div>
      </div>

      <section class="sec">
        <div class="sec-head">
          <h3 class="sec-title">ตารางสรุปรายการแผนตรวจสอบคุณภาพ (รวม ${reports.length} แผน)</h3>
        </div>
        <table class="tbl tbl-xs">
          <thead>
            <tr>
              <th class="text-center" style="width: 24px;">ลำดับ</th>
              <th class="text-left" style="width: 74px;">เลขที่แผน</th>
              <th class="text-center" style="width: 58px;">วันที่เปิด</th>
              <th class="text-left" style="width: 88px;">เอกสารอ้างอิง</th>
              <th class="text-left">ผู้จำหน่าย / โรงงาน</th>
              <th class="text-left" style="width: 96px;">รุ่น / ยี่ห้อ</th>
              <th class="text-right" style="width: 42px;">ล็อต</th>
              <th class="text-center" style="width: 44px;">QC</th>
              <th class="text-center" style="width: 44px;">QA</th>
              <th class="text-center" style="width: 38px;">Defect</th>
              <th class="text-center" style="width: 60px;">อายุ (SLA)</th>
              <th class="text-center" style="width: 78px;">สถานะแผน</th>
            </tr>
          </thead>
          <tbody>
            ${reports
              .map((rep, idx) => {
                const sla = getReportSlaState(rep.status, rep.ageDays);
                const slaBadge =
                  sla === "overdue"
                    ? `<span class="badge badge-red">เกิน (${rep.ageDays} วัน)</span>`
                    : sla === "done"
                      ? `<span class="badge badge-green">ปิดแล้ว</span>`
                      : `<span class="badge badge-slate">${rep.ageDays} วัน</span>`;
                const statusBadgeClass =
                  rep.status === "COMPLETED"
                    ? "badge-green"
                    : rep.status === "CANCELLED"
                      ? "badge-slate"
                      : "badge-amber";
                return `
                  <tr class="avoid-break">
                    <td class="text-center mono">${idx + 1}</td>
                    <td class="mono font-bold">${escapeHtml(rep.planNo)}</td>
                    <td class="text-center mono">${escapeHtml(formatThaiDateShort(rep.createdAt))}</td>
                    <td class="mono">${escapeHtml(rep.docType)} ${escapeHtml(rep.docNo)}</td>
                    <td>${escapeHtml(rep.vendorName ?? "ภายในประเทศ")}</td>
                    <td><strong>${escapeHtml(rep.modelCode)}</strong> <span class="text-muted">(${escapeHtml(rep.brandName)})</span></td>
                    <td class="text-right mono font-semibold">${rep.lotQty.toLocaleString("th-TH")}</td>
                    <td class="text-center mono">${rep.qcDoneTotal}/${rep.qcRequired}</td>
                    <td class="text-center mono">${rep.qaDoneTotal}/${rep.qaRequired}</td>
                    <td class="text-center mono font-bold ${rep.defectsCount > 0 ? "text-red" : "text-emerald"}">${rep.defectsCount}</td>
                    <td class="text-center">${slaBadge}</td>
                    <td class="text-center">
                      <span class="badge ${statusBadgeClass}">${escapeHtml(planStatusLabel(rep.status as PlanStatus))}</span>
                      ${
                        (rep.adminEditingCount ?? 0) > 0
                          ? `<div style="margin-top:2px;"><span class="badge badge-amber">กำลังแก้ไขโดย Admin (${rep.adminEditingCount})</span></div>`
                          : (rep.adminReworkCount ?? 0) > 0
                            ? `<div style="margin-top:2px;"><span class="badge badge-red">รอตรวจซ้ำ Rework (คำสั่ง Admin)</span></div>`
                            : ""
                      }
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </section>

      <footer class="doc-footer">
        <span>บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED) · ระบบบริหารและควบคุมคุณภาพ QA &amp; QC System (FM-QA-S15)</span>
        <span class="mono">พิมพ์เมื่อ: ${escapeHtml(printedAt)}</span>
      </footer>
    </div>
  `;
}

function wrapFullHtmlDocument(title: string, bodyContent: string): string {
  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${officialA4Stylesheet()}</style>
</head>
<body>
${bodyContent}
<script>
(async () => {
  const MAX_W = 720;
  const MAX_H = 540;
  const QUALITY = 0.72;
  const imgs = Array.from(document.querySelectorAll("img[data-pdf-opt]"));
  await Promise.all(imgs.map((el) => new Promise((resolve) => {
    const optimize = () => {
      try {
        const nw = el.naturalWidth || 0;
        const nh = el.naturalHeight || 0;
        if (!nw || !nh) { resolve(); return; }
        if (nw <= MAX_W && nh <= MAX_H && (!el.src || el.src.length < 45000)) {
          resolve();
          return;
        }
        const scale = Math.min(1, MAX_W / nw, MAX_H / nh);
        const w = Math.max(1, Math.round(nw * scale));
        const h = Math.max(1, Math.round(nh * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve(); return; }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(el, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", QUALITY);
        if (el.src && el.src.startsWith("data:") && dataUrl.length >= el.src.length) {
          resolve();
          return;
        }
        el.removeAttribute("data-pdf-opt");
        el.onload = () => resolve();
        el.onerror = () => resolve();
        el.src = dataUrl;
      } catch {
        resolve();
      }
    };
    if (el.complete) {
      optimize();
    } else {
      el.addEventListener("load", optimize, { once: true });
      el.addEventListener("error", () => resolve(), { once: true });
    }
  })));
})();
</script>
</body>
</html>`;
}

// ─── Headless Chromium Renderer + Pure-JS Fallback ───────────────────────────

function findChromiumExecutable(): string | null {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter((item): item is string => Boolean(item && item.trim()));

  const fs = getRuntimeFs();
  for (const bin of candidates) {
    try {
      if (fs.existsSync(bin)) return bin;
    } catch {
      // ignore inaccessible candidate path
    }
  }
  return null;
}

async function renderHtmlToPdfViaChromium(html: string, chromeBin: string): Promise<Buffer> {
  const fsp = getRuntimeFsp();
  const execFileAsync = promisify(getRuntimeChildProcess().execFile);
  const workDir = await fsp.mkdtemp([tmpdir(), "qcheck-pdf-"].join(path.sep));
  const htmlPath = [workDir, "report.html"].join(path.sep);
  const pdfPath = [workDir, "report.pdf"].join(path.sep);
  const profileDir = [workDir, "profile"].join(path.sep);

  try {
    await fsp.writeFile(htmlPath, html, "utf8");
    const fileUrl = `file://${htmlPath.replace(/\\/g, "/")}`;
    await execFileAsync(
      chromeBin,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=3000",
        "--no-pdf-header-footer",
        `--print-to-pdf=${pdfPath}`,
        fileUrl,
      ],
      { timeout: 45_000, maxBuffer: 8 * 1024 * 1024 },
    );
    return await fsp.readFile(pdfPath);
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Lightweight pure-JS PDF 1.4 fallback for environments without Chromium (e.g. unit test runners). */
function buildMinimalFallbackPdf(lines: string[]): Buffer {
  const safeAscii = (s: string) =>
    (s.replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7E]/g, "").trim() || "-")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");

  const cmds: string[] = [];
  let y = 800;
  for (const line of lines.slice(0, 65)) {
    cmds.push(`BT /F1 9 Tf 36 ${y} Td (${safeAscii(line)}) Tj ET`);
    y -= 12;
  }
  const stream = cmds.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [0];
  let offset = chunks[0].length;
  objs.forEach((body, i) => {
    offsets.push(offset);
    const b = Buffer.from(`${i + 1} 0 obj\n${body}\nendobj\n`, "latin1");
    chunks.push(b);
    offset += b.length;
  });
  const xref = [
    "xref",
    `0 ${objs.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n `),
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
  ].join("\n");
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

async function renderFullHtmlToPdfBuffer(title: string, bodyHtml: string, fallbackLines: string[]): Promise<Buffer> {
  // The fixture is ASCII-only and must never be delivered as an official report.
  if (process.env.VITEST && process.env.QCHECK_PDF_ENGINE !== "chrome") return buildMinimalFallbackPdf(fallbackLines);
  const html = wrapFullHtmlDocument(title, bodyHtml);
  const chromeBin = findChromiumExecutable();
  if (!chromeBin) throw new ReportPdfUnavailableError("Chromium is not installed for report PDF generation");
  try {
    return await renderHtmlToPdfViaChromium(html, chromeBin);
  } catch (cause) {
    throw new ReportPdfUnavailableError("Cannot render the official report PDF", { cause });
  }
}

// ─── Public PDF Builders ─────────────────────────────────────────────────────

/** Builds an Official A4 (`FM-QA-S15 Rev.02`) Thai Sarabun PDF for a single plan's Quality Inspection Report. */
export async function buildInspectionReportPdf(
  report: InspectionReportData,
  options: PdfBuildOptions = {},
): Promise<Buffer> {
  const bodyHtml = renderInspectionReportA4BodyHtml(report, options);
  const { plan, qcSummary, qaSummary, defectBreakdown, inspectedUnits } = report;
  const fallbackLines = [
    `QUALITY INSPECTION REPORT : ${plan.planNo} (${plan.modelCode})`,
    `Status: ${plan.status} | Doc: ${plan.docType} ${plan.docNo} | Lot: ${plan.lotQty}`,
    `QC: ${qcSummary.totalInspected}/${plan.qcRequired} | QA: ${qaSummary.totalSampled}/${plan.qaRequired} (${qaSummary.decision})`,
    ...defectBreakdown.map((d, i) => `${i + 1}. ${d.defectCode} (${d.severity}) - Found ${d.affectedUnitsCount}`),
    ...inspectedUnits.map((u, i) => `Unit ${i + 1}: ${u.serialPump} [${u.role} R${u.roundNo}] -> ${u.result}`),
  ];
  return renderFullHtmlToPdfBuffer(`QIR-${plan.planNo}`, bodyHtml, fallbackLines);
}

/** Builds an Official A4 Thai Sarabun Summary Index PDF for a batch of selected plans. */
export async function buildReportsIndexPdf(reports: readonly ReportsListItem[], corrections: readonly ReportQcCorrection[] = []): Promise<Buffer> {
  const bodyHtml = renderReportsSummaryA4BodyHtml(reports) + correctionHistoryHtml(corrections);
  const fallbackLines = [
    `QUALITY INSPECTION REPORTS SUMMARY (${reports.length} plans)`,
    ...reports.map(
      (r, i) =>
        `${i + 1}. ${r.planNo} | ${r.docType} ${r.docNo} | ${r.modelCode} | Lot ${r.lotQty} | Defects ${r.defectsCount} | ${r.status}`,
    ),
  ];
  return renderFullHtmlToPdfBuffer("QA & QC System - Reports Summary", bodyHtml, fallbackLines);
}

/**
 * Builds a single Combined A4 PDF containing:
 * - Page 1: Executive Summary Index of all selected plans
 * - Subsequent pages: Complete 6-section Official `FM-QA-S15 Rev.02` Report for EVERY selected plan
 */
export async function buildCombinedReportsPdf(
  reports: readonly InspectionReportData[],
  listItems: readonly ReportsListItem[],
  options: PdfBuildOptions = {},
): Promise<Buffer> {
  const sections: string[] = [renderReportsSummaryA4BodyHtml(listItems)];
  for (const rep of reports) {
    sections.push(`<div class="page-break">${renderInspectionReportA4BodyHtml(rep, options)}</div>`);
  }
  const fallbackLines = [
    `COMBINED QUALITY INSPECTION REPORTS (${reports.length} plans)`,
    ...reports.map((r, i) => `${i + 1}. ${r.plan.planNo} (${r.plan.modelCode}) - Defects: ${r.defectBreakdown.length}`),
  ];
  return renderFullHtmlToPdfBuffer("QA & QC System - Combined Reports", sections.join("\n"), fallbackLines);
}

/**
 * Batch-optimizes large `data:image/...` URIs across reports down to crisp print/Excel resolution
 * (`max 640×480 px`, JPEG `0.70`) so both `.xlsx` and `.pdf` attachments embed every photo sharply
 * while keeping total email payload compact.
 */
export async function optimizeReportsPhotosForAttachments(
  reports: readonly InspectionReportData[],
): Promise<InspectionReportData[]> {
  const chromeBin = findChromiumExecutable();
  if (!chromeBin) return [...reports];

  const uniqueUris = new Set<string>();
  for (const rep of reports) {
    for (const p of rep.defectPhotos) {
      if ((p.kind ?? "PHOTO") === "PHOTO" && p.uri.startsWith("data:image/") && p.uri.length > 40_000) {
        uniqueUris.add(p.uri);
      }
    }
    for (const p of rep.unitPhotos ?? []) {
      if (p.uri.startsWith("data:image/") && p.uri.length > 40_000) {
        uniqueUris.add(p.uri);
      }
    }
  }

  if (uniqueUris.size === 0) return [...reports];

  const uriList = Array.from(uniqueUris);
  const fsp = getRuntimeFsp();
  const execFileAsync = promisify(getRuntimeChildProcess().execFile);
  const workDir = await fsp.mkdtemp([tmpdir(), "qcheck-imgopt-"].join(path.sep));
  const htmlPath = [workDir, "opt.html"].join(path.sep);
  const profileDir = [workDir, "profile"].join(path.sep);

  try {
    const html = `<!DOCTYPE html><html><body><pre id="out"></pre><script>
const list = ${JSON.stringify(uriList)};
(async () => {
  const res = await Promise.all(list.map((src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const nw = img.naturalWidth || 640;
        const nh = img.naturalHeight || 480;
        const s = Math.min(1, 640 / nw, 480 / nh);
        const w = Math.max(1, Math.round(nw * s));
        const h = Math.max(1, Math.round(nh * s));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) { resolve(src); return; }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL("image/jpeg", 0.70);
        resolve(out.length < src.length ? out : src);
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  })));
  document.getElementById("out").textContent = "__QCHECK_IMG_START__" + JSON.stringify(res) + "__QCHECK_IMG_END__";
})();
</script></body></html>`;

    await fsp.writeFile(htmlPath, html, "utf8");
    const fileUrl = `file://${htmlPath.replace(/\\/g, "/")}`;
    const { stdout } = await execFileAsync(
      chromeBin,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${profileDir}`,
        "--virtual-time-budget=3500",
        "--dump-dom",
        fileUrl,
      ],
      { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
    );

    const match = /__QCHECK_IMG_START__([\s\S]*?)__QCHECK_IMG_END__/.exec(stdout);
    if (!match) return [...reports];
    const optimizedList = JSON.parse(match[1]) as string[];
    if (!Array.isArray(optimizedList) || optimizedList.length !== uriList.length) return [...reports];

    const map = new Map<string, string>();
    uriList.forEach((orig, idx) => {
      map.set(orig, optimizedList[idx] || orig);
    });

    return reports.map((rep) => ({
      ...rep,
      defectPhotos: rep.defectPhotos.map((p) => ({
        ...p,
        uri: map.get(p.uri) ?? p.uri,
      })),
      unitPhotos: rep.unitPhotos?.map((p) => ({
        ...p,
        uri: map.get(p.uri) ?? p.uri,
      })),
    }));
  } catch {
    return [...reports];
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
