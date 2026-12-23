import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/dal";
import { canAccessPage } from "@/lib/auth/page-access";
import { SettingsView } from "@/components/settings/SettingsView";

export const metadata = { title: "การตั้งค่า และอุปกรณ์" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<CompressorLoader label="กำลังโหลดการตั้งค่า…" />}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  const user = await requireUser("/settings");
  const isDevMode = user.programRole === "DEV" || user.impersonatedByDev === true;
  const canOpenSettings = canAccessPage(user.roles, "settings", user.programRole);

  if (!canOpenSettings && !isDevMode) {
    notFound();
  }

  return <SettingsView isDevMode={isDevMode} canManageDevices={canOpenSettings} />;
}
