import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requirePageAccess } from "@/lib/auth/dal";
import { InspectionReportView } from "@/components/reports/InspectionReportView";
import { InspectionReportLoading } from "@/components/reports/InspectionReportLoading";

export const metadata = {
  title: "รายงานผลการตรวจคุณภาพ (Inspection Report) | QA & QC System",
  description: "ใบรับรองและรายงานผลการตรวจสอบคุณภาพระดับล็อต (Screen S15 / docs/02 FR-RPT-01..08)",
};

export default function PlanReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<InspectionReportLoading />}>
      <PlanReportContent params={params} />
    </Suspense>
  );
}

async function PlanReportContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  const user = await requirePageAccess("reports", `/plans/${id}/report`);
  const canViewPlan = user.roles.some((r) => ["QC_HEAD", "QA_HEAD", "ADMIN"].includes(r));
  const canEditSummary =
    user.programRole === "DEV" ||
    user.roles.some((r) => ["ADMIN", "QC_HEAD", "QA_HEAD", "QC_INSPECTOR", "QA_INSPECTOR"].includes(r));

  return (
    <InspectionReportView
      key={id}
      planId={Number(id)}
      canViewPlan={canViewPlan}
      canEditSummary={canEditSummary}
      userRoles={user.roles}
      programRole={user.programRole}
    />
  );
}
