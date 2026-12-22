import { canInspectSide } from "@/lib/auth/roles";
import { canAccessPage } from "@/lib/auth/page-access";
import type { ProgramRole, Role } from "@/lib/auth/types";

/**
 * Head QA's workspace (accept → set AQL → assign inspectors → confirm) lives in the QA tab of `/plans`
 * (`QaPlanListView`). `/qa-queue` is the inspectors' job list (`JobsView`) and has no accept button.
 */
export const QA_HEAD_WORKSPACE_HREF = "/plans?tab=qa";

/**
 * Where "ไปหน้า QA" links should send this user, or null when they can't open any QA screen
 * (e.g. a QC-only Head, for whom `/qa-queue` answers 404).
 */
export function qaWorkspaceHref(roles: readonly Role[], programRole?: ProgramRole): string | null {
  if (programRole === "DEV" || roles.includes("QA_HEAD") || roles.includes("ADMIN")) return QA_HEAD_WORKSPACE_HREF;
  if (canAccessPage(roles, "qa-queue", programRole)) return "/qa-queue";
  return null;
}

/** Shared jobs permission also covers history and delegations. Only QC staff need the QC queue. */
export function workQueueHref(roles: readonly Role[], programRole?: ProgramRole) {
  if (canAccessPage(roles, "jobs", programRole) && canInspectSide(roles, "QC", programRole)) return "/jobs";
  if (canAccessPage(roles, "qa-queue", programRole)) return "/qa-queue";
  return "/home";
}
