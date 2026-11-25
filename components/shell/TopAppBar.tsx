"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { QMark } from "@/components/dom/Wordmark";
import type { ProgramRole, Role } from "@/lib/auth/types";
import { NetworkSyncBadge } from "@/components/inspections/NetworkSyncBadge";
import { masterPageTitle, pageTitle } from "@/components/shell/routeMeta";

/**
 * Workspace top bar (non-sticky): stays cleanly at the top of the page while
 * the global Dynamic Island takes over floating navigation & controls on scroll.
 */
export function TopAppBar({ roles, programRole }: { roles: Role[]; programRole?: ProgramRole }) {
  const pathname = usePathname();
  const isInspectionRunner = /^\/inspections\/[^/]+$/i.test(pathname);
  const title = masterPageTitle(pathname) ?? pageTitle(pathname, roles, programRole);

  if (isInspectionRunner) {
    return (
      <header className="app-topbar relative z-30 bg-carbon-800 border-b border-carbon-700/60 pt-[env(safe-area-inset-top)] sm:pl-[104px]">
        <div className="h-16 px-3.5 sm:px-6 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <QMark className="h-7 w-auto shrink-0" />
            <span className="text-lg font-semibold text-ti-50 tracking-tight truncate">
              QA & QC System
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            <NetworkSyncBadge />
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("qcheck:runner-cancel"))}
              className="h-11 rounded-2xl bg-ember-500 hover:bg-ember-400 px-4 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer"
              title="พักหรือยกเลิกการตรวจเครื่องนี้"
            >
              พัก / ยกเลิกตรวจ
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="app-topbar relative z-30 bg-carbon-800 border-b border-carbon-700/60 pt-[env(safe-area-inset-top)] sm:pl-[104px] print:hidden">
      <div className="h-14 px-4 sm:px-6 flex items-center gap-3">
        <Link href="/home" aria-label="QA & QC System หน้าหลัก" className="md:hidden shrink-0">
          <QMark className="h-6 w-auto" />
        </Link>
        <div className="app-location">
          <span lang="en">QA & QC SYSTEM / WORKSPACE</span>
          <p className="text-base font-medium text-ti-50 truncate">{title}</p>
        </div>
        <NetworkSyncBadge className="ml-auto" />
      </div>
    </header>
  );
}
