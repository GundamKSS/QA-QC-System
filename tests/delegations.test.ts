import { describe, expect, it, vi } from "vitest";
import { inspectorSides, managedSides, reconcileTargets, timeWindow } from "@/lib/delegations/rules";
import { bindDelegation, checkCorrection } from "@/lib/delegations/lock";
import { saveGrant } from "@/lib/delegations/store";
import type { sql } from "@/lib/db/pool";

const { query, commit, rollback } = vi.hoisted(() => ({ query: vi.fn(), commit: vi.fn(), rollback: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/db/pool", () => ({ getPool: async () => ({ request: () => ({ input() { return this; }, query }) }), sql: {
  Transaction: class { async begin() {} commit = commit; rollback = rollback; },
  ISOLATION_LEVEL: { SERIALIZABLE: 4 }, VarChar: vi.fn(), NVarChar: vi.fn(),
  Request: class { input() { return this; } query = query; },
  Char: () => "char",
} }));
const tx = { request: () => ({ query: async () => ({ recordset: [{ linked: 1, ready: 1 }] }) }) } as unknown as sql.Transaction;

describe("temporary delegation", () => {
  it("separates department management, recipients and admin", () => {
    expect(managedSides(["QC_HEAD", "QA_INSPECTOR"])).toEqual(["QC"]);
    expect(inspectorSides(["QC_HEAD", "QA_INSPECTOR"])).toEqual(["QA"]);
    expect(managedSides(["ADMIN"])).toEqual(["QC", "QA"]);
    expect(managedSides(["QC_INSPECTOR", "QA_INSPECTOR"])).toEqual([]);
  });

  it("uses Thai local time, allowing exactly thirty days", () => {
    const window = timeWindow("2026-12-01T08:00", "2026-12-31T08:00", 0);
    expect(window.start.toISOString()).toBe("2026-12-01T01:00:00.000Z");
    expect(window.end.toISOString()).toBe("2026-12-31T01:00:00.000Z");
  });

  it.each(["2026-12-01T08:00", "2026-12-31T08:01", "2026-11-31T12:00", "bad"])("rejects invalid end %s", end => {
    expect(() => timeWindow("2026-12-01T08:00", end, 0)).toThrow();
  });
  it("refuses a period that already ended", () => {
    expect(() => timeWindow("2026-12-01T08:00", "2026-12-02T08:00", Date.parse("2026-12-02T01:00Z"))).toThrow();
  });
  it("fails closed when the permission expires or is revoked during the transaction", async () => {
    query.mockResolvedValueOnce({ recordset: [] });
    await expect(bindDelegation(tx, 3, "22", "QC", "wo")).rejects.toMatchObject({ status: 403 });
  });
  it("forbids overwriting a previous QA assignment and restricts corrections to admin", async () => {
    query.mockResolvedValueOnce({ recordset: [{ busy: 1, delegated: 0, admin: 0 }] });
    await expect(checkCorrection(tx, "wo", "22", true)).rejects.toMatchObject({ status: 409 });
    query.mockResolvedValueOnce({ recordset: [{ busy: 1, delegated: 1, admin: 0 }] });
    await expect(checkCorrection(tx, "wo", "23")).rejects.toMatchObject({ status: 403 });
    query.mockResolvedValueOnce({ recordset: [{ busy: 1, delegated: 1, admin: 1 }] });
    await expect(checkCorrection(tx, "wo", "24")).resolves.toBeUndefined();
  });
});

it("commits a new grant and rolls back overlapping or ineligible changes", async () => {
  const data = { delegate: "22", reason: "leave", ...timeWindow("2099-01-01T09:00", "2099-01-02T17:00") };
  const manager = { id: "11", roles: ["QC_HEAD"] as const };
  query.mockResolvedValueOnce({ recordset: [{ id: 7 }] });
  expect(await saveGrant(manager, "QC", data)).toBe(7);
  expect(commit).toHaveBeenCalledOnce();
  query.mockResolvedValueOnce({ recordset: [] });
  await expect(saveGrant(manager, "QC", { ...data, id: 7 })).rejects.toMatchObject({ status: 409 });
  expect(rollback).toHaveBeenCalledOnce();
  await expect(saveGrant(manager, "QA", data)).rejects.toMatchObject({ status: 403 });
});

it("uses the live central DEV override for grant, revoke and correction without granting central ADMIN by default", async () => {
  const { resolveEffectiveRoles } = await import("@/lib/auth/roles");
  const { revoke } = await import("@/lib/delegations/store");
  const { eligible } = await import("@/lib/delegations/lock");
  const actor = { id: "11", roles: resolveEffectiveRoles("DEV", []) };
  expect(managedSides(actor.roles)).toEqual(["QC", "QA"]);
  expect(managedSides(resolveEffectiveRoles("ADMIN", []))).toEqual([]);
  expect(managedSides(resolveEffectiveRoles("USER", ["ADMIN"]))).toEqual(["QC", "QA"]);
  query.mockResolvedValueOnce({ recordset: [{ id: 9 }] })
    .mockResolvedValueOnce({ recordset: [{ id: 9 }] })
    .mockResolvedValueOnce({ recordset: [{ busy: 1, delegated: 1, admin: 1 }] });
  await saveGrant(actor, "QA", { delegate: "22", reason: "leave", ...timeWindow("2099-01-01T09:00", "2099-01-02T17:00") });
  await revoke(actor, 9, "QA");
  await checkCorrection(tx, "wo", actor.id);
  for (const statement of [eligible, ...query.mock.calls.slice(-3).map(([statement]) => statement)]) {
    expect(statement).toContain("manager.is_active=1");
    expect(statement).toContain("manager.source='CENTRAL' AND manager.program_role='DEV'");
    expect(statement).not.toContain("program_role='ADMIN'");
  }
  expect(eligible).toContain("r.role=d.side+'_INSPECTOR'");
});

it("drops unavailable inspectors without redistributing their units or losing other edits", () => {
  const before = [{ id: "1", name: "A" }, { id: "2", name: "B" }];
  const targets = { "1": "2", "2": "3" };
  expect(reconcileTargets(targets, before, [before[1], { id: "3" }])).toEqual({ kept: { "2": "3" }, names: ["A"] });
  expect(reconcileTargets(targets, before, [...before].reverse())).toBeNull();
  expect(reconcileTargets(targets, before, [])).toEqual({ kept: {}, names: ["A", "B"] });
});
