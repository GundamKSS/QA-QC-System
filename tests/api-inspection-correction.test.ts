import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  load: vi.fn(),
  loadEvidence: vi.fn(),
  save: vi.fn(),
  beginEdit: vi.fn(),
  cancelEdit: vi.fn(),
  submitFlow: vi.fn(),
  actorIdOf: vi.fn(),
  revalidate: vi.fn(),
  dbConfigured: vi.fn(),
}));

vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/db/inspection-correction", () => ({
  loadInspectionCorrection: mocks.load,
  loadCorrectionEvidence: mocks.loadEvidence,
  saveInspectionCorrection: mocks.save,
  beginAdminCorrectionSession: mocks.beginEdit,
  cancelAdminCorrectionSession: mocks.cancelEdit,
  submitAdminCorrectionFlow: mocks.submitFlow,
}));
vi.mock("@/lib/db/config", () => ({ dbConfigured: mocks.dbConfigured }));
vi.mock("@/lib/inspections/api", () => ({
  actorIdOf: mocks.actorIdOf,
  revalidateInspections: mocks.revalidate,
  NO_ACCOUNT: "ไม่พบบัญชี",
}));

import {
  GET,
  PATCH,
  POST,
} from "@/app/api/plans/[id]/inspections/[inspectionId]/correction/route";

const inspectionId = "7c5a83e9-ec5f-46d7-89ab-1ddd13f58a56";
const itemId = "1f81f428-ced0-4c56-9fa6-6681575c447a";
const url = `http://localhost:3000/api/plans/1/inspections/${inspectionId}/correction`;
const admin = { id: "TRW101", roles: ["ADMIN"], employeeCode: "TRW101", fullName: "แอดมิน" };
const context = { params: Promise.resolve({ id: "1", inspectionId }) };

function patch(fields: Record<string, unknown> = {}, origin = "http://localhost:3000") {
  return PATCH(
    new Request(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", origin, host: "localhost:3000" },
      body: JSON.stringify({
        revision: "a".repeat(64),
        itemId,
        status: "NORMAL",
        value: "8",
        reason: "กรอกค่าผิด",
        ...fields,
      }),
    }),
    context,
  );
}

function post(body: Record<string, unknown>, origin = "http://localhost:3000") {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin, host: "localhost:3000" },
      body: JSON.stringify(body),
    }),
    context,
  );
}

