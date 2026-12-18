import { inflateRawSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  actorIdOf: vi.fn(),
  resolveActorId: vi.fn(),
  getInspectionStore: vi.fn(),
  getPlanStore: vi.fn(),
  beginAdminCorrectionSession: vi.fn(),
  cancelAdminCorrectionSession: vi.fn(),
  submitAdminCorrectionFlow: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/audit", () => ({
  audit: mocks.audit,
  auditContext: () => ({ ip: "10.0.0.50", userAgent: "vitest-e2e" }),
}));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true }));
vi.mock("@/lib/db/actor", () => ({ resolveActorId: mocks.resolveActorId }));
vi.mock("@/lib/inspections/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/inspections/api")>("@/lib/inspections/api");
  return {
    ...actual,
    actorIdOf: mocks.actorIdOf,
  };
});
vi.mock("@/lib/inspections/runtime", () => ({
  getInspectionStore: mocks.getInspectionStore,
}));
vi.mock("@/lib/plans/runtime", () => ({
  getPlanStore: mocks.getPlanStore,
}));
vi.mock("@/lib/db/inspection-correction", () => ({
  loadInspectionCorrection: vi.fn(),
  correctInspectionItem: vi.fn(),
  beginAdminCorrectionSession: mocks.beginAdminCorrectionSession,
  cancelAdminCorrectionSession: mocks.cancelAdminCorrectionSession,
  submitAdminCorrectionFlow: mocks.submitAdminCorrectionFlow,
}));

import { GET as getRework, POST as postRework } from "@/app/api/inspections/[id]/rework/route";
import { POST as postCorrection } from "@/app/api/plans/[id]/inspections/[inspectionId]/correction/route";
import { POST as postSubmitToQa } from "@/app/api/plans/[id]/submit-to-qa/route";
import {
  ADMIN_DECISION_LABELS,
  ADMIN_EDITING_TTL_MS,
  ADMIN_STATUS_LABELS,
  resolveUnitAdminStatus,
} from "@/lib/inspections/correction";
import type { ReworkDetails, UnitAdminStatusInfo } from "@/lib/inspections/types";
import { loadJobs } from "@/lib/plans/jobs";
import { buildReportEmailHtml } from "@/lib/reports/email";
import { buildInspectionReportExcel, buildReportsIndexExcel } from "@/lib/reports/excel";
import { renderInspectionReportA4BodyHtml } from "@/lib/reports/pdf";
import type { InspectionReportData, ReportQcCorrection, ReportsListItem, ReportUnitItem } from "@/lib/reports/types";

/** Minimal ZIP reader to decompress generated .xlsx worksheets and shared strings. */
function readZipXml(buf: Buffer): string {
  const chunks: string[] = [];
  let pos = 0;
  while (pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50) {
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (name.endsWith(".xml")) {
      chunks.push(inflateRawSync(compData).toString("utf8"));
    }
    pos = dataStart + compSize;
  }
  return chunks.join("\n");
}

const adminUser = {
  id: "1",
  employeeCode: "ADM0001",
  fullName: "ผู้ดูแลระบบ",
  roles: ["ADMIN" as const],
  mustChangePassword: false,
};

const qcInspectorUser = {
  id: "25",
  employeeCode: "F0025",
  fullName: "สมชาย ใจดี",
  roles: ["QC_INSPECTOR" as const],
  mustChangePassword: false,
};

const qcHeadUser = {
  id: "11",
  employeeCode: "QCH001",
  fullName: "หัวหน้า QC",
  roles: ["QC_HEAD" as const],
  mustChangePassword: false,
};

