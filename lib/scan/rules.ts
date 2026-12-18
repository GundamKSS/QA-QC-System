import { canInspectExtra } from "@/lib/plans/job-progress";
import type { JobAssignee, JobItem } from "@/lib/plans/jobs";

export function isJobCompletedForUser(
  job: Pick<JobItem, "qtyNeed" | "qtyDone"> & Partial<Pick<JobItem, "type" | "calledQty">> & { assignees?: readonly JobAssignee[] },
  userId: string | null,
): boolean {
  const person = job.assignees?.find((p) => p.userId === userId);
  if (job.type === "QC" && person) {
    if (job.calledQty != null && job.qtyDone >= job.calledQty) return true;
    if (!person.doneQty || person.reworkPending) return false;
    return !canInspectExtra(job, person.userId);
  }
  if (job.qtyNeed > 0 && job.qtyDone >= job.qtyNeed) return true;
  return person?.targetQty != null && (person.doneQty ?? 0) >= person.targetQty && !person.reworkPending;
}
