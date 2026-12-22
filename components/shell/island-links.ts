import { workQueueHref } from "@/lib/plans/qa-links";
import { canAccessPage, type AppPage } from "@/lib/auth/page-access";
import type { SessionUser } from "@/lib/auth/types";

type Viewer = Pick<SessionUser, "roles" | "programRole">;
export type IslandLink = { label: string; shortLabel: string; href: string; icon: "plus" | "arrow" };

function link(label: string, href: string, icon: IslandLink["icon"] = "arrow"): IslandLink {
  return { label, shortLabel: label, href, icon };
}

export function alertsIslandLink(user: Viewer): IslandLink {
  const href = workQueueHref(user.roles, user.programRole);
  if (href === "/jobs") return link("ใบงาน", href);
  if (href === "/qa-queue") return link("คิว QA", href);
  return link("หน้าหลัก", "/home");
}

/** First permitted link is the primary action. The rest appear in the expanded panel. */
export function homeIslandLinks(user: Viewer) {
  const can = (page: AppPage) => canAccessPage(user.roles, page, user.programRole);
  const links: IslandLink[] = [];
  if (can("plan-open")) links.push(link("เปิดแผน", "/plans/new", "plus"));
  if (can("plans")) links.push(link("รายการแผน", "/plans"));
  if (can("reports")) links.push(link("รายงาน", "/reports"));
  if (can("qa-queue")) links.push(link("คิว QA", "/qa-queue"));
  if (workQueueHref(user.roles, user.programRole) === "/jobs") links.push(link("ใบงาน", "/jobs"));
  return links;
}
