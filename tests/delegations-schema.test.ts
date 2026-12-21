import { expect, it, vi } from "vitest";
import { delegationSchema } from "@/lib/delegations/schema";
import { checkCorrection } from "@/lib/delegations/lock";
import * as db from "@/lib/db/pool";
import { createSqlPlanStore } from "@/lib/db/plans";
import { loadQaQueueData } from "@/lib/qa/queue";

function connection(linked: number, ready: number) {
  const queries: string[] = [];
  const request = {
    input() { return this; },
    async query(query: string) {
      if (query.includes("COL_LENGTH")) return { recordset: [{ linked, ready }] };
      queries.push(query);
      return { recordset: [] };
    },
  };
  return { queries, pool: { request: () => request } as unknown as db.sql.ConnectionPool };
}

it.each([[0,0], [1,0], [1,1]])("reads QC and QA during migration 042 (linked %i, complete %i)", async (linked, ready) => {
  const { pool, queries } = connection(linked, ready);
  const mock = vi.spyOn(db, "getPool").mockResolvedValue(pool);
  try {
    const store = createSqlPlanStore();
    await store.workOrdersOf(1);
    await store.jobs(null);
    await loadQaQueueData();
    const statements = queries.join("\n");
    expect(statements).toContain("AS delegated_by");
    expect(statements).toContain("AS qa_wo_id");
    expect(statements.includes("w.delegation_id")).toBe(Boolean(linked));
    expect(statements.includes("dbo.work_order_delegations")).toBe(Boolean(ready));
  } finally {
    mock.mockRestore();
  }
});

it("allows ordinary corrections on 041 but rejects delegated first assignments", async () => {
  const { pool, queries } = connection(0, 0);
  const tx = pool as unknown as db.sql.Transaction;
  await checkCorrection(tx, "wo", "11");
  await expect(checkCorrection(tx, "wo", "11", true)).rejects.toMatchObject({ status: 503 });
  expect(queries).toHaveLength(0);
});

it("does not treat failed metadata reads as an old database", async () => {
  const pool = { request: () => ({ query: async () => { throw new Error("offline"); } }) } as unknown as db.sql.ConnectionPool;
  await expect(delegationSchema(pool)).rejects.toThrow("offline");
});