const UNIT_ID = "11111111-2222-3333-4444-555555555555";
const ITEM_RESULT_ID = "22222222-3333-4444-5555-666666666666";
const CHILD_UNIT_ID = "66666666-7777-8888-9999-000000000000";
const QC_WO_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function buildSampleReport(
  unitOverrides: Partial<ReportUnitItem>,
  corrections: ReportQcCorrection[] = [],
): InspectionReportData {
  return {
    plan: {
      id: 42,
      planNo: "QP-2612-0042",
      status: "QC_IN_PROGRESS",
      createdAt: "2026-12-10T08:00:00Z",
      updatedAt: "2026-12-16T01:00:00Z",
      docNo: "INV-2612-42",
      docType: "INVOICE",
      department: "408",
      vendorName: "PUMA Factory",
      vendorCode: "PM",
      modelCode: "XM-2525",
      fgCode: "FG1004-000061",
      modelDescription: "ROTARY 25 L.",
      brandName: "PUMA",
      brandGroup: "PUMA",
      pumpType: "Rotary",
      lotQty: 10,
      qcRequired: 2,
      qcDoneTotal: 2,
      qaRequired: 1,
      qaDoneTotal: 1,
      aqlLevel: "II",
      aqlSampleSize: 1,
      aqlAcceptNum: 0,
      aqlRejectNum: 1,
    },
    qcSummary: {
      totalInspected: 2,
      passCount: 1,
      concessionCount: 0,
      reworkCount: 1,
      rejectCount: 0,
      firstTimePassRate: 50,
    },
    qaSummary: {
      totalSampled: 1,
      passCount: 1,
      rejectCount: 0,
      decision: "ACCEPT",
      sampledSerials: ["SN-E2E-001"],
    },
    defectBreakdown: [],
    inspectedUnits: [
      {
        id: UNIT_ID,
        serialPump: "SN-E2E-001",
        serialMotor: "MT-001",
        serialSupplier: null,
        role: "QC",
        cycleNo: 1,
        roundNo: 1,
        result: "PASS",
        status: "COMPLETED",
        failureDecision: null,
        inspectorName: "สมชาย ใจดี",
        completedAt: "2026-12-15T09:00:00Z",
        defectsList: null,
        ...unitOverrides,
      },
    ],
    defectPhotos: [],
    unitPhotos: [],
    approvals: [],
    qcCorrections: corrections,
  };
}

