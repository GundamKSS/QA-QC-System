import { describe, expect, it } from "vitest";
import { alertsIslandLink, homeIslandLinks } from "@/components/shell/island-links";
import { canAccessPage, type AppPage } from "@/lib/auth/page-access";
import { PROGRAM_ROLES, ROLES, type Role } from "@/lib/auth/types";
import { hasAppAccess } from "@/lib/auth/roles";

const pages: Record<string, AppPage> = {
  "/home": "home", "/plans/new": "plan-open", "/plans": "plans",
  "/reports": "reports", "/jobs": "jobs", "/qa-queue": "qa-queue",
};

describe("role-aware floating links", () => {
  it("offers QA Head the plan list without QC creation or QC jobs", () => {
    expect(homeIslandLinks({ roles: ["QA_HEAD"] }).map(link => link.href))
      .toEqual(["/plans", "/reports", "/qa-queue"]);
  });

  it.each(["PURCHASING", "PM", "MANAGEMENT"] as Role[])("offers reports to %s on home", role => {
    expect(homeIslandLinks({ roles: [role] }).map(link => link.href)).toEqual(["/reports"]);
  });

  it.each(["MASTERDATA_ADMIN", "PURCHASING", "PM", "MANAGEMENT"] as Role[])("returns %s to home after reading alerts", role => {
    expect(alertsIslandLink({ roles: [role] }).href).toBe("/home");
  });

  it("keeps QC shortcuts and routes QA alerts to the QA queue", () => {
    expect(homeIslandLinks({ roles: ["QC_HEAD"] }).map(link => link.href)).toEqual(["/plans/new", "/plans", "/reports", "/jobs"]);
    expect(alertsIslandLink({ roles: ["QC_INSPECTOR"] }).href).toBe("/jobs");
    expect(alertsIslandLink({ roles: ["QA_INSPECTOR"] }).href).toBe("/qa-queue");
    expect(alertsIslandLink({ roles: ["QA_HEAD"] }).href).toBe("/qa-queue");
    expect(homeIslandLinks({ roles: ["QA_HEAD", "QC_HEAD"] })[0].href).toBe("/plans/new");
  });

  it("keeps primary and expanded links within page grants for all role combinations", () => {
    for (const programRole of [...PROGRAM_ROLES, undefined]) {
      for (let mask = 0; mask < 2 ** ROLES.length; mask++) {
        const roles = ROLES.filter((_, index) => mask & (1 << index));
        const user = { roles, programRole };
        if (!hasAppAccess(user)) continue;
        for (const link of [...homeIslandLinks(user), alertsIslandLink(user)]) {
          expect(canAccessPage(roles, pages[link.href], programRole)).toBe(true);
          expect(link.shortLabel).toBeTruthy();
        }
      }
    }
  });
});
