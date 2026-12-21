import { expect, it } from "vitest";
import type { JobItem } from "@/lib/plans/jobs";
import { preservesQcProgress } from "@/lib/plans/job-progress";
import { teamWorkload } from "@/lib/plans/team-workload";

it("groups open QC work by person, keeps idle staff and separates shared targets", () => {
  const job = (doneQty: number, targetQty: number | null, status = "IN_PROGRESS", type = "QC") =>
    ({ type, status, assignees: [{ userId: "1", name: "A", doneQty, targetQty, inProgressQty: 1 }] }) as JobItem;
  const rows = teamWorkload([
    job(3, 2), job(1, 4, "RETURNED"), job(1, null), job(0, 4, "CLOSED"), job(0, 5, "IN_PROGRESS", "QA"),
  ], [{ id: "2", name: "B", code: "B", openWorkOrders: 0 }]);
  expect(rows).toMatchObject([
    { id: "1", done: 5, remaining: 3, shared: 1, drafts: 3 },
    { id: "2", assignments: [] },
  ]);
});

it("allows moving unstarted units while retaining work already claimed", () => {
  const started = [{ userId: "1", units: 2 }];
  expect(preservesQcProgress(started, ["2", "1"], [3, 2])).toBe(true);
  expect(preservesQcProgress(started, ["1", "2"], [1, 4])).toBe(false);
  expect(preservesQcProgress(started, ["2"])).toBe(false);
});
