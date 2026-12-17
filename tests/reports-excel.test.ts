import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  audit: vi.fn(),
  loadInspectionReport: vi.fn(),
  loadReportsList: vi.fn(),
}));

vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/audit", () => ({
  audit: mocks.audit,
  auditContext: () => ({ ip: "10.0.0.9", userAgent: "vitest" }),
}));
vi.mock("@/lib/reports/inspection-report", () => ({
  loadInspectionReport: mocks.loadInspectionReport,
  loadReportsList: mocks.loadReportsList,
}));

import { GET as exportPlanExcel } from "@/app/api/plans/[id]/report/excel/route";
import { GET as exportReportsExcel } from "@/app/api/reports/export/route";
import { buildInspectionReportExcel, buildReportsIndexExcel, excelDownloadHeaders } from "@/lib/reports/excel";
import type { InspectionReportData, ReportsListItem } from "@/lib/reports/types";

/** Minimal ZIP entry reader to verify generated .xlsx archives decompress cleanly. */
function readZipEntries(buf: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const compData = buf.subarray(dataStart, dataStart + compSize);
    files[name] = inflateRawSync(compData).toString("utf8");
    pos = dataStart + compSize;
  }
  return files;
}

const qcHead = {
  id: "1",
  employeeCode: "F0001",
  fullName: "QC Head",
  roles: ["QC_HEAD"],
  mustChangePassword: false,
};

const sampleReport: InspectionReportData = {
  plan: {
    id: 1,
    planNo: "QP-2612-0001",
    status: "COMPLETED",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-05T12:00:00Z",
    docNo: "WO1079/69",
    docType: "PO",
    department: "408",
    vendorName: "PUMA Factory",
    vendorCode: "PM",
    modelCode: "XM-2525",
    fgCode: "FG1004-000061",
    modelDescription: "ROTARY 25 L.",
    brandName: "PUMA",
    brandGroup: "PUMA",
    pumpType: "Rotary",
    lotQty: 15,
    qcRequired: 3,
    qcDoneTotal: 3,
    qaRequired: 3,
    qaDoneTotal: 3,
    aqlLevel: "II",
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
    firstTimePassRate: 67,
  },
  qaSummary: {
    totalSampled: 3,
    passCount: 3,
    rejectCount: 0,
    decision: "ACCEPT",
    sampledSerials: ["SN69/00194", "SN69/00195", "SN69/00196"],
  },
  defectBreakdown: [
    {
      defectId: 12,
      defectCode: "DEF0012",
      defectName: "ถังบุบ & รอยถลอก",
      defectNameEn: "Tank dent",
      category: "ตัวถัง",
      severity: "MAJOR",
      causeTag: "INTERNAL",
      affectedUnitsCount: 1,
      occurrenceRatePercent: 33,
      expectedLotCount: 5,
      percentOfLot: 33,
      dispositionApplied: "REWORK",
      discoveredByRole: "QC",
      fixMethod: "โป๊วสีและพ่นทับใหม่",
      reworkFixMethod: "โป๊วสีและพ่นทับใหม่",
      recommendation: "เพิ่มโฟมกันกระแทก",
      materialCost: 120.5,
      partsCost: 0,
      laborCost: 300,
    },
  ],
  defectPhotos: [],
  inspectedUnits: [
    {
      id: "u1",
      serialPump: "SN69/00194",
      serialMotor: "M-001",
      serialSupplier: null,
      role: "QC",
      cycleNo: 1,
      roundNo: 1,
      result: "REWORK",
      failureDecision: "REWORK",
      inspectorName: "สมชาย QC",
      completedAt: "2026-12-02T04:00:00Z",
      defectsList: "ถังบุบ & รอยถลอก",
      fixNotes: "โป๊วสีและพ่นทับใหม่",
    },
  ],
  approvals: [
    {
      role: "PREPARED_BY",
      title: "ผู้ตรวจสอบคุณภาพ (QC Inspector)",
      name: "สมชาย QC",
      employeeCode: "QC001",
      signedAt: "2026-12-02T04:00:00Z",
      status: "APPROVED",
    },
  ],
};

const sampleListItem: ReportsListItem = {
  id: 1,
  planNo: "QP-2612-0001",
  docNo: "WO1079/69",
  docType: "PO",
  vendorId: 2,
  vendorName: "PUMA Factory",
  modelId: 5,
  modelCode: "XM-2525",
  brandName: "PUMA",
  pumpTypeId: 3,
  pumpType: "Rotary",
  lotQty: 15,
  qcDoneTotal: 3,
  qcRequired: 3,
  qaDoneTotal: 0,
  qaRequired: 3,
  status: "QA_PENDING",
  createdAt: "2026-12-01T10:00:00Z",
  qcCompletedAt: "2026-12-02T10:00:00Z",
  defectsCount: 1,
  ageDays: 9,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue(qcHead);
  mocks.loadInspectionReport.mockResolvedValue(sampleReport);
  mocks.loadReportsList.mockResolvedValue({
    reports: [sampleListItem],
    total: 1,
    counts: { all: 1, completed: 0, qaPending: 1, qcInProgress: 0, overdue: 1 },
    options: { vendors: [], models: [], pumpTypes: [] },
  });
});

