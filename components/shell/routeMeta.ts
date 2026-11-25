import type { ProgramRole, Role } from "@/lib/auth/types";
import { masterBySlug } from "@/lib/master/registry";
import { bottomTabs, isActive, sidebarSections } from "@/components/shell/nav";

export type BackTarget = {
  href: string;
  label: string;
};

/** Title of the current place, taken from the same nav data as the tabs and sidebar. */
export function pageTitle(pathname: string, roles: Role[], programRole?: ProgramRole): string {
  const items = [
    ...bottomTabs(roles, programRole),
    ...sidebarSections(roles, programRole).flatMap((section) => section.items),
  ];
  return (
    items.find((item) => pathname === item.href)?.label ??
    items.find((item) => isActive(pathname, item))?.label ??
    "QA & QC System"
  );
}

/** Specific master-table title when on `/master/<table>` or checklist configurator. */
export function masterPageTitle(pathname: string): string | undefined {
  if (/^\/master\/[^/]+$/i.test(pathname)) {
    return masterBySlug(pathname.split("/")[2] ?? "")?.label;
  }
  if (/^\/master\/checklist-templates\/[^/]+$/i.test(pathname)) {
    return "จัดลำดับเช็คลิสต์";
  }
  return undefined;
}

/** Back destination & label shared by TopAppBar and the global Dynamic Island. */
export function getBackTarget(pathname: string): BackTarget | null {
  if (pathname === "/home" || pathname === "/" || pathname === "/login" || pathname === "/change-password") {
    return null;
  }
  if (/^\/inspections\/[^/]+$/i.test(pathname)) {
    return null; // Inspection runner uses its own InspectionStepIsland
  }

  if (/^\/master\/checklist-templates\/[^/]+$/i.test(pathname)) {
    return { href: "/master/checklist-templates", label: "เทมเพลตเช็คลิสต์" };
  }
  if (/^\/master\/model-checklists\/[^/]+$/i.test(pathname)) {
    return { href: "/master/checklist-templates", label: "เทมเพลตเช็คลิสต์" };
  }
  if (pathname === "/master/model-checklists") {
    return { href: "/master/checklist-templates", label: "เทมเพลตเช็คลิสต์" };
  }
  if (pathname.startsWith("/master/") && pathname !== "/master") {
    return { href: "/master", label: "ข้อมูลหลัก" };
  }
  if (/^\/plans\/\d+\/work-orders\/new$/i.test(pathname)) {
    const id = pathname.split("/")[2];
    return { href: `/plans/${id}?tab=work`, label: "แผนงาน" };
  }
  if (/^\/plans\/\d+\/report$/i.test(pathname)) {
    const id = pathname.split("/")[2];
    return { href: `/plans/${id}`, label: "รายละเอียดแผน" };
  }
  if (/^\/plans\/\d+$/i.test(pathname) || pathname === "/plans/new") {
    return { href: "/plans", label: "รายการแผน" };
  }
  if (/^\/inspections\/[^/]+\/rework$/i.test(pathname)) {
    return { href: "/jobs", label: "งานของฉัน" };
  }

  return { href: "/home", label: "หน้าหลัก" };
}

/** Hysteresis check so the floating Dynamic Island never flickers around the scroll threshold. */
export function shouldShowAppIsland(
  currentlyVisible: boolean,
  scrollY: number,
  enterPx = 56,
  exitPx = 28,
): boolean {
  if (!Number.isFinite(scrollY)) return currentlyVisible;
  if (!currentlyVisible && scrollY >= enterPx) return true;
  if (currentlyVisible && scrollY <= exitPx) return false;
  return currentlyVisible;
}

/** Routes that manage their own dedicated floating HUD (e.g. InspectionStepIsland or camera). */
export function isIslandSuppressedRoute(pathname: string): boolean {
  if (/^\/inspections\/[^/]+$/i.test(pathname)) return true;
  if (pathname === "/scan") return true;
  return false;
}
