import { workQueueItems } from "@/components/shell/nav";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { Suspense } from "react";
import { AppBack } from "@/components/ui/AppBack";
import { SignOutButton } from "@/components/dom/SignOutButton";
import { DisplayModeSection } from "@/components/display-mode/DisplayModeSection";
import { roleLabels, programRoleLabels, loginCopy } from "@/lib/config/experience";
import Link from "next/link";
import { requirePageAccess } from "@/lib/auth/dal";
import { canAccessPage, type AppPage } from "@/lib/auth/page-access";

export const metadata = { title: "เพิ่มเติม" };

const MORE_MENU = [
  { label: "มอบหมายสิทธิ์ชั่วคราว", href: "/delegations", page: "jobs" },
  { label: "แผนตรวจ", href: "/plans", page: "plans" },
  { label: "เปิดแผนตรวจ", href: "/plans/new", page: "plan-open" },
  { label: "รายงานผลการตรวจ", href: "/reports", page: "reports" },
  { label: "ข้อมูลหลัก", href: "/master", page: "master" },
  { label: "ผู้ใช้และสิทธิ์", href: "/admin/users", page: "pin-unlock" },
  { label: "ประวัติการใช้งาน (Audit)", href: "/admin/audit", page: "audit" },
  { label: "การตั้งค่า และอุปกรณ์", href: "/settings", page: "settings" },
] as const satisfies readonly { label: string; href: string; page: AppPage }[];

export default function MorePage() {
  return <Suspense fallback={<CompressorLoader label="กำลังโหลดบัญชี…" />}><Account /></Suspense>;
}

async function Account() {
  const user = await requirePageAccess("account", "/more");
  const isImpersonating = user.impersonatedByDev === true;
  const isDev = user.programRole === "DEV" || isImpersonating;
  const menu = MORE_MENU.filter((item) => canAccessPage(user.roles, item.page, user.programRole) || (item.page === "settings" && isDev))
    .map(item => {
      if (item.page === "pin-unlock" && !canAccessPage(user.roles, "users", user.programRole)) {
        return { ...item, label: "ปลดล็อก PIN ลูกทีม" };
      }
      if (item.page === "plans" && !canAccessPage(user.roles, "plan-open", user.programRole)) {
        return { ...item, label: "แผนตรวจ QA" };
      }
      return item;
    });
  const items = [...workQueueItems(user.roles, user.programRole), ...menu];
  return <div className="min-w-0 w-full space-y-6 p-4 sm:p-6">
    <AppBack href="/home">กลับหน้าหลัก</AppBack>
    <h1 className="text-2xl text-ti-50">บัญชีของฉัน</h1>
    <section className="space-y-3 app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium">{user.fullName}</h2>
          <p className="font-mono text-ti-200">{user.employeeCode}</p>
        </div>
        {isImpersonating && (
          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
            Dev สวมบทบาท
          </span>
        )}
      </div>
      {user.programRole && (
        <p className="text-sm text-ti-400">
          สิทธิ์ระบบกลาง: <span className="font-mono text-ti-200">{programRoleLabels[user.programRole] ?? user.programRole}</span>
        </p>
      )}
      <p className="text-sm text-ti-400">
        บทบาทในโปรแกรม: {user.roles.length > 0 ? user.roles.map(role => roleLabels[role] ?? role).join(" · ") : "ยังไม่ได้กำหนด"}
      </p>
      {isImpersonating && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-950/40 p-3 text-xs text-amber-300">
          โหมด Dev สวมบทบาท: {user.fullName} ({user.employeeCode})
          <Link href="/settings" className="ml-2 block sm:inline mt-1 sm:mt-0 underline font-semibold text-amber-200">
            สลับบทบาท →
          </Link>
        </div>
      )}
      <SignOutButton />
    </section>
    <DisplayModeSection />
    {/* Places that may have no tab on mobile (docs/09 §2, docs/16 §0): shown only to roles that may open them. */}
    {items.length > 0 && (
      <nav aria-label="เมนูอื่น" className="space-y-2">
        <h2 className="text-sm font-medium text-ti-400">เมนูอื่น</h2>
        <ul className="divide-y divide-carbon-700 app-panel rounded-panel border border-carbon-700 bg-carbon-800">
          {items.map((item) => <li key={item.href}><Link href={item.href} className="flex h-12 items-center px-5 text-ti-200 hover:text-ti-50">{item.label}</Link></li>)}
        </ul>
      </nav>
    )}
    <p lang="en" className="font-mono text-xs text-ti-500">{loginCopy.footer}</p>
  </div>;
}