describe("OOXML Excel (.xlsx) report generators", () => {
  it("builds a valid 2-sheet QIR workbook with escaped Thai content, rework fix notes, and cost totals", () => {
    const buf = buildInspectionReportExcel(sampleReport);
    expect(buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    const entries = readZipEntries(buf);
    expect(Object.keys(entries)).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);

    expect(entries["xl/workbook.xml"]).toContain("สรุปและข้อบกพร่อง");
    expect(entries["xl/workbook.xml"]).toContain("รายเครื่อง (Serial)");
    // XML escaping + rework fix method + total cost (120.5 + 300 = 420.5)
    expect(entries["xl/worksheets/sheet1.xml"]).toContain("ถังบุบ &amp; รอยถลอก");
    expect(entries["xl/worksheets/sheet1.xml"]).toContain("โป๊วสีและพ่นทับใหม่");
    expect(entries["xl/worksheets/sheet1.xml"]).toContain("<v>420.5</v>");
    // Per-unit serial sheet
    expect(entries["xl/worksheets/sheet2.xml"]).toContain("SN69/00194");
    expect(entries["xl/worksheets/sheet2.xml"]).toContain("โป๊วสีและพ่นทับใหม่");
  });

  it("shows the QC plan target beside first-pass results for a partially inspected lot", () => {
    const report = {
      ...sampleReport,
      plan: { ...sampleReport.plan, qcRequired: 6 },
    };
    const summary = readZipEntries(buildInspectionReportExcel(report))["xl/worksheets/sheet1.xml"];

    expect(summary).toContain('<c r="A10" s="3" t="inlineStr"><is><t>ตรวจ QC จริง</t>');
    expect(summary).toContain('<c r="C10" s="3" t="inlineStr"><is><t>จำนวน QC ตามแผน</t>');
    expect(summary).toContain('<c r="A11" s="5" t="inlineStr"><is><t>3 เครื่อง</t>');
    expect(summary).toContain('<c r="B11" s="10" t="inlineStr"><is><t>2 เครื่อง (67%)</t>');
    expect(summary).toContain('<c r="C11" s="5" t="inlineStr"><is><t>6 เครื่อง</t>');
  });

  it("builds a valid reports index workbook with SLA aging status", () => {
    const buf = buildReportsIndexExcel([sampleListItem]);
    const entries = readZipEntries(buf);
    expect(entries["xl/workbook.xml"]).toContain("รายการรายงานทั้งหมด");
    expect(entries["xl/worksheets/sheet1.xml"]).toContain("QP-2612-0001");
    expect(entries["xl/worksheets/sheet1.xml"]).toContain("เกิน SLA (9 วัน)");
  });

  it("sanitizes Content-Disposition filename headers safely", () => {
    const headers = excelDownloadHeaders("QIR QP-2612-0001 / XM-2525") as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(headers["Content-Disposition"]).toContain('filename="QIR_QP-2612-0001_XM-2525.xlsx"');
  });

  it("embeds Section 5 defect photos, unit walkaround photos, and video logs natively via OOXML DrawingML", () => {
    const reportWithPhotos: InspectionReportData = {
      ...sampleReport,
      defectPhotos: [
        {
          id: "dp-1",
          unitId: "u1",
          kind: "PHOTO",
          role: "QC",
          roundNo: 1,
          cycleNo: 1,
          modelCode: "XM-2525",
          serialPump: "SN69/00194",
          itemSeq: 3,
          topicCode: "T03",
          itemTitle: "ตรวจสีถังลม",
          defectCode: "DEF0012",
          defectName: "ถังบุบ & รอยถลอก",
          part: "ข้างถังซ้าย",
          severity: "MAJOR",
          uri: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          mime: "image/jpeg",
          capturedAt: "2026-12-02T03:50:00Z",
          inspectorName: "สมชาย QC",
        },
        {
          id: "dv-1",
          unitId: "u1",
          kind: "VIDEO",
          role: "QC",
          roundNo: 1,
          cycleNo: 1,
          modelCode: "XM-2525",
          serialPump: "SN69/00194",
          itemSeq: 4,
          topicCode: "T04",
          itemTitle: "เสียงเดินเครื่อง",
          defectCode: "DEF0099",
          defectName: "เสียงดังผิดปกติ",
          part: "หัวปั๊ม",
          severity: "CRITICAL",
          uri: "/media/vid1.mp4",
          mime: "video/mp4",
          capturedAt: "2026-12-02T03:52:00Z",
          inspectorName: "สมชาย QC",
        },
      ],
      unitPhotos: [
        {
          id: "up-1",
          unitId: "u1",
          role: "QC",
          roundNo: 2,
          cycleNo: 1,
          modelCode: "XM-2525",
          serialPump: "SN69/00194",
          serialMotor: "M-001",
          result: "PASS",
          slot: "FRONT",
          caption: "ด้านหน้าตัวเครื่อง",
          uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          mime: "image/png",
          capturedAt: "2026-12-02T04:10:00Z",
          inspectorName: "สมชาย QC",
        },
      ],
    };

    const buf = buildInspectionReportExcel(reportWithPhotos);
    const entries = readZipEntries(buf);

    expect(entries["xl/workbook.xml"]).toContain("รูปหลักฐาน (Evidence)");
    expect(entries["[Content_Types].xml"]).toContain('Extension="jpeg" ContentType="image/jpeg"');
    expect(entries["[Content_Types].xml"]).toContain('Extension="png" ContentType="image/png"');
    expect(entries["[Content_Types].xml"]).toContain('PartName="/xl/drawings/drawing1.xml"');
    expect(entries["xl/worksheets/sheet3.xml"]).toContain('<drawing r:id="rId1"/>');
    expect(entries["xl/worksheets/sheet3.xml"]).toContain("VID-01");
    expect(entries["xl/worksheets/sheet3.xml"]).toContain("ด้านหน้าตัวเครื่อง");
    expect(entries["xl/worksheets/_rels/sheet3.xml.rels"]).toContain("../drawings/drawing1.xml");
    expect(entries["xl/drawings/drawing1.xml"]).toContain("<xdr:oneCellAnchor>");
    expect(entries["xl/drawings/_rels/drawing1.xml.rels"]).toContain("../media/image1.jpeg");
    expect(entries["xl/drawings/_rels/drawing1.xml.rels"]).toContain("../media/image2.png");
    expect(entries["xl/media/image1.jpeg"]).toBeDefined();
    expect(entries["xl/media/image2.png"]).toBeDefined();

    // When includePhotos is false, embedded images are omitted cleanly
    const bufNoPhotos = buildInspectionReportExcel(reportWithPhotos, { includePhotos: false });
    const entriesNoPhotos = readZipEntries(bufNoPhotos);
    expect(entriesNoPhotos["xl/media/image1.jpeg"]).toBeUndefined();
    expect(entriesNoPhotos["xl/drawings/drawing1.xml"]).toBeUndefined();
  });
});

