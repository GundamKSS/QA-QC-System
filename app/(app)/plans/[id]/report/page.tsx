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
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ showCorrections?: string }>;
}) {
  return (
    <Suspense fallback={<InspectionReportLoading />}>
      <PlanReportContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function PlanReportContent({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ showCorrections?: string }>;
}) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  const showCorrections = (await searchParams).showCorrections === "1";
  const reportHref = `/plans/${id}/report${showCorrections ? "?showCorrections=1" : ""}`;
  const user = await requirePageAccess("reports", reportHref);
  const canViewPlan = user.roles.some((r) => ["QC_HEAD", "QA_HEAD", "ADMIN"].includes(r));
  const canEditSummary =
    user.programRole === "DEV" ||
    user.roles.some((r) => ["ADMIN", "QC_HEAD", "QA_HEAD", "QC_INSPECTOR", "QA_INSPECTOR"].includes(r));

  return (
    <InspectionReportView
      key={reportHref}
      planId={Number(id)}
      initialShowCorrections={showCorrections}
      canViewPlan={canViewPlan}
      canEditSummary={canEditSummary}
      userRoles={user.roles}
      programRole={user.programRole}
    />
  );
}
