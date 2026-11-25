import { describe, expect, it } from "vitest";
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
});
