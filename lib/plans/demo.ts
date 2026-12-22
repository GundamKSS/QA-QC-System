import "server-only";
import { memoryInspections } from "@/lib/inspections/runtime";
import { memoryPlans } from "@/lib/plans/runtime";
import type { PlanStatus } from "@/lib/plans/rules";
import { calculateAqlSample } from "@/lib/qa/aql";

export function demoPlan(id: number) {
  const { demo, history } = memoryPlans();
  const plan = demo.plans.find(p => p.id === id);
  if (!plan) return null;
  const model = demo.models.get(plan.modelId)!;
  const doc = demo.docs.find(d => d.id === plan.docId)!;
  const orders = demo.workOrders.filter(o => o.planId === id && o.status !== "CANCELLED");
  const qa = orders.find(o => o.type === "QA");
  const level = demo.levels.get(id) ?? demo.modelDefaults.get(model.id);
  const aql = calculateAqlSample(level, plan.lotQty, demo.aqlRules);
  const events = history.filter(h => h.planId === id);
  const units = [...memoryInspections().inspections.values()].filter(u => u.planId === id && u.status !== "CANCELLED");
  const parents = new Set(units.map(u => u.parentInspectionId));
  const completed = units.filter(u => u.status === "COMPLETED");
  const latest = completed.filter(u => !parents.has(u.id));
  const pending = latest.filter(u => u.action === "REWORK");
  const samples = completed.filter(u => u.role === "QA" && !u.parentInspectionId);
  const transition = (to: PlanStatus, by: string, reason: string | null) => {
    if (plan.status === to) return;
    history.push({ planId: id, from: plan.status, to, at: new Date(), by, reason });
    plan.status = to;
    if (to === "COMPLETED") for (const order of orders) order.status = "CLOSED";
  };
  return {
    demo, plan, model, doc, orders, qa, aql, events, units, completed, latest, pending, samples, transition,
    vendorName: demo.vendorName(doc.vendorId),
    handover: events.findLast(e => e.to === "QA_PENDING"),
    accepted: events.findLast(e => e.to === "QA_IN_PROGRESS"),
    confirmed: plan.status === "COMPLETED" ? events.findLast(e => e.to === "COMPLETED") : undefined,
  };
}

export type DemoPlan = NonNullable<ReturnType<typeof demoPlan>>;
