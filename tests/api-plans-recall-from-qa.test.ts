import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/plans/[id]/recall-from-qa/route";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), audit: vi.fn(), getPlan: vi.fn(), recallFromQa: vi.fn(), refresh: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/auth/audit", () => ({ audit: mocks.audit, auditContext: () => ({}) }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => false }));
vi.mock("@/lib/plans/runtime", () => ({ getPlanStore: () => mocks }));

const head = { id: "7", employeeCode: "QC07", roles: ["QC_HEAD"], mustChangePassword: false };

function recall(reason = " ตรวจเพิ่ม ", site = "same-origin") {
  return POST(new Request("http://localhost:3000/api/plans/1/recall-from-qa", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": site },
    body: JSON.stringify({ reason }),
  }), { params: Promise.resolve({ id: "1" }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue(head);
  mocks.getPlan.mockResolvedValue({ planNo: "QP-1", status: "QA_PENDING" });
  mocks.recallFromQa.mockResolvedValue(true);
});

it("requires a signed-in QC head and same-origin request", async () => {
  mocks.user.mockResolvedValueOnce(null);
  expect((await recall()).status).toBe(401);
  expect((await recall("test", "cross-site")).status).toBe(403);
  for (const role of ["QC_INSPECTOR", "QA_HEAD", "ADMIN"]) {
    mocks.user.mockResolvedValueOnce({ ...head, roles: [role] });
    expect((await recall()).status).toBe(403);
  }
  expect(mocks.recallFromQa).not.toHaveBeenCalled();
});

it("requires a reason fitting the history column", async () => {
  expect((await recall("  ")).status).toBe(422);
  expect((await recall("x".repeat(401))).status).toBe(422);
  expect(mocks.recallFromQa).not.toHaveBeenCalled();
});

it("rejects missing or already accepted plans, including a concurrent acceptance", async () => {
  mocks.getPlan.mockResolvedValueOnce(null).mockResolvedValueOnce({ status: "QA_IN_PROGRESS" });
  expect((await recall()).status).toBe(404);
  expect((await recall()).status).toBe(409);
  mocks.recallFromQa.mockResolvedValueOnce(false);
  expect((await recall()).status).toBe(409);
  expect(mocks.recallFromQa).toHaveBeenCalledTimes(1);
  expect(mocks.audit).not.toHaveBeenCalled();
});

it("records the reason, actor and transition and refreshes both queues", async () => {
  const result = await recall();
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ status: "done", to: "QC_REVIEW" });
  expect(mocks.recallFromQa).toHaveBeenCalledWith(1, { by: "7", reason: "ตรวจเพิ่ม" });
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
    action: "plan.recall_from_qa", userId: "7", detail: { planNo: "QP-1", reason: "ตรวจเพิ่ม" },
  }), {});
  expect(mocks.refresh).toHaveBeenCalledWith("/jobs");
  expect(mocks.refresh).toHaveBeenCalledWith("/qa-queue");
});

it("returns 503 on database failure", async () => {
  mocks.recallFromQa.mockRejectedValueOnce(Object.assign(new Error("raw"), { name: "ConnectionError", code: "ECONNREFUSED" }));
  const result = await recall();
  expect(result.status).toBe(503);
  expect(await result.text()).not.toContain("raw");
  expect(mocks.audit).not.toHaveBeenCalled();
});
