import { alertsIslandLink } from "@/components/shell/island-links";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { Suspense } from "react";
import { AlertsList } from "@/components/notifications/AlertsList";
import { requirePageAccess } from "@/lib/auth/dal";

export const metadata = { title: "แจ้งเตือน" };

export default function AlertsPage() {
  return <Suspense fallback={<CompressorLoader label="กำลังโหลดแจ้งเตือน…" />}><AlertsContent /></Suspense>;
}

async function AlertsContent() {
  const user = await requirePageAccess("alerts", "/alerts");
  return <AlertsList destination={alertsIslandLink(user)} />;
}
