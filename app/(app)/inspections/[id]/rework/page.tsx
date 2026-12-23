import { workQueueHref } from "@/lib/plans/qa-links";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { AppBack } from "@/components/ui/AppBack";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ReworkRunnerView } from "@/components/inspections/ReworkRunnerView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canInspectSide } from "@/lib/auth/roles";
import { actorIdOf } from "@/lib/inspections/api";
import { getInspectionStore } from "@/lib/inspections/runtime";

export const metadata = { title: "ตัวตรวจ Rework (Screen S08)" };

/**
 * Screen S08: Rework Runner Page.
 * Loads failed items from previous inspection round and renders the Rework Runner.
 * Wrapped in <Suspense> for Next.js Partial Prerendering (PPR) instant shell navigation.
 */
export default function ReworkRunnerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<CompressorLoader />}>
      <ReworkRunnerContent params={params} />
    </Suspense>
  );
}

async function ReworkRunnerContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePageAccess("scan", "/scan");
  const { id } = await params;
  const queueHref = workQueueHref(user.roles, user.programRole);

  let details = null;
  try {
    const store = getInspectionStore();
    details = await store.getReworkDetails(id);
  } catch (err) {
    console.error("Failed to load rework details for ID", id, err);
    details = null;
  }

  if (!details) {
    return (
      <div className="min-w-0 w-full max-w-xl mx-auto p-4 sm:p-6 space-y-4 text-center">
        <div className="app-panel rounded-panel border border-fail/40 bg-carbon-800 p-8 space-y-3">
          <h1 className="text-lg font-bold text-ti-50">ไม่พบรายการที่ต้อง Rework</h1>
          <p className="text-sm text-ti-400">
            รายการตรวจนี้อาจได้รับการแก้ไขแล้ว หรือไม่ได้อยู่ในสถานะส่งซ่อม
          </p>
          <div className="pt-2 flex justify-center">
            <AppBack href={queueHref}>กลับหน้ารวมงาน</AppBack>
          </div>
        </div>
      </div>
    );
  }

  const side = details.inspection.role === "QA" ? "QA" : "QC";
  const actorId = await actorIdOf(user);
  const isAssignedInspector = Boolean(
    actorId &&
      (details.inspection.inspectorId === actorId ||
        details.adminOrder?.assignedInspectorId === actorId),
  );
  // Admin-ordered rework and QA "ส่งกลับให้ QC แก้ไข" are both fixed by the QC side.
  const canQcHandleAdminRework =
    (Boolean(details.adminOrder) || side === "QA") &&
    canInspectSide(user.roles, "QC", user.programRole);
  if (
    !canInspectSide(user.roles, side, user.programRole) &&
    !isAssignedInspector &&
    !canQcHandleAdminRework
  ) {
    redirect("/no-access");
  }

  return (
    <ReworkRunnerView
      details={details}
      queueHref={queueHref}
      inspectorName={user.fullName || user.employeeCode}
    />
  );
}
