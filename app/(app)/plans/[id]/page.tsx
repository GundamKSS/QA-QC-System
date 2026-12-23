import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PlanDetailView } from "@/components/plans/PlanDetailView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canCorrectQcInspection } from "@/lib/auth/roles";
import { dbConfigured } from "@/lib/db/config";
import { canAccessPage } from "@/lib/auth/page-access";
import { parsePlanDetailQuery, type PlanDetailQuery } from "@/lib/plans/detail-query";
import { qaWorkspaceHref } from "@/lib/plans/qa-links";

export const metadata = { title: "รายละเอียดแผน" };

export default function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<PlanDetailQuery> }) {
  return (
    <Suspense fallback={<CompressorLoader label="กำลังโหลด…" />}>
      <Plan params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * Checks the role and the plan id and reads the address (`?tab=`, `?opened=`); the plan, its history and its work
 * orders are read from `GET /api/plans/[id]` and `GET /api/plans/[id]/work-order-list` (components/plans).
 */
async function Plan({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<PlanDetailQuery> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  const user = await requirePageAccess("plans", `/plans/${id}`);
  const isQcHeadOrAdmin = user.roles.includes("QC_HEAD") || user.roles.includes("ADMIN");
  return (
    <PlanDetailView
      planId={Number(id)}
      {...parsePlanDetailQuery(await searchParams)}
      canEdit={canAccessPage(user.roles, "plan-open", user.programRole)}
      canManageWork={canAccessPage(user.roles, "work-order", user.programRole)}
      canCorrectInspection={dbConfigured() && canCorrectQcInspection(user)}
      isHead={isQcHeadOrAdmin}
      canRecall={user.roles.includes("QC_HEAD")}
      qaHref={qaWorkspaceHref(user.roles, user.programRole)}
    />
  );
}
