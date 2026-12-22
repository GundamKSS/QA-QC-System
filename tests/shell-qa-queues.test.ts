import { describe, expect, it } from "vitest";
import { bottomTabs, sidebarSections, workQueueItems } from "@/components/shell/nav";
import { getBackTarget } from "@/components/shell/routeMeta";
import { alertsIslandLink } from "@/components/shell/island-links";
import { workQueueHref } from "@/lib/plans/qa-links";
import { jobsView } from "@/lib/plans/jobs";
import type { Role } from "@/lib/auth/types";

describe("QA menu and return paths", () => {
  it.each(["QA_HEAD", "QA_INSPECTOR"] as const)("keeps %s on QA across menus", role => {
    const roles = [role];
    const queues = workQueueItems(roles);
    expect(queues.map(item => item.href)).toEqual(["/qa-queue"]);
    expect(queues[0].label).toBe(role === "QA_HEAD" ? "ใบงาน QA ทั้งหมด" : "งานสุ่มตรวจ QA ของฉัน");
    for (const items of [bottomTabs(roles), sidebarSections(roles).flatMap(s => s.items)]) {
      const paths = items.map(item => item.href);
      expect(paths).not.toContain("/jobs");
      expect(paths).toContain("/qa-queue");
      expect(paths.includes("/plans")).toBe(role === "QA_HEAD");
    }
    expect(workQueueHref(roles)).toBe("/qa-queue");
    expect(alertsIslandLink({ roles }).href).toBe("/qa-queue");
    expect(getBackTarget("/inspections/x/rework", roles)?.href).toBe("/qa-queue");
    expect(jobsView(roles, undefined, "QA")).toBe(role === "QA_HEAD" ? "all" : "mine");
    expect(jobsView(roles, "mine", "QA")).toBe("mine");
  });

  it("keeps both queues for mixed roles, Admin and Dev and no queue for reporting roles", () => {
    const both = ["/jobs", "/qa-queue"];
    const paths = (roles: Role[]) => workQueueItems(roles).map(item => item.href);
    expect(paths(["QC_HEAD", "QA_HEAD"])).toEqual(both);
    expect(paths(["QA_INSPECTOR", "QC_INSPECTOR"])).toEqual(both);
    expect(paths(["ADMIN"])).toEqual(both);
    expect(workQueueItems([], "DEV").map(item => item.href)).toEqual(both);
    expect(paths(["QA_HEAD", "MASTERDATA_ADMIN"])).toEqual(["/qa-queue"]);
    expect(paths(["QC_INSPECTOR"])).toEqual(["/jobs"]);
    expect(paths(["PM"])).toEqual([]);
  });
});
