import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  resolveActorId: vi.fn(),
  loadReportsList: vi.fn(),
  loadInspectionReport: vi.fn(),
  loadInspectionReportOverview: vi.fn(),
  loadInspectionReportDetails: vi.fn(),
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
vi.mock("@/lib/reports/inspection-report", () => ({
  loadReportsList: mocks.loadReportsList,
  loadInspectionReport: mocks.loadInspectionReport,
  loadInspectionReportOverview: mocks.loadInspectionReportOverview,
  loadInspectionReportDetails: mocks.loadInspectionReportDetails,
  savePlanDefectSummaries: mocks.savePlanDefectSummaries,
}));

import { GET as getReport, PUT as saveReportSummaries } from "@/app/api/plans/[id]/report/route";
import { GET as getReportsList } from "@/app/api/reports/route";
import {
  computeDefectSampleMetrics,
  getReportSlaState,
  parseDefectSummaryPayload,
  parseReportDateParam,
  parseReportIdParam,
} from "@/lib/reports/metrics";

const qcHead = {
  id: "1",
  employeeCode: "F0001",
  fullName: "QC Head",
  roles: ["QC_HEAD"],
  mustChangePassword: false,
};

const purchasing = {
  id: "3",
  employeeCode: "P0001",
  fullName: "Purchasing",
  roles: ["PURCHASING"],
  mustChangePassword: false,
};

const outsider = {
  id: "2",
  employeeCode: "GUEST",
  fullName: "Guest",
  roles: ["GUEST"],
  mustChangePassword: false,
};