describe("completed inspection correction (GET / PATCH / POST full-flow)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getCurrentUser.mockResolvedValue(admin);
    mocks.dbConfigured.mockReturnValue(true);
    mocks.actorIdOf.mockResolvedValue("101");
  });

  it("rejects a signed-out request and a cross-origin write", async () => {
    mocks.getCurrentUser.mockResolvedValueOnce(null);
    expect((await GET(new Request(url), context)).status).toBe(401);
    expect((await patch({}, "https://elsewhere.example")).status).toBe(403);
    expect((await post({ mode: "begin_edit" }, "https://elsewhere.example")).status).toBe(403);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.beginEdit).not.toHaveBeenCalled();
  });

  it("denies QC heads access to both the editor and the write endpoints", async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...admin, roles: ["QC_HEAD"] });
    expect((await GET(new Request(url), context)).status).toBe(403);
    expect((await patch()).status).toBe(403);
    expect((await post({ mode: "begin_edit" })).status).toBe(403);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.beginEdit).not.toHaveBeenCalled();
  });

  it("lets DEV load and save without the ADMIN sub-role", async () => {
    mocks.getCurrentUser.mockResolvedValue({ ...admin, roles: [], programRole: "DEV" });
    mocks.load.mockResolvedValue({ items: [] });
    mocks.save.mockResolvedValue({ status: 200, message: "บันทึกแล้ว" });

    expect((await GET(new Request(url), context)).status).toBe(200);
    expect((await patch()).status).toBe(200);
    expect((await patch({ reason: "" })).status).toBe(422);
  });

  it.each([
    { reason: "   " },
    { reason: "x".repeat(401) },
    { status: "PASS" },
    { measurements: "[]" },
  ])("rejects invalid correction fields %j", async (fields) => {
    expect((await patch(fields)).status).toBe(422);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("uses the authenticated actor and refreshes plan data on success", async () => {
    mocks.save.mockResolvedValue({ status: 200, message: "บันทึกแล้ว" });
    const response = await patch({ reason: "  กรอกค่าผิด  ", actorId: "999" });
    expect(await response.json()).toMatchObject({ status: "done" });
    expect(mocks.save).toHaveBeenCalledWith(
      { inspectionId, planId: 1 },
      expect.objectContaining({ itemId, reason: "กรอกค่าผิด", value: "8" }),
      { id: "101", code: admin.employeeCode, name: admin.fullName },
      expect.anything(),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(1);
  });

  it("accepts a reason for each changed defect and leaves an omitted remark to the store", async () => {
    mocks.save.mockResolvedValue({ status: 200, message: "บันทึกแล้ว" });
    const defectReasons = JSON.stringify({
      "id:5": " พบสติกเกอร์ชำรุด ",
      "id:8": "ตรวจซ้ำแล้วผ่าน",
    });
    expect((await patch({ reason: "", defectReasons })).status).toBe(200);
    expect(mocks.save.mock.calls[0][1]).toMatchObject({
      defectReasons: { "id:5": "พบสติกเกอร์ชำรุด", "id:8": "ตรวจซ้ำแล้วผ่าน" },
      remark: undefined,
    });
  });

  it("rejects a blank reason in the per-defect payload", async () => {
    expect((await patch({ reason: "", defectReasons: '{"id:5":" "}' }))).toHaveProperty(
      "status",
      422,
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("loads evidence only through the authorized inspection and topic", async () => {
    mocks.loadEvidence.mockResolvedValue({ photos: [], defectVideos: [] });
    const response = await GET(new Request(`${url}?evidenceFor=${itemId}`), context);
    expect(response.status).toBe(200);
    expect(mocks.loadEvidence).toHaveBeenCalledWith({ inspectionId, planId: 1 }, itemId);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("passes explicit per-point N/A choices through to the transactional correction", async () => {
    mocks.save.mockResolvedValue({ status: 200, message: "บันทึกแล้ว" });
    expect((await patch({ pointChecks: "1", naPoint: ["id:8", "id:5", "id:8"] })).status).toBe(200);
    expect(mocks.save.mock.calls[0][1].naKeys).toEqual(["id:5", "id:8"]);
  });

  it("returns a conflict without invalidating data if the revision is stale", async () => {
    mocks.save.mockResolvedValue({ status: 409, message: "ข้อมูลเปลี่ยนแล้ว" });
    expect((await patch()).status).toBe(409);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it("manages live Admin editing status via POST begin_edit and cancel_edit", async () => {
    mocks.beginEdit.mockResolvedValue({ status: 200, message: "เริ่มแก้ไข" });
    mocks.cancelEdit.mockResolvedValue({ status: 200, message: "ยกเลิกแล้ว" });

    const beginRes = await post({ mode: "begin_edit" });
    expect(beginRes.status).toBe(200);
    expect(mocks.beginEdit).toHaveBeenCalledWith(
      { inspectionId, planId: 1 },
      { id: "101", code: admin.employeeCode, name: admin.fullName },
    );

    const cancelRes = await post({ mode: "cancel_edit" });
    expect(cancelRes.status).toBe(200);
    expect(mocks.cancelEdit).toHaveBeenCalledWith(
      { inspectionId, planId: 1 },
      { id: "101", code: admin.employeeCode, name: admin.fullName },
    );
    expect(mocks.revalidate).toHaveBeenCalledTimes(2);
  });

  it("submits full Admin checklist flow with REWORK decision and QC inspector routing", async () => {
    mocks.submitFlow.mockResolvedValue({
      status: 200,
      message: "บันทึกและเปิดใบงานตรวจซ้ำ Rework ให้ ช่างเอก เรียบร้อยแล้ว",
      nextPlanStatus: "QC_IN_PROGRESS",
      reworkOpened: true,
      assignedInspectorName: "ช่างเอก",
      qcWoNo: "QP-2612-0001-1",
    });

    const res = await post({
      mode: "submit_flow",
      revision: "b".repeat(64),
      decision: "REWORK",
      reason: "  พบค่าแรงดันไม่ตรงตามเกณฑ์ ให้ตรวจเช็คใหม่  ",
      assignedInspectorId: "7",
      items: [
        {
          itemResultId: itemId,
          itemId: 15,
          status: "FAIL",
          value: "9.5",
          remark: "แรงดันสูงเกิน",
          defects: [{ defectId: 3, itemDefectId: 10, measuredValue: "9.5" }],
        },
      ],
      unitPhotos: [],
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "done",
      reworkOpened: true,
      assignedInspectorName: "ช่างเอก",
      nextPlanStatus: "QC_IN_PROGRESS",
    });
    expect(mocks.submitFlow).toHaveBeenCalledWith(
      { inspectionId, planId: 1 },
      expect.objectContaining({
        mode: "submit_flow",
        decision: "REWORK",
        reason: "พบค่าแรงดันไม่ตรงตามเกณฑ์ ให้ตรวจเช็คใหม่",
        assignedInspectorId: "7",
      }),
      { id: "101", code: admin.employeeCode, name: admin.fullName },
      expect.anything(),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(1);
  });

  it("rejects invalid POST submit_flow payloads with 422", async () => {
    const res = await post({
      mode: "submit_flow",
      revision: "b".repeat(64),
      decision: "REWORK",
      reason: " ",
      items: [],
    });
    expect(res.status).toBe(422);
    expect(mocks.submitFlow).not.toHaveBeenCalled();
  });
});
