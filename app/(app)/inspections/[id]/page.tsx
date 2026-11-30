import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { Suspense } from "react";
import { InspectionRunnerView } from "@/components/inspections/InspectionRunnerView";
import { requirePageAccess } from "@/lib/auth/dal";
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

  let inspection = null;
  let template = null;
  try {
    const store = getInspectionStore();
    inspection = await store.findInspection(id);
    if (inspection) {
      template = await store.getTemplate(inspection.planId, inspection.role, inspection.templateVersionId);
    }
  } catch {
    // Keep an existing claim so the runner can retry loading its checklist.
  }

  return (
    <InspectionRunnerView
      key={id}
      id={id}
      initialInspection={inspection}
      initialTemplate={template}
      inspectorName={user.fullName || user.employeeCode}
    />
  );
}