const sampleReport = {
  plan: {
    id: 1,
    planNo: "QP-2611-0001",
    status: "COMPLETED",
    createdAt: "2026-11-16T10:00:00",
    updatedAt: "2026-11-16T12:00:00",
    docNo: "RL2607006-1",
    docType: "INVOICE",
    department: null,
    vendorName: "NINGBO",
    vendorCode: "CN",
    modelCode: "XM2530",
    fgCode: "FG1004-000678",
    modelDescription: "Air Compressor 30L",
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
    passCount: 3,
    concessionCount: 0,
    reworkCount: 0,
    rejectCount: 0,
    firstTimePassRate: 100,
  },
  qaSummary: {
    totalSampled: 3,
    passCount: 3,
    rejectCount: 0,
    decision: "ACCEPT",
    sampledSerials: ["SN-001", "SN-002", "SN-003"],
  },
  defectBreakdown: [],
  defectPhotos: [],
  inspectedUnits: [],
  approvals: [
    {
      role: "PREPARED_BY",
      title: "ผู้ตรวจสอบคุณภาพ (QC Inspector)",
      name: "Inspector",
      employeeCode: "QC01",
      signedAt: "2026-11-16T10:00:00",
      status: "APPROVED",
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue(qcHead);
  mocks.resolveActorId.mockResolvedValue("77");
  mocks.loadReportsList.mockResolvedValue({
    reports: [],
    total: 0,
    counts: { all: 0, completed: 0, qaPending: 0, qcInProgress: 0, overdue: 0 },
    options: { vendors: [], models: [], pumpTypes: [] },
  });
  mocks.loadInspectionReport.mockResolvedValue(sampleReport);
  mocks.savePlanDefectSummaries.mockResolvedValue({ kind: "saved", planNo: "QP-2611-0001" });
});

describe("QIR Excel sample formula & summary payload validation (UAT Slide 5)", () => {
  it("computes exact occurrence rate and expected lot count from Slide 5 example (lot 15, sample 3)", () => {
    expect(
      computeDefectSampleMetrics({ affectedUnitsCount: 2, sampleCount: 3, lotQty: 15 }),
    ).toEqual({
      sampleCount: 3,
      occurrenceRatePercent: 67,
      expectedLotCount: 10,
    });

    expect(
      computeDefectSampleMetrics({ affectedUnitsCount: 1, sampleCount: 3, lotQty: 15 }),
    ).toEqual({
      sampleCount: 3,
      occurrenceRatePercent: 33,
      expectedLotCount: 5,
    });
  });

  it("validates and normalizes per-defect rework summary payloads", () => {
    const valid = parseDefectSummaryPayload({
      items: [
        {
          defectId: "5",
          fixMethod: " เช็ดทำความสะอาด ",
          recommendation: " ตรวจสอบก่อนแพ็ค ",
          materialCost: "1,250.5",
          partsCost: "",
          laborCost: 300,
        },
      ],
    });
    expect(valid).toEqual({
      ok: true,
      items: [
        {
          defectId: 5,
          fixMethod: "เช็ดทำความสะอาด",
          recommendation: "ตรวจสอบก่อนแพ็ค",
          materialCost: 1250.5,
          partsCost: null,
          laborCost: 300,
        },
      ],
    });

    expect(
      parseDefectSummaryPayload({
        items: [{ defectId: 5, laborCost: -10 }],
      }),
    ).toEqual({
      ok: false,
      message: "ค่าแรง Rework ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป",
    });
  });
});

describe("Reports API — Access Control, Delivery, & Defect Summary Saving", () => {
  it("rejects unauthenticated requests with 401", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const res = await getReportsList(new Request("http://localhost:3000/api/reports"));
    expect(res.status).toBe(401);
  });

  it("rejects unauthorized roles with 403", async () => {
    mocks.getCurrentUser.mockResolvedValue(outsider);
    const res = await getReportsList(new Request("http://localhost:3000/api/reports"));
    expect(res.status).toBe(403);
  });

  it("permits authorized roles to load reports list", async () => {
    const res = await getReportsList(new Request("http://localhost:3000/api/reports?q=CHEETAH"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      reports: [],
      total: 0,
      counts: { all: 0, completed: 0, qaPending: 0, qcInProgress: 0, overdue: 0 },
      options: { vendors: [], models: [], pumpTypes: [] },
    });
    expect(mocks.loadReportsList).toHaveBeenCalledWith({
      q: "CHEETAH",
      status: undefined,
      vendorId: undefined,
      modelId: undefined,
      pumpTypeId: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      overdueOnly: undefined,
    });
  });

  it("parses Vendor, Model, PumpType, date range, and SLA overdue query params cleanly", async () => {
    const res = await getReportsList(
      new Request(
        "http://localhost:3000/api/reports?q=SN69/00194&status=QA&vendorId=5&modelId=12&pumpTypeId=3&dateFrom=2026-11-01&dateTo=2026-12-10&overdue=1",
      ),
    );
    expect(res.status).toBe(200);
    expect(mocks.loadReportsList).toHaveBeenCalledWith({
      q: "SN69/00194",
      status: "QA",
      vendorId: 5,
      modelId: 12,
      pumpTypeId: 3,
      dateFrom: "2026-11-01",
      dateTo: "2026-12-10",
      overdueOnly: true,
    });
  });

  it("drops invalid filter query params safely without failing", async () => {
    const res = await getReportsList(
      new Request("http://localhost:3000/api/reports?vendorId=-1&modelId=abc&pumpTypeId=0&dateFrom=2026-02-31&dateTo=not-a-date&overdue=0"),
    );
    expect(res.status).toBe(200);
    expect(mocks.loadReportsList).toHaveBeenCalledWith({
      q: undefined,
      status: undefined,
      vendorId: undefined,
      modelId: undefined,
      pumpTypeId: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      overdueOnly: undefined,
    });
  });

  it("evaluates 7-day report SLA states and date/id param parsers accurately", () => {
    expect(getReportSlaState("COMPLETED", 20)).toBe("done");
    expect(getReportSlaState("CANCELLED", 20)).toBe("done");
    expect(getReportSlaState("QC_IN_PROGRESS", 3)).toBe("ok");
    expect(getReportSlaState("QA_PENDING", 5)).toBe("warning");
    expect(getReportSlaState("REPORT_REVIEW", 7)).toBe("warning");
    expect(getReportSlaState("QA_PENDING", 8)).toBe("overdue");

    expect(parseReportDateParam("2026-12-10")).toBe("2026-12-10");
    expect(parseReportDateParam("2026-02-30")).toBeUndefined();
    expect(parseReportDateParam("")).toBeUndefined();

    expect(parseReportIdParam("42")).toBe(42);
    expect(parseReportIdParam("0")).toBeUndefined();
    expect(parseReportIdParam("abc")).toBeUndefined();
  });

  it("returns 404 when plan id is invalid or not found", async () => {
    mocks.loadInspectionReport.mockResolvedValue(null);
    const res = await getReport(new Request("http://localhost:3000/api/plans/999/report"), {
      params: Promise.resolve({ id: "999" }),
    });
    expect(res.status).toBe(404);
  });

  it("loads inspection report data including fgCode for an existing plan", async () => {
    const res = await getReport(new Request("http://localhost:3000/api/plans/1/report"), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.plan.planNo).toBe("QP-2611-0001");
    expect(json.plan.fgCode).toBe("FG1004-000678");
    expect(json.qcSummary.firstTimePassRate).toBe(100);
    expect(json.qaSummary.decision).toBe("ACCEPT");
    expect(json.approvals).toHaveLength(1);
    expect(mocks.loadInspectionReport).toHaveBeenCalledWith(1);
  });

  it.each([
    ["overview", mocks.loadInspectionReportOverview, mocks.loadInspectionReportDetails],
    ["details", mocks.loadInspectionReportDetails, mocks.loadInspectionReportOverview],
  ])("loads only the requested %s section", async (section, selected, deferred) => {
    const payload = section === "overview"
      ? { plan: sampleReport.plan, qcSummary: sampleReport.qcSummary, defectBreakdown: [] }
      : { defectPhotos: [], inspectedUnits: [], approvals: sampleReport.approvals };
    selected.mockResolvedValue(payload);
    const res = await getReport(new Request(`http://localhost:3000/api/plans/4/report?section=${section}`), {
      params: Promise.resolve({ id: "4" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(payload);
    expect(selected).toHaveBeenCalledWith(4);
    expect(deferred).not.toHaveBeenCalled();
    expect(mocks.loadInspectionReport).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated details requests before loading evidence", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const res = await getReport(new Request("http://localhost:3000/api/plans/4/report?section=details"), {
      params: Promise.resolve({ id: "4" }),
    });
    expect(res.status).toBe(401);
    expect(mocks.loadInspectionReportDetails).not.toHaveBeenCalled();
  });

  it("rejects repeated report sections", async () => {
    const res = await getReport(new Request("http://localhost:3000/api/plans/4/report?section=details&section=overview"), {
      params: Promise.resolve({ id: "4" }),
    });
    expect(res.status).toBe(422);
  });

  it("saves defect summaries via PUT for QC/QA/Admin roles and forbids read-only roles", async () => {
    mocks.getCurrentUser.mockResolvedValue(purchasing);
    const forbidden = await saveReportSummaries(
      new Request("http://localhost:3000/api/plans/1/report", {
        method: "PUT",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ items: [] }),
      }),
      { params: Promise.resolve({ id: "1" }) },
    );
    expect(forbidden.status).toBe(403);
    expect(mocks.savePlanDefectSummaries).not.toHaveBeenCalled();

    mocks.getCurrentUser.mockResolvedValue(qcHead);
    const okRes = await saveReportSummaries(
      new Request("http://localhost:3000/api/plans/1/report", {
        method: "PUT",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({
          items: [
            {
              defectId: 12,
              fixMethod: "เช็ดทำความสะอาด",
              recommendation: "ระวังคราบน้ำมัน",
              materialCost: 50,
              partsCost: 0,
              laborCost: 120,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "1" }) },
    );
    expect(okRes.status).toBe(200);
    expect(mocks.savePlanDefectSummaries).toHaveBeenCalledWith(
      1,
      [
        {
          defectId: 12,
          fixMethod: "เช็ดทำความสะอาด",
          recommendation: "ระวังคราบน้ำมัน",
          materialCost: 50,
          partsCost: 0,
          laborCost: 120,
        },
      ],
      "77",
    );
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "report.defect_summary",
        entity: { type: "plans", id: "1" },
      }),
      expect.anything(),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/plans/1/report");
  });
});
