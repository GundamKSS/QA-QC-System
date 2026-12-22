import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/checklists/route";
import { GET as masterList } from "@/app/api/master/route";
import { POST as editTemplate } from "@/app/api/master/model-checklists/route";
import { mockUsers } from "@/lib/auth/mock-users";
import { setMasterActive, poolDb } from "@/lib/master/repo";
import { masterBySlug } from "@/lib/master/registry";

const user = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: user }));

const get = (query = "") => GET(new Request("http://localhost/api/checklists" + query));

beforeEach(() => {
  vi.stubEnv("DB_SERVER", "");
  vi.stubEnv("QCHECK_AUTH", "mock");
  user.mockResolvedValue(mockUsers.find(u => u.employeeCode === "PUR0001"));
});
afterEach(() => { vi.unstubAllEnvs(); });

it.each(["MD0001", "PUR0001", "PM0001", "MGT0001"])("shows only checklist fields to %s", async code => {
  user.mockResolvedValue(mockUsers.find(u => u.employeeCode === code));
  const response = await get("?q=QC-ROTARY&new=1&edit=11");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const list = await response.json();
  expect(list.total).toBe(1);
  expect(list.rows[0]).toMatchObject({ id: 11, code: "QC-ROTARY", role: "QC" });
  expect(list.rows[0]).not.toHaveProperty("createdBy");
  expect(list).not.toHaveProperty("options");
  const preview = await (await get("?templateId=11")).json();
  expect(preview.selectedTemplateId).toBe(11);
  expect(preview.items.length).toBeGreaterThan(0);
  expect(preview.templates).toHaveLength(1);
  expect(preview).not.toHaveProperty("models");
  expect(preview).not.toHaveProperty("defectCatalog");
  if (code !== "MD0001") {
    const request = new Request("http://localhost/api/master/model-checklists", {
      method: "POST", headers: { "sec-fetch-site": "same-origin", origin: "http://localhost" },
    });
    expect((await editTemplate(request)).status).toBe(403);
  }
});

it("does not grant Purchasing master access or expose disabled templates", async () => {
  expect((await masterList(new Request("http://localhost/api/master"))).status).toBe(403);
  const def = masterBySlug("checklist-templates")!;
  await setMasterActive(poolDb(), def, 12, false, "u-admin-0001");
  try {
    expect((await (await get("?q=QA-ROTARY&status=inactive")).json()).total).toBe(0);
    expect((await get("?templateId=12")).status).toBe(404);
  } finally {
    await setMasterActive(poolDb(), def, 12, true, "u-admin-0001");
  }
});

it("requires sign-in and rejects unknown or invalid IDs instead of showing another template", async () => {
  expect((await get("?templateId=999999")).status).toBe(404);
  expect((await get("?templateId=11&templateId=12")).status).toBe(422);
  user.mockResolvedValue(null);
  expect((await get()).status).toBe(401);
});
