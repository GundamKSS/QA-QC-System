export type DefectSampleMetrics = {
  sampleCount: number;
  occurrenceRatePercent: number;
  expectedLotCount: number;
};

/**
 * UAT Slide 5 (confirmed Excel formula):
 * - occurrenceRatePercent = round((affectedUnitsCount / sampleCount) * 100)
 * - expectedLotCount = round((affectedUnitsCount / sampleCount) * lotQty)
 * Example: Lot 15, QC inspected 3, found 2 -> 67%, expected 10; found 1 -> 33%, expected 5.
 */
export function computeDefectSampleMetrics(input: {
  affectedUnitsCount: number;
  sampleCount: number;
  lotQty: number;
}): DefectSampleMetrics {
  const sampleCount = Math.max(1, Math.trunc(input.sampleCount));
  const affected = Math.max(0, input.affectedUnitsCount);
  const lot = Math.max(0, input.lotQty);
  const ratio = affected / sampleCount;
  return {
    sampleCount,
    occurrenceRatePercent: Math.round(ratio * 100),
    expectedLotCount: Math.round(ratio * lot),
  };
}

export function formatSeverityLabel(severity: "CRITICAL" | "MAJOR" | "MINOR"): string {
  switch (severity) {
    case "CRITICAL":
      return "Critical";
    case "MAJOR":
      return "Major";
    case "MINOR":
      return "Minor";
  }
}

export type ValidatedDefectSummaryInput = {
  defectId: number;
  fixMethod: string | null;
  recommendation: string | null;
  materialCost: number | null;
  partsCost: number | null;
  laborCost: number | null;
};

const MAX_SUMMARY_TEXT = 500;
const MAX_COST = 99_999_999.99;

function parseOptionalText(raw: unknown, fieldLabel: string): { ok: true; value: string | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, message: `${fieldLabel} ไม่ถูกต้อง` };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_SUMMARY_TEXT) {
    return { ok: false, message: `${fieldLabel} ยาวเกิน ${MAX_SUMMARY_TEXT} ตัวอักษร` };
  }
  return { ok: true, value: trimmed };
}

function parseOptionalCost(raw: unknown, fieldLabel: string): { ok: true; value: number | null } | { ok: false; message: string } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  const normalized = typeof raw === "string" ? raw.replace(/,/g, "").trim() : raw;
  if (normalized === "") return { ok: true, value: null };
  const num = typeof normalized === "number" ? normalized : Number(normalized);
  if (!Number.isFinite(num) || num < 0 || num > MAX_COST) {
    return { ok: false, message: `${fieldLabel} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป` };
  }
  return { ok: true, value: Math.round(num * 100) / 100 };
}

export function parseDefectSummaryPayload(
  body: unknown,
): { ok: true; items: ValidatedDefectSummaryInput[] } | { ok: false; message: string } {
  if (!body || typeof body !== "object" || !Array.isArray((body as { items?: unknown }).items)) {
    return { ok: false, message: "รูปแบบข้อมูลสรุปผลไม่ถูกต้อง" };
  }
  const rawItems = (body as { items: unknown[] }).items;
  if (rawItems.length > 200) {
    return { ok: false, message: "รายการอาการเกินจำนวนสูงสุดที่อนุญาต" };
  }

  const seen = new Set<number>();
  const items: ValidatedDefectSummaryInput[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, message: "ข้อมูลแถวสรุปผลไม่ถูกต้อง" };
    }
    const rec = entry as Record<string, unknown>;
    const defectId = typeof rec.defectId === "number" ? rec.defectId : Number(rec.defectId);
    if (!Number.isInteger(defectId) || defectId < 1) {
      return { ok: false, message: "รหัสอาการ (defectId) ไม่ถูกต้อง" };
    }
    if (seen.has(defectId)) continue;
    seen.add(defectId);

    const fixMethod = parseOptionalText(rec.fixMethod, "วิธีแก้ไข");
    if (!fixMethod.ok) return fixMethod;
    const recommendation = parseOptionalText(rec.recommendation, "คำแนะนำ");
    if (!recommendation.ok) return recommendation;
    const materialCost = parseOptionalCost(rec.materialCost, "ค่าวัสดุที่ใช้");
    if (!materialCost.ok) return materialCost;
    const partsCost = parseOptionalCost(rec.partsCost, "ค่าอะไหล่ Rework");
    if (!partsCost.ok) return partsCost;
    const laborCost = parseOptionalCost(rec.laborCost, "ค่าแรง Rework");
    if (!laborCost.ok) return laborCost;

    items.push({
      defectId,
      fixMethod: fixMethod.value,
      recommendation: recommendation.value,
      materialCost: materialCost.value,
      partsCost: partsCost.value,
      laborCost: laborCost.value,
    });
  }

  return { ok: true, items };
}

/** SLA target (calendar days) for approving an open inspection report (docs/02 FR-RPT-08). */
export const REPORT_SLA_DAYS = 7;

export type ReportSlaState = "done" | "overdue" | "warning" | "ok";

export function isUnapprovedReportStatus(status: string): boolean {
  return status !== "COMPLETED" && status !== "CANCELLED";
}

export function getReportSlaState(status: string, ageDays: number): ReportSlaState {
  if (!isUnapprovedReportStatus(status)) return "done";
  const days = Number.isFinite(ageDays) ? Math.max(0, Math.trunc(ageDays)) : 0;
  if (days > REPORT_SLA_DAYS) return "overdue";
  if (days >= REPORT_SLA_DAYS - 2) return "warning";
  return "ok";
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates a YYYY-MM-DD query parameter for report date filtering; returns undefined if empty/invalid. */
export function parseReportDateParam(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined;
  return trimmed;
}

/** Parses a positive integer query parameter (vendorId, modelId, pumpTypeId); returns undefined if empty/invalid. */
export function parseReportIdParam(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
