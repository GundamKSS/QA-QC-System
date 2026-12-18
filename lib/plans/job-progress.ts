import { OPEN_WORK_ORDER_STATUSES, thaiToday, type WorkOrderStatus } from "@/lib/plans/rules";

/** Calendar days since assignment, using Bangkok's date rather than elapsed hours. */
export function jobPendingDays(assignedAt: string, at = new Date()): number {
  const assigned = new Date(assignedAt);
  if (!Number.isFinite(assigned.getTime())) return 0;
  const start = Date.parse(`${thaiToday(assigned)}T00:00:00Z`);
  const today = Date.parse(`${thaiToday(at)}T00:00:00Z`);
  return Number.isFinite(start) ? Math.max(0, Math.floor((today - start) / 86_400_000)) : 0;
}

type Assignment = { doneQty?: number };

export function assignmentsMet(people: readonly Assignment[]) {
  return people.every((person) => (person.doneQty ?? 0) >= 1);
}

/** SUBMITTED means the QC minimum was reached. Handoff to QA closes the work order. */
export function acceptsInspections(job: { type: string; status: WorkOrderStatus; qtyDone: number; calledQty: number }) {
  if (job.type !== "QC") return OPEN_WORK_ORDER_STATUSES.includes(job.status);
  return job.qtyDone < job.calledQty && (job.status === "SUBMITTED" || OPEN_WORK_ORDER_STATUSES.includes(job.status));
}

/** Reserve one machine for every other inspector who has yet to start. */
export function canInspectExtra(job: {
  type?: string; calledQty?: number; qtyDone: number;
  assignees?: readonly (Assignment & { userId: string })[];
}, userId: string) {
  if (job.type !== "QC" || !job.calledQty || !job.assignees?.length) return false;
  const reserved = job.assignees.filter((person) => person.userId !== userId && !person.doneQty).length;
  return extraQcAvailable(job.calledQty, job.qtyDone, reserved);
}

export function extraQcAvailable(called: number, claimed: number, reserved: number) {
  return called - claimed > reserved;
}
