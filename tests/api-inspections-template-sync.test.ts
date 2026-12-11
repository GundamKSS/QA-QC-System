import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  audit: vi.fn(),
  revalidatePath: vi.fn(),
  resolveActorId: vi.fn(),
  findInspection: vi.fn(),
  getTemplate: vi.fn(),
  getLatestTemplateVersion: vi.fn(),
  getDraft: vi.fn(),
  syncInspectionTemplate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/audit", () => ({
  audit: mocks.audit,
  auditContext: () => ({ ip: "127.0.0.1", userAgent: "test-agent" }),
}));
vi.mock("@/lib/db/actor", () => ({ resolveActorId: mocks.resolveActorId }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true }));
vi.mock("@/lib/inspections/runtime", () => ({
  getInspectionStore: () => ({
    findInspection: mocks.findInspection,
    getTemplate: mocks.getTemplate,
    getLatestTemplateVersion: mocks.getLatestTemplateVersion,
    getDraft: mocks.getDraft,
    syncInspectionTemplate: mocks.syncInspectionTemplate,
  }),
}));

import { GET as getTemplateStatus } from "@/app/api/inspections/[id]/template-status/route";
import { POST as postSyncTemplate } from "@/app/api/inspections/[id]/sync-template/route";
import type { InspectionTemplateData, StoredInspection } from "@/lib/inspections/store";

const qcInspector = {
  id: "201",
  employeeCode: "QC001",
  fullName: "นายตรวจ หนึ่ง",
  roles: ["QC_INSPECTOR"],
  mustChangePassword: false,
};

const baseClaim: StoredInspection = {
  id: "11111111-1111-4111-8111-111111111111",
  planId: 6,
  workOrderId: "22222222-2222-4222-8222-222222222222",
  templateVersionId: 7,
  role: "QC",
  cycleNo: 1,
  roundNo: 1,
  inspectionNo: 1,
  serialPump: "SN001T",
  serialMotor: null,
  serialSupplier: null,
  serialEntryMode: "MANUAL",
  entryMode: "LIVE",
  inspectorId: "201",
  inspectorName: "นายตรวจ หนึ่ง",
  startedAt: new Date("2026-12-10T10:00:00Z"),
  submittedAt: null,
  result: null,
  action: null,
  suggestedAction: null,
  status: "IN_PROGRESS",
};

const templateV1: InspectionTemplateData = {
  template: { id: 4, code: "T0001", name: "Dev Test", role: "QC", versionId: 7, versionNo: 1 },
  items: [
    { id: 10, seq: 1, topicCode: "T1", title: "Test1", inputType: "PASS_FAIL", isRequired: true, videoRule: "NONE" },
  ],
  itemDefects: {
    10: [{ itemDefectId: 101, defectId: 1, code: "DEF01", nameTh: "รอยถลอก", severity: "MAJOR", disposition: "REWORK" }],
  },
  brandGroup: "OTHER",
  modelCode: "MODEL01",
  modelDescription: "Test Model 01",
  planNo: "QP-2612-0002",
  docNo: "INV-001",
};

const templateV2Same: InspectionTemplateData = {
  ...templateV1,
  template: { id: 4, code: "T0001", name: "Dev Test", role: "QC", versionId: 8, versionNo: 2 },
  items: [
    { id: 20, seq: 1, topicCode: "T1", title: "Test1", inputType: "PASS_FAIL", isRequired: true, videoRule: "NONE" },
  ],
  itemDefects: {
    20: [
      { itemDefectId: 201, defectId: 1, code: "DEF01", nameTh: "รอยถลอก", severity: "MAJOR", disposition: "REWORK" },
      { itemDefectId: 202, defectId: 2, code: "DEF02", nameTh: "รั่วซึม", severity: "MAJOR", disposition: "REWORK" },
    ],
  },
};

const templateDifferent: InspectionTemplateData = {
  ...templateV1,
  template: { id: 2, code: "PISTON", name: "ปั๊มลมลูกสูบ", role: "QC", versionId: 5, versionNo: 3 },
  items: [
    { id: 30, seq: 1, topicCode: "P1", title: "ตรวจถังลม", inputType: "PASS_FAIL", isRequired: true, videoRule: "NONE" },
  ],
  itemDefects: { 30: [] },
};

const ctx = (id = baseClaim.id) => ({ params: Promise.resolve({ id }) });

