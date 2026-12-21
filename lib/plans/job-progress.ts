import { OPEN_WORK_ORDER_STATUSES, thaiToday, type WorkOrderStatus } from "@/lib/plans/rules";

/** Calendar days since assignment, using Bangkok's date rather than elapsed hours. */
export function jobPendingDays(assignedAt: string, at = new Date()): number {
  const assigned = new Date(assignedAt);
  if (!Number.isFinite(assigned.getTime())) return 0;
  const start = Date.parse(`${thaiToday(assigned)}T00:00:00Z`);
  const today = Date.parse(`${thaiToday(at)}T00:00:00Z`);
  return Number.isFinite(start) ? Math.max(0, Math.floor((today - start) / 86_400_000)) : 0;
}

type Assignment = { doneQty?: number; targetQty?: number | null };

// Previously completed orders may have exhausted the call-in with uneven assignments.
export function qcAssignmentRemaining(person: Assignment, hasCapacity = true) {
  const required = hasCapacity ? (person.targetQty ?? 1) : 1;
  return Math.max(0, required - (person.doneQty ?? 0));
}

export function assignmentsMet(job: { qtyDone: number; calledQty: number; assignees: readonly Assignment[] }) {
  return job.assignees.every((person) => qcAssignmentRemaining(person, job.qtyDone < job.calledQty) === 0);
}

/** SUBMITTED QC orders can still accept inspections until handoff or the called quantity is reached. */
export function acceptsInspections(job: { type: string; status: WorkOrderStatus; qtyDone: number; calledQty: number }) {
  if (job.type !== "QC") return OPEN_WORK_ORDER_STATUSES.includes(job.status);
  return job.qtyDone < job.calledQty && (job.status === "SUBMITTED" || OPEN_WORK_ORDER_STATUSES.includes(job.status));
}

/** A QC inspector can use their remaining assignment, or take unreserved capacity. */
export function canClaimQc(job: {
  type?: string; calledQty?: number; qtyDone: number;
  assignees?: readonly (Assignment & { userId: string })[];
}, userId: string) {
  if (job.type !== "QC" || !job.calledQty || !job.assignees?.length) return false;
  const remaining = job.calledQty - job.qtyDone;
  const mine = job.assignees.find((person) => person.userId === userId);
  if (!mine || remaining <= 0) return false;
  if (qcAssignmentRemaining(mine) > 0) return true;
  const reserved = job.assignees.reduce((sum, person) => sum + qcAssignmentRemaining(person), 0);
  return remaining > reserved;
}

export function preservesQcProgress(
  started: readonly { userId: string; units: number }[],
  ids: readonly string[],
  targets?: readonly (number | null)[],
) {
  return started.every(({ userId, units }) => {
    const slot = ids.indexOf(userId);
    const target = targets?.[slot];
    return slot >= 0 && (target == null || target >= units);
  });
}
