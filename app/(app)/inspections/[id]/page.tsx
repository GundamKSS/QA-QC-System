import { workQueueHref } from "@/lib/plans/qa-links";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { InspectionRunnerView } from "@/components/inspections/InspectionRunnerView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canInspectSide } from "@/lib/auth/roles";
import { actorIdOf } from "@/lib/inspections/api";
import type { StoredInspectionDraft } from "@/lib/inspections/draft";
import { getInspectionStore } from "@/lib/inspections/runtime";

export const metadata = { title: "การตรวจรับเครื่อง (Checklist Runner)" };

/**
 * Screen S06: Inspection Runner & Checklist View.
 * Displays the item-by-item runner for a claimed unit inspection.
 * Supports both live database claims and locally queued offline claims.
 * Wrapped in <Suspense> for Next.js Partial Prerendering (PPR) instant shell navigation.
 */
export default function InspectionRunnerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<CompressorLoader />}>
      <InspectionRunnerContent params={params} />
    </Suspense>
  );
}

async function InspectionRunnerContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePageAccess("scan", "/scan");
  const { id } = await params;
  const queueHref = workQueueHref(user.roles, user.programRole);

  let inspection = null;
  let template = null;
  let initialServerDraft: StoredInspectionDraft | null = null;
  let actorId: string | null = null;
  let denied = false;
  try {
    const store = getInspectionStore();
    inspection = await store.findInspection(id);
    if (inspection) {
      const side = inspection.role === "QA" ? "QA" : "QC";
      const isHeadOrAdmin =
        user.programRole === "DEV" ||
        user.roles.includes("ADMIN") ||
        user.roles.includes(side === "QA" ? "QA_HEAD" : "QC_HEAD");
      actorId = await actorIdOf(user);
      const isOwner = Boolean(actorId && inspection.inspectorId === actorId);
      if (!canInspectSide(user.roles, side, user.programRole) || (!isHeadOrAdmin && !isOwner)) {
        denied = true;
      } else {
        template = await store.getTemplate(inspection.planId, inspection.role, inspection.templateVersionId);
        if (inspection.status === "IN_PROGRESS" && isOwner && actorId) {
          initialServerDraft = (await store.getDraft?.(id, actorId)) ?? null;
        }
      }
    }
  } catch {
    // Keep an existing claim so the runner can retry loading its checklist.
  }

  if (denied) redirect("/no-access");

  return (
    <InspectionRunnerView
      key={id}
      id={id}
      initialInspection={inspection}
      initialTemplate={template}
      initialServerDraft={initialServerDraft}
      queueHref={queueHref}
      inspectorName={user.fullName || user.employeeCode}
    />
  );
}
