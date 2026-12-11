import { describe, expect, it } from "vitest";
import { canHoverExpandIsland } from "@/components/shell/DynamicIsland";
import { createIslandStore, defaultNoticeDuration } from "@/components/shell/DynamicIslandProvider";
import {
  getReportWorkflowIslandBadge,
  reportWorkflowStage,
} from "@/components/reports/ReportIslandPanel";
import {
  getBackTarget,
  isIslandSuppressedRoute,
  masterPageTitle,
  previousWorkspaceEntry,
  shouldShowAppIsland,
} from "@/components/shell/routeMeta";

describe("Dynamic Island route metadata & scroll hysteresis", () => {
  it("applies scroll hysteresis cleanly so the island never flickers", () => {
    expect(shouldShowAppIsland(false, 0)).toBe(false);
    expect(shouldShowAppIsland(false, 55)).toBe(false);
    expect(shouldShowAppIsland(false, 56)).toBe(true);
    expect(shouldShowAppIsland(true, 40)).toBe(true);
    expect(shouldShowAppIsland(true, 29)).toBe(true);
    expect(shouldShowAppIsland(true, 28)).toBe(false);
    expect(shouldShowAppIsland(true, Number.NaN)).toBe(true);
    expect(shouldShowAppIsland(false, Infinity)).toBe(false);
  });

  it("resolves back targets for subpages and top-level workspaces", () => {
    expect(getBackTarget("/home")).toBeNull();
    expect(getBackTarget("/inspections/ins-123")).toBeNull();
    expect(getBackTarget("/inspections/ins-123/rework")).toEqual({ href: "/jobs", label: "งานของฉัน" });
    expect(getBackTarget("/master/models")).toEqual({ href: "/master", label: "ข้อมูลหลัก" });
    expect(getBackTarget("/master/checklist-templates/9")).toEqual({
      href: "/master/checklist-templates",
      label: "เทมเพลตเช็คลิสต์",
    });
    expect(getBackTarget("/plans/42")).toEqual({ href: "/plans", label: "รายการแผน" });
    expect(getBackTarget("/plans/42/report")).toEqual({ href: "/reports", label: "รายการรายงาน" });
    expect(getBackTarget("/plans/42/work-orders/new")).toEqual({
      href: "/plans/42?tab=work",
      label: "แผนงาน",
    });
    expect(getBackTarget("/jobs")).toEqual({ href: "/home", label: "หน้าหลัก" });
  });

  it.each([
    ["/reports?status=COMPLETED", "/plans/4/report"],
    ["/plans/4?tab=work", "/plans/4/report"],
    ["/home", "/qa-queue"],
    ["/jobs", "/inspections/x/rework"],
    ["/plans/4?tab=work", "/plans/4/work-orders/new"],
    ["/master", "/master/models"],
    ["/more", "/admin/audit"],
  ])("returns to %s from %s even after changes on the current page", (from, to) => {
    const origin = "http://localhost:3000";
    const entries = [from, to, `${to}?page=2`].map((url, index) => ({ url: origin + url, index, key: String(index) }));
    expect(previousWorkspaceEntry(entries, 2, new URL(entries[2].url))).toBe(entries[0]);
    expect(previousWorkspaceEntry(entries, 0, new URL(entries[0].url))).toBeUndefined();
  });

  it.each(["http://localhost:3000/login", "http://localhost:3000/api/auth/logout", "https://other.example/reports"])(
    "does not cross a non-workspace history entry (%s)",
    (blocked) => {
      const url = new URL("http://localhost:3000/plans/4/report");
      const entries = ["http://localhost:3000/reports", blocked, url.href].map((href, index) => ({ url: href, index, key: String(index) }));
      expect(previousWorkspaceEntry(entries, 2, url)).toBeUndefined();
    },
  );

  it("suppresses the global island only on dedicated HUD routes", () => {
    expect(isIslandSuppressedRoute("/inspections/ins-123")).toBe(true);
    expect(isIslandSuppressedRoute("/scan")).toBe(true);
    expect(isIslandSuppressedRoute("/inspections/ins-123/rework")).toBe(false);
    expect(isIslandSuppressedRoute("/master/models")).toBe(false);
    expect(isIslandSuppressedRoute("/plans")).toBe(false);
  });

  it("resolves master table titles from the registry", () => {
    expect(masterPageTitle("/master/models")).toBeTruthy();
    expect(masterPageTitle("/master/checklist-templates/5")).toBe("จัดลำดับเช็คลิสต์");
    expect(masterPageTitle("/plans")).toBeUndefined();
  });

  it("uses sensible auto-dismiss durations for live activity notice tones", () => {
    expect(defaultNoticeDuration("loading")).toBe(0);
    expect(defaultNoticeDuration("success")).toBe(4500);
    expect(defaultNoticeDuration("info")).toBe(4500);
    expect(defaultNoticeDuration("warning")).toBe(5000);
    expect(defaultNoticeDuration("error")).toBe(6000);
  });

  it("supports prominent persistent error notices with action links and clean dismissal", () => {
    const store = createIslandStore();
    const id = store.notify({
      id: "open-plan-duplicate",
      tone: "error",
      prominent: true,
      durationMs: 0,
      message: "ซ้ำกับแผน QP-2612-0001 — บันทึกซ้ำไม่ได้",
      detail: "เลข Invoice TEST01 · รุ่น 251007-JET-1A เคยเปิดแผนไว้แล้ว",
      action: { label: "ไปที่แผนเดิม", href: "/plans/1" },
    });
    expect(id).toBe("open-plan-duplicate");
    expect(store.getSnapshot().notice).toMatchObject({
      id: "open-plan-duplicate",
      tone: "error",
      prominent: true,
      durationMs: 0,
      action: { label: "ไปที่แผนเดิม", href: "/plans/1" },
    });

    // Dismissing a different id leaves the active duplicate notice intact.
    store.dismissNotice("other-id");
    expect(store.getSnapshot().notice?.id).toBe("open-plan-duplicate");

    store.dismissNotice("open-plan-duplicate");
    expect(store.getSnapshot().notice).toBeNull();
  });

  it("enables hover-to-expand only for desktop mouse pointers when visible and unobstructed", () => {
    const base = {
      pointerType: "mouse",
      hasExpandable: true,
      expandOnHover: true,
      visible: true,
      hasNotice: false,
      isSoloNotice: false,
    };
    expect(canHoverExpandIsland(base)).toBe(true);
    expect(canHoverExpandIsland({ ...base, pointerType: "touch" })).toBe(false);
    expect(canHoverExpandIsland({ ...base, pointerType: "pen" })).toBe(false);
    expect(canHoverExpandIsland({ ...base, hasExpandable: false })).toBe(false);
    expect(canHoverExpandIsland({ ...base, expandOnHover: false })).toBe(false);
    expect(canHoverExpandIsland({ ...base, visible: false })).toBe(false);
    expect(canHoverExpandIsland({ ...base, hasNotice: true })).toBe(false);
    expect(canHoverExpandIsland({ ...base, isSoloNotice: true })).toBe(false);
  });

  it("maps report workflow statuses and pending counts to compact Dynamic Island badges", () => {
    expect(reportWorkflowStage("QC_IN_PROGRESS")).toBe(0);
    expect(reportWorkflowStage("QC_REVIEW")).toBe(1);
    expect(reportWorkflowStage("QA_IN_PROGRESS")).toBe(2);
    expect(reportWorkflowStage("REPORT_REVIEW")).toBe(3);
    expect(reportWorkflowStage("COMPLETED")).toBe(4);

    expect(getReportWorkflowIslandBadge("COMPLETED")).toMatchObject({
      label: "อนุมัติ & ล็อกแล้ว",
      tone: "success",
    });
    expect(getReportWorkflowIslandBadge("REPORT_REVIEW")).toMatchObject({
      label: "รออนุมัติ Report",
      tone: "warning",
      pulse: true,
    });
    expect(getReportWorkflowIslandBadge("QA_IN_PROGRESS", 2, 1)).toMatchObject({
      label: "ตีกลับแก้ 2",
      tone: "danger",
      pulse: true,
    });
    expect(getReportWorkflowIslandBadge("QA_IN_PROGRESS", 0, 3)).toMatchObject({
      label: "QA · Rework 3",
      tone: "warning",
      pulse: true,
    });
  });
});
