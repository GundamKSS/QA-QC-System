import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { InspectionCorrectionView } from "@/components/inspections/InspectionCorrectionView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canCorrectQcInspection } from "@/lib/auth/roles";
import { isInspectionGuid } from "@/lib/inspections/correction";
import { planIdOf } from "@/lib/plans/api";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ planId?: string | string[]; from?: string | string[] }>;
};

export const metadata = { title: "แก้ไขเช็กลิสต์การตรวจ (Admin)" };

export default function Page(props: Props) {
  return (
    <Suspense fallback={<CompressorLoader />}>
      <CorrectionPage {...props} />
    </Suspense>
  );
}

async function CorrectionPage({ params, searchParams }: Props) {
  const [{ id }, { planId, from }] = await Promise.all([params, searchParams]);
  const plan = typeof planId === "string" ? planIdOf(planId) : null;
  if (plan === null || !isInspectionGuid(id)) notFound();
  const returnSource = from === "report" ? "report" : "inspections";
  const user = await requirePageAccess(
    "plans",
    `/inspections/${id}/correction?planId=${plan}${returnSource === "report" ? "&from=report" : ""}`,
  );
  if (!canCorrectQcInspection(user)) redirect("/no-access");
  return (
    <InspectionCorrectionView
      planId={plan}
      inspectionId={id}
      returnTo={returnSource === "report" ? `/plans/${plan}/report` : `/plans/${plan}?tab=inspections`}
    />
  );
}
