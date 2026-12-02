import { describe, expect, it } from "vitest";
import { createIslandStore, defaultNoticeDuration } from "@/components/shell/DynamicIslandProvider";
import {
  getBackTarget,
  isIslandSuppressedRoute,
  masterPageTitle,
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
    expect(getBackTarget("/plans/42/report")).toEqual({ href: "/plans/42", label: "รายละเอียดแผน" });
    expect(getBackTarget("/plans/42/work-orders/new")).toEqual({
      href: "/plans/42?tab=work",
      label: "แผนงาน",
    });
    expect(getBackTarget("/jobs")).toEqual({ href: "/home", label: "หน้าหลัก" });
  });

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
    expect(defaultNoticeDuration("success")).toBe(3200);
    expect(defaultNoticeDuration("info")).toBe(3200);
    expect(defaultNoticeDuration("warning")).toBe(4500);
    expect(defaultNoticeDuration("error")).toBe(5000);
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
});
