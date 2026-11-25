import { thaiToday } from "@/lib/plans/rules";

/** Calendar days since assignment, using Bangkok's date rather than elapsed hours. */
export function jobPendingDays(assignedAt: string, at = new Date()): number {
  const assigned = new Date(assignedAt);
  if (!Number.isFinite(assigned.getTime())) return 0;
  const start = Date.parse(`${thaiToday(assigned)}T00:00:00Z`);
  const today = Date.parse(`${thaiToday(at)}T00:00:00Z`);
  return Number.isFinite(start) ? Math.max(0, Math.floor((today - start) / 86_400_000)) : 0;
}
