import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/delegations/route";
const mocks = vi.hoisted(() => ({
  schema: vi.fn(), user: vi.fn(), audit: vi.fn(), query: vi.fn(), qc: vi.fn(), qa: vi.fn(),
}));
vi.mock("@/lib/delegations/schema", () => ({ delegationSchema: mocks.schema }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/auth/audit", () => ({ audit: mocks.audit, auditContext: () => ({}) }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: () => true, isDemoMode: () => false }));
vi.mock("@/lib/db/actor", () => ({ resolveActorId: () => "22" }));
vi.mock("@/lib/db/pool", () => ({
  getPool: async () => ({ request: () => ({ input() { return this; }, query: mocks.query }) }),
  sql: { Char: () => "char", VarChar: () => "varchar" },
}));
vi.mock("@/lib/plans/runtime", () => ({ getPlanStore: () => ({ openWorkOrder: mocks.qc }) }));
vi.mock("@/lib/qa/queue", () => ({ assignQaInspectors: mocks.qa }));
const url = "http://localhost:3000/api/delegations";
const post = (body: object, site = "same-origin") => POST(new Request(url, {
  method: "POST", headers: { "sec-fetch-site": site, "content-type": "application/json" }, body: JSON.stringify(body),
}));
const member = { id: "22", employeeCode: "F022", fullName: "A", roles: ["QC_INSPECTOR"] };
const input = {
  action: "dispatch", id: "7", side: "QC", confirmed: "yes", planId: "3", inspector: "22",
  qty_22: "2", calledQty: "2", calledDate: "2026-12-01", requestId: "12345678-1234-1234-1234-123456789012",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.schema.mockResolvedValue({ linked: true, ready: true });
  mocks.user.mockResolvedValue(member);
  mocks.query.mockResolvedValue({ recordset: [{ issuerId: "11" }] });
});
it("guards login and origin", async () => {
  expect((await post(input, "cross-site")).status).toBe(403);
  mocks.user.mockResolvedValue(null);
  expect((await GET(new Request(url))).status).toBe(401);
});
it("rejects wrong department, reassignment, cancellation and onward delegation", async () => {
  expect((await post({ ...input, side: "QA" })).status).toBe(403);
  for (const action of ["cancel", "assign", "set_aql", "confirm"]) {
    expect((await post({ ...input, action })).status).toBe(422);
  }
  expect((await post({ ...input, action: "create", start: "2099-01-02T09:00", end: "2099-01-03T09:00", delegate: "33", reason: "leave" })).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});
it("refuses stale grants, malformed data and database outages without writing", async () => {
  mocks.query.mockResolvedValueOnce({ recordset: [] });
  expect((await post(input)).status).toBe(403);
  expect((await post({ ...input, confirmed: "" })).status).toBe(422);
  mocks.query.mockRejectedValueOnce(Object.assign(new Error("raw"), { name: "ConnectionError", code: "ECONNREFUSED" }));
  expect((await post(input)).status).toBe(503);
  expect(mocks.qc).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
});
it("allows QC self-assignment with audit attribution to both parties", async () => {
  mocks.qc.mockResolvedValue({ kind: "opened", id: "wo", woNo: "QC-1", type: "QC", need: 2 });
  expect((await post(input)).status).toBe(200);
  expect(mocks.qc).toHaveBeenCalledWith(expect.objectContaining({ by: "22", assigneeIds: ["22"], dispatch: { grantId: 7, requestId: input.requestId } }));
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: "22", after: expect.objectContaining({ issuerId: "11", delegationId: 7 }) }), {});
});
it("allows QA self-assignment without accepting a client AQL override", async () => {
  mocks.user.mockResolvedValue({ ...member, roles: ["QA_INSPECTOR"] });
  mocks.qa.mockResolvedValue({ kind: "assigned", qaWorkOrderId: "wo", qaWorkOrderNo: "QA-1" });
  expect((await post({ ...input, side: "QA", aqlLevel: "REDUCED" })).status).toBe(200);
  expect(mocks.qa).toHaveBeenCalledWith({ actorName: "A", actorId: "22", delegationId: 7, planId: 3, assignees: [{ userId: "22", targetQty: 2 }] });
});

it("only allows a manager to revoke for their own side, with an audit event", async () => {
  mocks.user.mockResolvedValue({ ...member, roles: ["QA_HEAD"] });
  expect((await post({ id: "1", action: "revoke", side: "QC" })).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
  expect((await post({ id: "1", action: "revoke", side: "QA" })).status).toBe(200);
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "work_order.revoke" }), {});
});

it("keeps the Home notice empty and refuses delegation writes until 042 is complete", async () => {
  mocks.schema.mockResolvedValue({ linked: false, ready: false });
  expect(await (await GET(new Request(url + "?brief=1"))).json()).toEqual({ grants: [] });
  const page = await GET(new Request(url));
  expect(page.status).toBe(503);
  expect((await page.json()).message).toContain("042");
  expect((await post(input)).status).toBe(503);
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.qc).not.toHaveBeenCalled();
});

it.each([
  { nextSeq: 1, lotCalledTotal: 0, qcDoneBefore: 0, minimum: 4 },
  { nextSeq: 2, lotCalledTotal: 4, qcDoneBefore: 1, minimum: 1 },
  // A cancelled first order returns the entire lot but keeps its sequence number.
  { nextSeq: 2, lotCalledTotal: 0, qcDoneBefore: 0, minimum: 1 },
])("returns the same QC minimum as the write path for %j", async ({ nextSeq, lotCalledTotal, qcDoneBefore, minimum }) => {
  const lot = { lotQty: 10, lotCalledTotal, qcRequired: 4, qcDoneBefore, nextSeq };
  mocks.query.mockResolvedValueOnce({ recordset: [{ issuerId: "11" }] })
    .mockResolvedValueOnce({ recordset: [{ ...lot, id: 3, model: "A", number: "QP-1" }] })
    .mockResolvedValueOnce({ recordset: [] });
  const response = await GET(new Request(url + "?side=QC&id=7"));
  expect(response.status).toBe(200);
  const [plan] = (await response.json()).plans;
  expect(plan.minimum).toBe(minimum);
  const { callInError } = await import("@/lib/plans/rules");
  expect(callInError({ ...lot, calledQty: plan.minimum })).toBeNull();
  expect(callInError({ ...lot, calledQty: plan.minimum - 1 })).not.toBeNull();
});

it("filters expired and revoked grants on Home only, keeping the full history accessible", async () => {
  mocks.query.mockResolvedValue({ recordset: [] });
  expect((await GET(new Request(url + "?brief=1"))).status).toBe(200);
  expect((await GET(new Request(url))).status).toBe(200);
  const homeFilter = "AND d.revoked_at IS NULL AND d.ends_at > SYSUTCDATETIME()";
  expect(mocks.query.mock.calls[0][0]).toContain(homeFilter);
  expect(mocks.query.mock.calls[1][0]).not.toContain(homeFilter);
});
