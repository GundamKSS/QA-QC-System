"use client";

import { useState } from "react";
import { PageIsland, useDynamicIslandActions } from "@/components/shell/DynamicIslandProvider";
import { CentralUsersPermissions } from "./CentralUsersPermissions";
import { UsersView } from "./UsersView";
import type { FieldRole } from "./UserAdminForms";

type Props = {
  canManage: boolean;
  canGrantDev: boolean;
  fieldRoles: FieldRole[];
};

/**
 * Minimalist segmented tabs for `/admin/users`:
 * - Admin / Dev see Central Users (default) & Field PIN Users.
 * - QC Head / QA Head see Field PIN Users directly.
 */
export function UsersManagementTabs({ canManage, canGrantDev, fieldRoles }: Props) {
  const { collapse } = useDynamicIslandActions();
  const [tab, setTab] = useState<"central" | "local">(canManage ? "central" : "local");

  if (!canManage) {
    return (
      <>
        <PageIsland
          back={{ href: "/home", label: "หน้าหลัก" }}
          title="ผู้ใช้หน้างาน (PIN)"
          statusBadge={{ label: "สิทธิ์หัวหน้างาน", tone: "neutral" }}
        />
        <UsersView canManage={false} fieldRoles={fieldRoles} />
      </>
    );
  }

  return (
    <div className="space-y-5">
      <PageIsland
        back={{ href: "/home", label: "หน้าหลัก" }}
        title="จัดการผู้ใช้"
        statusBadge={{
          label: tab === "central" ? "ระบบกลาง" : "หน้างาน (PIN)",
          tone: "info",
        }}
        hideExpandButton
        expandedContent={
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setTab("central");
                collapse();
              }}
              className={`flex-1 cursor-pointer rounded-full px-3 py-1.5 text-center font-semibold transition-colors ${
                tab === "central"
                  ? "bg-ember-500 text-white"
                  : "border border-carbon-700/60 bg-carbon-900/45 text-ti-200 hover:bg-carbon-700/40"
              }`}
            >
              ผู้ใช้ระบบกลาง
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("local");
                collapse();
              }}
              className={`flex-1 cursor-pointer rounded-full px-3 py-1.5 text-center font-semibold transition-colors ${
                tab === "local"
                  ? "bg-ember-500 text-white"
                  : "border border-carbon-700/60 bg-carbon-900/45 text-ti-200 hover:bg-carbon-700/40"
              }`}
            >
              ผู้ใช้หน้างาน (PIN)
            </button>
          </div>
        }
      />
      <div
        role="tablist"
        aria-label="ประเภทผู้ใช้"
        className="inline-flex rounded-full bg-carbon-950/90 p-1 border border-carbon-700/70 gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "central"}
          onClick={() => setTab("central")}
          className={`h-9 rounded-full px-4 text-sm font-medium transition-all cursor-pointer ${
            tab === "central"
              ? "bg-carbon-800 text-ti-50 shadow-sm ring-1 ring-carbon-700/60"
              : "text-ti-400 hover:text-ti-100"
          }`}
        >
          ผู้ใช้ระบบกลาง
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "local"}
          onClick={() => setTab("local")}
          className={`h-9 rounded-full px-4 text-sm font-medium transition-all cursor-pointer ${
            tab === "local"
              ? "bg-carbon-800 text-ti-50 shadow-sm ring-1 ring-carbon-700/60"
              : "text-ti-400 hover:text-ti-100"
          }`}
        >
          ผู้ใช้หน้างาน (PIN)
        </button>
      </div>

      {tab === "central" ? (
        <CentralUsersPermissions canGrantDev={canGrantDev} />
      ) : (
        <UsersView canManage={canManage} fieldRoles={fieldRoles} />
      )}
    </div>
  );
}
