import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import type { Viewport } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { authPolicy } from "@/lib/config/auth";
import { requireUser } from "@/lib/auth/dal";
import { getCurrentDevicePolicy } from "@/lib/auth/devices";
import { IdleTimeoutGuard } from "@/components/dom/IdleTimeoutGuard";
import { AppSidebar } from "@/components/shell/AppSidebar";
import { BottomTabBar } from "@/components/shell/BottomTabBar";
import { DynamicIsland } from "@/components/shell/DynamicIsland";
import { DynamicIslandProvider } from "@/components/shell/DynamicIslandProvider";
import { OfflineRunnerHost } from "@/components/inspections/OfflineRunnerHost";
import { TopAppBar } from "@/components/shell/TopAppBar";
import { NotificationProvider } from "@/components/notifications/NotificationProvider";
import { ConfirmDialogProvider } from "@/components/feedback/ConfirmDialogProvider";
import { DisplayModeLagDialog } from "@/components/display-mode/DisplayModeLagDialog";
import { AppHoverMotion } from "@/components/shell/AppHoverMotion";

export const viewport: Viewport = {
  themeColor: "#f1ebdf",
  colorScheme: "light",
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<CompressorLoader />}>
      <AppShellContent>{children}</AppShellContent>
    </Suspense>
  );
}

async function AppShellContent({ children }: { children: React.ReactNode }) {
  await connection();
  const user = await requireUser(authPolicy.homePath);
  const devicePolicy = await getCurrentDevicePolicy();

  return (
    <div data-qcheck-employee={user.employeeCode} className="app-theme-sand app-arrival min-h-dvh flex bg-carbon-900 text-ti-50 selection:bg-ember-500 selection:text-carbon-950 print:block print:min-h-0 print:bg-white print:text-black">
      <AppHoverMotion />
      <IdleTimeoutGuard policy={devicePolicy} />
      <DisplayModeLagDialog />
      <NotificationProvider key={user.id} userId={user.id}>
        <ConfirmDialogProvider>
          <DynamicIslandProvider>
            {/* Desktop/Tablet icon rail (hidden on mobile & print) — floats over the full-width content */}
            <div className="print:hidden">
              <AppSidebar user={user} />
            </div>

            {/* App-wide floating Dynamic Island (morphs per active page on scroll) */}
            <DynamicIsland roles={user.roles} programRole={user.programRole} />

            {/* Main App Content Area */}
            <div className="flex-1 flex flex-col min-w-0 print:block">
              <div className="print:hidden">
                <TopAppBar roles={user.roles} programRole={user.programRole} />
              </div>
              <main className="app-page-area min-w-0 w-full flex-1 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:pb-8 sm:pl-[80px] print:!p-0 print:!m-0">
                <OfflineRunnerHost>{children}</OfflineRunnerHost>
              </main>
            </div>

            {/* Mobile Bottom Tab Bar (hidden on desktop & print) */}
            <div className="print:hidden">
              <BottomTabBar roles={user.roles} programRole={user.programRole} />
            </div>
          </DynamicIslandProvider>
        </ConfirmDialogProvider>
      </NotificationProvider>
    </div>
  );
}