function makeSameOriginPost(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      host: "localhost:3000",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Admin Checklist Correction & Rework — End-to-End Multi-Surface Lifecycle", () => {
  it("Phase 1 (กำลังแก้ไขโดย Admin): starts live session, blocks premature Submit-to-QA, expires stale locks, and renders across Excel/PDF/Email", async () => {
    // 1. Admin enters correction runner -> POST begin_edit
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.actorIdOf.mockResolvedValue("1");
    mocks.beginAdminCorrectionSession.mockResolvedValue({
      status: 200,
      message: "เริ่มสถานะกำลังแก้ไขโดย Admin",
    });

    const beginRes = await postCorrection(
      makeSameOriginPost(
        `http://localhost:3000/api/plans/42/inspections/${UNIT_ID}/correction`,
        { mode: "begin_edit" },
      ),
      { params: Promise.resolve({ id: "42", inspectionId: UNIT_ID }) },
    );
    expect(beginRes.status).toBe(200);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/plans/42/report");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/reports");

    // 2. Unit flags resolve to Phase 1 EDITING while fresh, and auto-expire after 4h TTL
    const nowMs = Date.parse("2026-12-16T02:00:00.000Z");
    const liveFlags = JSON.stringify({
      adminEditing: {
        actorId: "1",
        actorName: "ผู้ดูแลระบบ",
        startedAt: "2026-12-16T01:55:00.000Z",
        updatedAt: "2026-12-16T01:58:00.000Z",
      },
    });
    const phase1Status = resolveUnitAdminStatus(liveFlags, { now: new Date(nowMs) });
    expect(phase1Status).toMatchObject({
      phase: "EDITING",
      label: ADMIN_STATUS_LABELS.EDITING,
      actorName: "ผู้ดูแลระบบ",
    });

    const expiredStatus = resolveUnitAdminStatus(liveFlags, {
      now: new Date(nowMs + ADMIN_EDITING_TTL_MS + 60_000),
    });
    expect(expiredStatus).toBeNull();

    // 3. QC Head trying to Submit Plan to QA while Admin is editing gets blocked with 409
    mocks.getCurrentUser.mockResolvedValue(qcHeadUser);
    mocks.resolveActorId.mockResolvedValue("11");
    mocks.getPlanStore.mockReturnValue({
      getPlan: vi.fn().mockResolvedValue({
        id: 42,
        planNo: "QP-2612-0042",
        status: "QC_IN_PROGRESS",
        qcDoneTotal: 2,
        qcRequired: 2,
      }),
      workOrdersOf: vi.fn().mockResolvedValue([
        { id: QC_WO_ID, type: "QC", status: "SUBMITTED", qtyNeed: 2, qtyDone: 2 },
      ]),
    });
    mocks.getInspectionStore.mockReturnValue({
      getPlanInspectionSummary: vi.fn().mockResolvedValue({
        totalCompleted: 2,
        passCount: 2,
        concessionCount: 0,
        reworkPendingCount: 0,
        rejectedCount: 0,
        adminEditingCount: 1,
        adminReworkCount: 0,
      }),
    });

    const submitQaRes = await postSubmitToQa(
      makeSameOriginPost("http://localhost:3000/api/plans/42/submit-to-qa", {}),
      { params: Promise.resolve({ id: "42" }) },
    );
    expect(submitQaRes.status).toBe(409);
    const submitQaJson = (await submitQaRes.json()) as { message: string };
    expect(submitQaJson.message).toContain("กำลังแก้ไขเช็กลิสต์โดย Admin");

    // 4. Phase 1 status renders consistently across Excel, PDF print HTML, and Email HTML
    const reportPhase1 = buildSampleReport({ adminStatus: phase1Status! });
    const excelXml = readZipXml(buildInspectionReportExcel(reportPhase1, { includePhotos: false }));
    const pdfHtml = renderInspectionReportA4BodyHtml(reportPhase1, { includePhotos: false });
    const emailHtml = buildReportEmailHtml({
      reports: [reportPhase1],
      note: null,
      senderName: "ผู้ดูแลระบบ",
      senderCode: "ADM0001",
      originUrl: "http://localhost:3000",
      attachmentNames: [],
    });

    expect(excelXml).toContain(ADMIN_STATUS_LABELS.EDITING);
    expect(pdfHtml).toContain(ADMIN_STATUS_LABELS.EDITING);
    expect(emailHtml).toContain(ADMIN_STATUS_LABELS.EDITING);

    // 5. Admin clicks Cancel/Exit -> POST cancel_edit clears session cleanly
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.cancelAdminCorrectionSession.mockResolvedValue({
      status: 200,
      message: "ยกเลิกสถานะกำลังแก้ไขแล้ว",
    });
    const cancelRes = await postCorrection(
      makeSameOriginPost(
        `http://localhost:3000/api/plans/42/inspections/${UNIT_ID}/correction`,
        { mode: "cancel_edit" },
      ),
      { params: Promise.resolve({ id: "42", inspectionId: UNIT_ID }) },
    );
    expect(cancelRes.status).toBe(200);
  });

  it("Phase 2 (สั่ง Rework -> QC ตรวจซ้ำ -> ตรวจซ้ำแล้ว): routes QA/QC unit to QC Inspector Jobs + Rework API and syncs Reports/Excel/PDF/Email", async () => {
    // 1. Admin edits a completed QA unit on a COMPLETED (locked) plan and orders REWORK assigned to QC Inspector #25
    mocks.getCurrentUser.mockResolvedValue(adminUser);
    mocks.actorIdOf.mockResolvedValue("1");
    mocks.submitAdminCorrectionFlow.mockResolvedValue({
      status: 200,
      message: "บันทึกการแก้ไขเช็กลิสต์และเปิดใบงานตรวจซ้ำ Rework ให้ QC เรียบร้อย",
      nextPlanStatus: "QC_IN_PROGRESS",
      reworkOpened: true,
      assignedInspectorName: "สมชาย ใจดี",
      qcWoNo: "QP-2612-0042-1",
    });

    const submitRes = await postCorrection(
      makeSameOriginPost(
        `http://localhost:3000/api/plans/42/inspections/${UNIT_ID}/correction`,
        {
          mode: "submit_flow",
          revision: "a".repeat(64),
          decision: "REWORK",
          assignedInspectorId: "25",
          reason: "ตรวจพบแรงดันตัดช้ากว่าสเปก สั่งให้ QC ทดสอบและปรับตั้งซ้ำ",
          items: [
            {
              itemResultId: ITEM_RESULT_ID,
              itemId: 101,
              status: "FAIL",
              value: "9.2",
              remark: "เกินค่ากำหนด",
              defects: [{ defectId: 19, causeTag: "INTERNAL" }],
            },
          ],
          unitPhotos: [],
        },
      ),
      { params: Promise.resolve({ id: "42", inspectionId: UNIT_ID }) },
    );
    expect(submitRes.status).toBe(200);
    const submitJson = (await submitRes.json()) as {
      status: string;
      nextPlanStatus: string;
      reworkOpened: boolean;
      assignedInspectorName: string;
      qcWoNo: string;
    };
    expect(submitJson).toMatchObject({
      status: "done",
      nextPlanStatus: "QC_IN_PROGRESS",
      reworkOpened: true,
      assignedInspectorName: "สมชาย ใจดี",
      qcWoNo: "QP-2612-0042-1",
    });

    // 2. Parent unit flags now resolve to Phase 2 REWORK_PENDING
    const adminOrderFlags = JSON.stringify({
      adminOrder: {
        kind: "REWORK",
        orderedBy: "ผู้ดูแลระบบ",
        orderedById: "1",
        orderedAt: "2026-12-16T02:10:00.000Z",
        reason: "ตรวจพบแรงดันตัดช้ากว่าสเปก สั่งให้ QC ทดสอบและปรับตั้งซ้ำ",
        assignedInspectorId: "25",
        assignedInspectorName: "สมชาย ใจดี",
        qcWorkOrderId: QC_WO_ID,
        qcWoNo: "QP-2612-0042-1",
        previousPlanStatus: "COMPLETED",
      },
    });
    const phase2Pending = resolveUnitAdminStatus(adminOrderFlags, {
      hasChildInspection: false,
      action: "REWORK",
    });
    expect(phase2Pending).toMatchObject({
      phase: "REWORK_PENDING",
      label: ADMIN_STATUS_LABELS.REWORK_PENDING,
      assignedInspectorId: "25",
      assignedInspectorName: "สมชาย ใจดี",
      qcWorkOrderId: QC_WO_ID,
    });

    // 3. QC Inspector opens "งานของฉัน" (/jobs, side="QC"): even though parent row had role="QA",
    //    `adminOrder` routes the Rework job straight into QC Inspector's jobs & rework count!
    mocks.resolveActorId.mockResolvedValue("25");
    mocks.getPlanStore.mockReturnValue({
      jobs: vi.fn().mockImplementation((_actorId: string | null, opts?: { activeOnly?: boolean }) =>
        Promise.resolve(
          opts?.activeOnly
            ? [
                {
                  id: QC_WO_ID,
                  planId: 42,
                  woNo: "QP-2612-0042-1",
                  type: "QC",
                  calledQty: 2,
                  calledDate: "2026-12-10",
                  qtyNeed: 2,
                  qtyDone: 2,
                  status: "IN_PROGRESS",
                  modelCode: "XM-2525",
                  description: "ROTARY 25 L.",
                  docType: "INVOICE",
                  docNo: "INV-2612-42",
                  vendorName: "PUMA Factory",
                  assignees: [{ userId: "25", name: "สมชาย ใจดี", targetQty: 2 }],
                },
              ]
            : [],
        ),
      ),
    });
    mocks.getInspectionStore.mockReturnValue({
      getPendingReworks: vi.fn().mockResolvedValue([
        {
          id: UNIT_ID,
          workOrderId: QC_WO_ID,
          woNo: "QP-2612-0042-1",
          planId: 42,
          planNo: "QP-2612-0042",
          modelCode: "XM-2525",
          description: "ROTARY 25 L.",
          serialPump: "SN-E2E-001",
          roundNo: 1,
          failedItemCount: 1,
          defectNames: "แรงดันตัดช้า",
          role: "QA",
          submittedAt: "2026-12-15T10:00:00Z",
          inspectorId: "25",
          inspectorName: "สมชาย ใจดี",
          adminOrder: phase2Pending!,
        },
      ]),
      getWorkOrdersProgress: vi.fn().mockResolvedValue(new Map()),
    });

    const qcJobs = await loadJobs(qcInspectorUser, "mine", "QC");
    expect(qcJobs.reworks).toHaveLength(1);
    expect(qcJobs.reworks[0].serialPump).toBe("SN-E2E-001");
    expect(qcJobs.reworks[0].adminOrder?.label).toBe(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(qcJobs.jobs[0].reworkCount).toBe(1);

    // 4. Phase 2 REWORK_PENDING renders across Reports Index Excel, Single Report Excel, PDF HTML, and Email HTML
    const correctionEntry: ReportQcCorrection = {
      id: "9001",
      planNo: "QP-2612-0042",
      at: "2026-12-16T02:10:00.000Z",
      actor: "ผู้ดูแลระบบ",
      serialPump: "SN-E2E-001",
      roundNo: 1,
      itemTitle: "ตรวจแรงดันตัด Pressure Switch",
      reason: "ตรวจพบแรงดันตัดช้ากว่าสเปก สั่งให้ QC ทดสอบและปรับตั้งซ้ำ",
      decisionLabel: ADMIN_DECISION_LABELS.REWORK,
      assignedInspectorName: "สมชาย ใจดี",
    };
    const reportPhase2 = buildSampleReport(
      {
        result: "NOT_PASSED",
        failureDecision: "REWORK",
        defectsList: "แรงดันตัดช้า (MAJOR)",
        adminStatus: phase2Pending!,
      },
      [correctionEntry],
    );
    const listItem: ReportsListItem = {
      id: 42,
      planNo: "QP-2612-0042",
      docNo: "INV-2612-42",
      docType: "INVOICE",
      vendorId: 5,
      vendorName: "PUMA Factory",
      modelId: 8,
      modelCode: "XM-2525",
      brandName: "PUMA",
      pumpTypeId: 2,
      pumpType: "Rotary",
      lotQty: 10,
      qcDoneTotal: 2,
      qcRequired: 2,
      qaDoneTotal: 1,
      qaRequired: 1,
      status: "QC_IN_PROGRESS",
      createdAt: "2026-12-10T08:00:00Z",
      qcCompletedAt: "2026-12-15T09:00:00Z",
      defectsCount: 1,
      ageDays: 4,
      adminEditingCount: 0,
      adminReworkCount: 1,
    };

    const indexExcelXml = readZipXml(buildReportsIndexExcel([listItem]));
    const planExcelXml = readZipXml(buildInspectionReportExcel(reportPhase2, { includePhotos: false }));
    const pdfPhase2Html = renderInspectionReportA4BodyHtml(reportPhase2, { includePhotos: false });
    const emailPhase2Html = buildReportEmailHtml({
      reports: [reportPhase2],
      note: "แจ้งผลการสั่งตรวจซ้ำโดย Admin",
      senderName: "ผู้ดูแลระบบ",
      senderCode: "ADM0001",
      originUrl: "http://localhost:3000",
      attachmentNames: [],
    });

    expect(indexExcelXml).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(planExcelXml).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(planExcelXml).toContain(ADMIN_DECISION_LABELS.REWORK);
    expect(pdfPhase2Html).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(pdfPhase2Html).toContain("สมชาย ใจดี");
    expect(emailPhase2Html).toContain(ADMIN_STATUS_LABELS.REWORK_PENDING);
    expect(emailPhase2Html).toContain("สมชาย ใจดี");

    // 5. QC Inspector opens GET /api/inspections/[id]/rework & submits POST /api/inspections/[id]/rework
    //    (even when parent row was role="QA", `adminOrder` authorizes QC Inspector!)
    const reworkDetails: ReworkDetails = {
      inspection: {
        id: UNIT_ID,
        planId: 42,
        workOrderId: QC_WO_ID,
        role: "QA",
        cycleNo: 1,
        roundNo: 1,
        inspectionNo: 1,
        serialPump: "SN-E2E-001",
        serialMotor: "MT-001",
        serialSupplier: null,
        serialEntryMode: "MANUAL",
        entryMode: "LIVE",
        inspectorId: "99",
        inspectorName: "วิภาวรรณ ศรีสุข",
        startedAt: new Date("2026-12-15T09:50:00Z"),
        submittedAt: new Date("2026-12-15T10:00:00Z"),
        result: "NOT_PASSED",
        action: "REWORK",
        suggestedAction: "REWORK",
        status: "COMPLETED",
      },
      planNo: "QP-2612-0042",
      modelCode: "XM-2525",
      description: "ROTARY 25 L.",
      failedItems: [],
      previousAnswers: { 101: { status: "NORMAL", value: "8.0" } },
      adminOrder: phase2Pending!,
    };

    const submitReworkMock = vi.fn().mockResolvedValue({
      kind: "saved",
      inspection: {
        ...reworkDetails.inspection,
        id: CHILD_UNIT_ID,
        roundNo: 2,
        inspectorId: "25",
        result: "PASS",
        action: null,
        suggestedAction: null,
      },
      qtyDone: 2,
      qtyNeed: 2,
    });

    mocks.getCurrentUser.mockResolvedValue(qcInspectorUser);
    mocks.actorIdOf.mockResolvedValue("25");
    mocks.getInspectionStore.mockReturnValue({
      getReworkDetails: vi.fn().mockResolvedValue(reworkDetails),
      submitRework: submitReworkMock,
    });

    const getReworkRes = await getRework(
      new Request(`http://localhost:3000/api/inspections/${UNIT_ID}/rework`),
      { params: Promise.resolve({ id: UNIT_ID }) },
    );
    expect(getReworkRes.status).toBe(200);

    const postReworkRes = await postRework(
      makeSameOriginPost(`http://localhost:3000/api/inspections/${UNIT_ID}/rework`, {
        answers: {
          101: {
            status: "NORMAL",
            fixes: [],
            defects: [],
            photos: [],
            video: null,
            remark: "ปรับตั้ง Pressure Switch ใหม่เป็น 8.0 bar",
          },
        },
        unitPhotos: [],
      }),
      { params: Promise.resolve({ id: UNIT_ID }) },
    );
    expect(postReworkRes.status).toBe(200);
    expect(submitReworkMock).toHaveBeenCalledTimes(1);

    // QA-returned Rework (without adminOrder) is also fixed by QC, while unrelated roles remain blocked with 403
    mocks.getInspectionStore.mockReturnValue({
      getReworkDetails: vi.fn().mockResolvedValue({ ...reworkDetails, adminOrder: undefined }),
    });
    const allowedQcForQaReworkRes = await getRework(
      new Request(`http://localhost:3000/api/inspections/${UNIT_ID}/rework`),
      { params: Promise.resolve({ id: UNIT_ID }) },
    );
    expect(allowedQcForQaReworkRes.status).toBe(200);

    mocks.getCurrentUser.mockResolvedValue({ ...qcInspectorUser, roles: ["VIEWER"] });
    const forbiddenViewerReworkRes = await getRework(
      new Request(`http://localhost:3000/api/inspections/${UNIT_ID}/rework`),
      { params: Promise.resolve({ id: UNIT_ID }) },
    );
    expect(forbiddenViewerReworkRes.status).toBe(403);

    // 6. After Round 2 completes: both parent (`hasChildInspection: true`) and Round 2 child (`adminOrderCompleted`)
    //    resolve to `REWORK_COMPLETED` (`ตรวจซ้ำแล้ว · คำสั่ง Admin`) across Excel/PDF/Email!
    expect(
      resolveUnitAdminStatus(adminOrderFlags, { hasChildInspection: true, action: "REWORK" }),
    ).toMatchObject({
      phase: "REWORK_COMPLETED",
      label: ADMIN_STATUS_LABELS.REWORK_COMPLETED,
    });

    const childFlags = JSON.stringify({
      adminOrderCompleted: {
        orderedBy: "ผู้ดูแลระบบ",
        orderedAt: "2026-12-16T02:10:00.000Z",
        reason: "ตรวจพบแรงดันตัดช้ากว่าสเปก สั่งให้ QC ทดสอบและปรับตั้งซ้ำ",
        completedBy: "สมชาย ใจดี",
        completedAt: "2026-12-16T02:25:00.000Z",
      },
    });
    const phase2Done: UnitAdminStatusInfo | null = resolveUnitAdminStatus(childFlags, {
      hasChildInspection: false,
      action: null,
    });
    expect(phase2Done).toMatchObject({
      phase: "REWORK_COMPLETED",
      label: ADMIN_STATUS_LABELS.REWORK_COMPLETED,
      actorName: "ผู้ดูแลระบบ",
    });

    const reportDone = buildSampleReport({
      id: CHILD_UNIT_ID,
      roundNo: 2,
      result: "PASS",
      failureDecision: null,
      adminStatus: phase2Done!,
    });
    expect(readZipXml(buildInspectionReportExcel(reportDone, { includePhotos: false }))).toContain(
      ADMIN_STATUS_LABELS.REWORK_COMPLETED,
    );
    expect(renderInspectionReportA4BodyHtml(reportDone, { includePhotos: false })).toContain(
      ADMIN_STATUS_LABELS.REWORK_COMPLETED,
    );
    expect(
      buildReportEmailHtml({
        reports: [reportDone],
        note: null,
        senderName: "ผู้ดูแลระบบ",
      senderCode: "ADM0001",
        originUrl: "http://localhost:3000",
        attachmentNames: [],
      }),
    ).toContain(ADMIN_STATUS_LABELS.REWORK_COMPLETED);
  });

  it("Direct Admin Decision (PASS / CONCESSION / REJECT): renders แก้ไขผลโดย Admin consistently across Excel, PDF, and Email", () => {
    const adjustedFlags = JSON.stringify({
      adminOrder: {
        kind: "CONCESSION",
        orderedBy: "ผู้ดูแลระบบ",
        orderedById: "1",
        orderedAt: "2026-12-16T02:30:00.000Z",
        reason: "รอยสีภายนอกเล็กน้อย ฝ่ายวิศวกรรมอนุมัติอนุโลมตามใบแจ้ง",
      },
    });
    const adjustedStatus = resolveUnitAdminStatus(adjustedFlags, {
      hasChildInspection: false,
      action: null,
    });
    expect(adjustedStatus).toMatchObject({
      phase: "ADJUSTED",
      label: ADMIN_STATUS_LABELS.ADJUSTED,
      decision: "CONCESSION",
    });

    const reportAdjusted = buildSampleReport({
      result: "CONCESSION",
      failureDecision: null,
      adminStatus: adjustedStatus!,
    });

    expect(
      readZipXml(buildInspectionReportExcel(reportAdjusted, { includePhotos: false })),
    ).toContain(ADMIN_STATUS_LABELS.ADJUSTED);
    expect(renderInspectionReportA4BodyHtml(reportAdjusted, { includePhotos: false })).toContain(
      ADMIN_STATUS_LABELS.ADJUSTED,
    );
    expect(
      buildReportEmailHtml({
        reports: [reportAdjusted],
        note: null,
        senderName: "ผู้ดูแลระบบ",
      senderCode: "ADM0001",
        originUrl: "http://localhost:3000",
        attachmentNames: [],
      }),
    ).toContain(ADMIN_STATUS_LABELS.ADJUSTED);
  });
});
