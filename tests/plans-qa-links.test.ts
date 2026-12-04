import { describe, expect, it } from "vitest";
import { QA_HEAD_WORKSPACE_HREF, qaWorkspaceHref } from "@/lib/plans/qa-links";

describe("qaWorkspaceHref", () => {
  it("routes QA Head, Admin, and Dev to the QA tab of /plans where Accept/AQL/Assign live", () => {
    expect(qaWorkspaceHref(["QA_HEAD"])).toBe(QA_HEAD_WORKSPACE_HREF);
    expect(qaWorkspaceHref(["ADMIN"])).toBe(QA_HEAD_WORKSPACE_HREF);
    expect(qaWorkspaceHref(["QC_HEAD", "QA_HEAD"])).toBe(QA_HEAD_WORKSPACE_HREF);
    expect(qaWorkspaceHref([], "DEV")).toBe(QA_HEAD_WORKSPACE_HREF);
  });

  it("routes QA Inspector to /qa-queue (the inspector job list)", () => {
    expect(qaWorkspaceHref(["QA_INSPECTOR"])).toBe("/qa-queue");
  });

  it("returns null for QC-only roles that cannot access QA screens", () => {
    expect(qaWorkspaceHref(["QC_HEAD"])).toBeNull();
    expect(qaWorkspaceHref(["QC_INSPECTOR"])).toBeNull();
    expect(qaWorkspaceHref(["PURCHASING"])).toBeNull();
  });
});
