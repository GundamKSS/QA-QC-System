import "server-only";
import type { PlanStore } from "@/lib/plans/store";

export async function recallFromQa(store: PlanStore, planId: number, reason: string, actorId: string) {
  const plan = await store.getPlan(planId);
  if (!plan) return { kind: "not_found" } as const;
  if (plan.status !== "QA_PENDING") return { kind: "conflict" } as const;
  const recalled = await store.recallFromQa(planId, { by: actorId, reason });
  if (!recalled) return { kind: "conflict" } as const;
  return { kind: "recalled", planNo: plan.planNo } as const;
}