describe("Excel Export API Routes", () => {
  it("enforces auth and returns 404 for unknown plans on /api/plans/[id]/report/excel", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const unauth = await exportPlanExcel(new Request("http://localhost:3000/api/plans/1/report/excel"), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(unauth.status).toBe(401);

    mocks.getCurrentUser.mockResolvedValue(qcHead);
    mocks.loadInspectionReport.mockResolvedValue(null);
    const missing = await exportPlanExcel(new Request("http://localhost:3000/api/plans/999/report/excel"), {
      params: Promise.resolve({ id: "999" }),
    });
    expect(missing.status).toBe(404);
  });

  it("streams a valid .xlsx file and records an audit event on /api/plans/[id]/report/excel", async () => {
    const res = await exportPlanExcel(new Request("http://localhost:3000/api/plans/1/report/excel"), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(res.headers.get("content-disposition")).toContain("QIR_QP-2612-0001_XM-2525.xlsx");

    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "report.export_excel", entity: { type: "plans", id: "1" } }),
      expect.anything(),
    );
  });

  it("exports filtered reports index via /api/reports/export and forwards filter params", async () => {
    const res = await exportReportsExcel(
      new Request("http://localhost:3000/api/reports/export?status=QA&vendorId=2&overdue=1"),
    );
    expect(res.status).toBe(200);
    expect(mocks.loadReportsList).toHaveBeenCalledWith({
      q: undefined,
      status: "QA",
      vendorId: 2,
      modelId: undefined,
      pumpTypeId: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      overdueOnly: true,
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "reports.export_excel" }),
      expect.anything(),
    );
  });
});

it("adds a correction history sheet only when history was selected", () => {
  const corrected = buildInspectionReportExcel({
    ...sampleReport,
    qcCorrections: [{
      id: "1", planNo: "QP-2612-0001", serialPump: "SN-1", at: "2026-12-01T10:00:00Z",
      roundNo: 1, itemTitle: "ตรวจ", actor: "DEV", reason: "แก้ตามหลักฐาน <1>",
    }],
  });
  expect(readZipEntries(buildInspectionReportExcel(sampleReport))["xl/workbook.xml"]).not.toContain("เหตุผลการแก้ไข QC");
  const files = readZipEntries(corrected);
  expect(files["xl/workbook.xml"]).toContain("เหตุผลการแก้ไข QC");
  expect(Object.values(files).join("\n")).toContain("แก้ตามหลักฐาน &lt;1&gt;");
});
