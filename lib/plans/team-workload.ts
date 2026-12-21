import type { JobAssignee, JobItem } from "@/lib/plans/jobs";
import { OPEN_WORK_ORDER_STATUSES } from "@/lib/plans/rules";
import type { Inspector } from "@/lib/plans/store";

type Assignment = { job: JobItem; person: JobAssignee };

export function teamWorkload(jobs: JobItem[], inspectors: Inspector[]) {
  const team = new Map<string, { name: string; assignments: Assignment[] }>();
  for (const inspector of inspectors) team.set(inspector.id, { name: inspector.name, assignments: [] });
  for (const job of jobs) {
    if (job.type === "QA" || !OPEN_WORK_ORDER_STATUSES.includes(job.status)) continue;
    for (const person of job.assignees) {
      // Keep outstanding assignments visible even when the inspector is no longer active.
      const row = team.get(person.userId) ?? { name: person.name, assignments: [] };
      row.assignments.push({ job, person });
      team.set(person.userId, row);
    }
  }
  return Array.from(team, ([id, { name, assignments }]) => {
    let done = 0, remaining = 0, shared = 0, drafts = 0, rework = 0;
    const known = assignments.every(({ person }) => person.doneQty != null);
    for (const { person } of assignments) {
      done += person.doneQty ?? 0;
      drafts += person.inProgressQty ?? 0;
      rework += person.reworkPending ?? 0;
      if (person.targetQty == null) shared++;
      else remaining += Math.max(0, person.targetQty - (person.doneQty ?? 0));
    }
    return { id, name, assignments, known, done, remaining, shared, drafts, rework };
  }).sort((a, b) => b.remaining - a.remaining || b.assignments.length - a.assignments.length || a.name.localeCompare(b.name, "th"));
}