function postReq(body: unknown, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/sync-template`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "localhost:3000", origin },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue(qcInspector);
  mocks.resolveActorId.mockResolvedValue("201");
  mocks.findInspection.mockResolvedValue(baseClaim);
  mocks.getDraft.mockResolvedValue(null);
  mocks.syncInspectionTemplate.mockResolvedValue(true);
});

describe("GET /api/inspections/[id]/template-status", () => {
  it("returns 401 when signed out and 403 when lacking scan access", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    const res401 = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status`),
      ctx(),
    );
    expect(res401.status).toBe(401);

    mocks.getCurrentUser.mockResolvedValue({ ...qcInspector, roles: ["PURCHASING"] });
    const res403 = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status`),
      ctx(),
    );
    expect(res403.status).toBe(403);
  });

  it("returns 404 for another inspector's claim and 409 for completed inspections", async () => {
    mocks.findInspection.mockResolvedValue({ ...baseClaim, inspectorId: "999" });
    const res404 = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status`),
      ctx(),
    );
    expect(res404.status).toBe(404);

    mocks.findInspection.mockResolvedValue({ ...baseClaim, status: "COMPLETED" });
    const res409 = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status`),
      ctx(),
    );
    expect(res409.status).toBe(409);
  });

  it("reports up_to_date when current version matches latest version", async () => {
    mocks.getTemplate.mockResolvedValue(templateV1);
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 7,
      versionNo: 1,
      publishedAt: null,
      publishedByName: null,
    });

    const res = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status?currentVersionId=7`),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ kind: "up_to_date", diff: null });
  });

  it("reports same_template_updated with defect diff when Head QC publishes v2", async () => {
    mocks.getTemplate.mockImplementation((_planId: number, _role: string, versionId?: number) =>
      Promise.resolve(versionId === 8 ? templateV2Same : templateV1),
    );
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 8,
      versionNo: 2,
      publishedAt: "2026-12-10T10:10:00.000Z",
      publishedByName: "หัวหน้า QC",
    });

    const res = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status?currentVersionId=7`),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      kind: "same_template_updated",
      current: { templateId: 4, versionId: 7, versionNo: 1 },
      latest: { templateId: 4, versionId: 8, versionNo: 2, publishedByName: "หัวหน้า QC" },
      diff: { addedDefectCount: 1, addedItemCount: 0, affectedStepSeqs: [1] },
    });
  });

  it("reports different_template when model switched to another template", async () => {
    mocks.getTemplate.mockResolvedValue(templateDifferent);
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 7,
      versionNo: 1,
      publishedAt: null,
      publishedByName: null,
    });

    const res = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status?currentVersionId=5`),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      kind: "different_template",
      current: { templateId: 2, templateName: "ปั๊มลมลูกสูบ", versionNo: 3 },
      latest: { templateId: 4, templateName: "Dev Test", versionNo: 1 },
      diff: null,
    });
  });

  it("returns 503 on database error", async () => {
    const dbErr = Object.assign(new Error("connection lost"), { name: "ConnectionError", code: "ESOCKET" });
    mocks.findInspection.mockRejectedValue(dbErr);
    const res = await getTemplateStatus(
      new Request(`http://localhost:3000/api/inspections/${baseClaim.id}/template-status`),
      ctx(),
    );
    expect(res.status).toBe(503);
  });
});

describe("POST /api/inspections/[id]/sync-template", () => {
  it("rejects cross-origin requests with 403 and invalid mode with 422", async () => {
    const res403 = await postSyncTemplate(postReq({ mode: "merge" }, "https://evil.example"), ctx());
    expect(res403.status).toBe(403);

    const res422 = await postSyncTemplate(postReq({ mode: "invalid" }), ctx());
    expect(res422.status).toBe(422);
  });

  it("merges existing answers cleanly when updating same template v1 -> v2 and writes audit", async () => {
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 8,
      versionNo: 2,
    });
    mocks.getTemplate.mockImplementation((_planId: number, _role: string, versionId?: number) =>
      Promise.resolve(versionId === 8 ? templateV2Same : templateV1),
    );

    const res = await postSyncTemplate(
      postReq({
        mode: "merge",
        currentVersionId: 7,
        draft: {
          version: 2,
          currentItemId: 10,
          confirmedItemIds: [10],
          checksByItem: { 10: { "id:101": "PASS" } },
          answers: { 10: { status: "NORMAL" } },
          updatedAt: "2026-12-10T10:05:00.000Z",
        },
      }),
      ctx(),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      status: "synced",
      mode: "merge",
      template: { template: { id: 4, versionId: 8, versionNo: 2 } },
      diff: { addedDefectCount: 1, affectedStepSeqs: [1] },
      reopenedStepSeqs: [1],
      nextCurrentIndex: 0,
    });
    expect(body.draft.checksByItem["20"]).toEqual({ "id:201": "PASS" });
    expect(mocks.syncInspectionTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        inspectionId: baseClaim.id,
        inspectorId: "201",
        targetVersionId: 8,
        clearDraft: false,
      }),
    );
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "unit_inspection.template_sync" }),
      expect.anything(),
    );
  });

  it("rejects merge with 409 when templateId changed to a different template", async () => {
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 7,
      versionNo: 1,
    });
    mocks.getTemplate.mockImplementation((_planId: number, _role: string, versionId?: number) =>
      Promise.resolve(versionId === 5 ? templateDifferent : templateV1),
    );

    const res = await postSyncTemplate(
      postReq({ mode: "merge", currentVersionId: 5 }),
      ctx(),
    );
    expect(res.status).toBe(409);
    expect(mocks.syncInspectionTemplate).not.toHaveBeenCalled();
  });

  it("resets draft and binds new template when mode = reset and writes audit", async () => {
    mocks.getLatestTemplateVersion.mockResolvedValue({
      templateId: 4,
      templateCode: "T0001",
      templateName: "Dev Test",
      versionId: 7,
      versionNo: 1,
    });
    mocks.getTemplate.mockImplementation((_planId: number, _role: string, versionId?: number) =>
      Promise.resolve(versionId === 5 ? templateDifferent : templateV1),
    );

    const res = await postSyncTemplate(
      postReq({ mode: "reset", currentVersionId: 5 }),
      ctx(),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      status: "synced",
      mode: "reset",
      template: { template: { id: 4, versionId: 7, versionNo: 1 } },
      unitPhotos: [],
    });
    expect(body.draft.answers).toEqual({});
    expect(mocks.syncInspectionTemplate).toHaveBeenCalledWith({
      inspectionId: baseClaim.id,
      inspectorId: "201",
      targetVersionId: 7,
      draft: null,
      clearDraft: true,
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "unit_inspection.template_sync",
        detail: expect.objectContaining({ mode: "reset", fromTemplateId: 2, toTemplateId: 4 }),
      }),
      expect.anything(),
    );
  });
});
