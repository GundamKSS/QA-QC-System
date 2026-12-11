import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { Suspense } from "react";
import { ScanView } from "@/components/scan/ScanView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canAccessPage } from "@/lib/auth/page-access";

export const metadata = { title: "สแกนตรวจเครื่อง" };

export default function ScanPage() {
  return (
    <Suspense fallback={<CompressorLoader label="กำลังโหลด…" />}>
      <ScanPageContent />
    </Suspense>
  );
}

async function ScanPageContent() {
  const user = await requirePageAccess("scan", "/scan");
  const hasQa = user.roles.includes("QA_INSPECTOR") || user.roles.includes("QA_HEAD");
  const hasQc = user.roles.includes("QC_INSPECTOR") || user.roles.includes("QC_HEAD");
  const side: "QA" | "QC" | undefined = hasQa && !hasQc ? "QA" : hasQc && !hasQa ? "QC" : undefined;
  const canOpenPlan = canAccessPage(user.roles, "plan-open", user.programRole);

  return <ScanView side={side} canOpenPlan={canOpenPlan} />;
}
