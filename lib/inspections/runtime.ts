import "server-only";
import { dbConfigured } from "@/lib/db/config";
import { getPlanStore, memoryPlans } from "@/lib/plans/runtime";
import { createSqlInspectionStore } from "@/lib/db/inspections";
import { createMemoryInspectionStore, type InspectionStore } from "./store";

const globalStore = globalThis as typeof globalThis & {
  __qcheckInspectionStore?: InspectionStore;
};

/**
 * Returns SQL Server inspection store when DB is configured;
 * otherwise an in-memory inspection store for development/demo mode (lost on restart).
 */
export function getInspectionStore(): InspectionStore {
  if (globalStore.__qcheckInspectionStore) return globalStore.__qcheckInspectionStore;
  if (dbConfigured()) return createSqlInspectionStore();
  return memoryInspections();
}

export function memoryInspections() {
  if (dbConfigured()) throw new Error("Memory inspections unavailable with SQL");
  const store = globalStore.__qcheckInspectionStore ??= createMemoryInspectionStore({
    templateFor: async (id, data) => process.env.QCHECK_AUTH === "mock"
      ? (await import("@/lib/master/memory")).inspectionTemplate(id, data) : data,
    getPlan: (id) => getPlanStore().getPlan(id),
    recordQaDone: (id) => {
      const order = memoryPlans().demo.workOrders.find(wo => wo.id === id && wo.type === "QA");
      if (order) order.qtyDone++;
    },
    getWorkOrder: (id) => getPlanStore().getWorkOrder(id),
    recordQcDone: (id, serials) => getPlanStore().recordQcDone?.(id, serials) ?? 0,
  });
  if (!("inspections" in store)) throw new Error("Expected in-memory inspection store");
  return store as ReturnType<typeof createMemoryInspectionStore>;
}

/** Override store during unit/integration tests. */
export function setInspectionStoreForTesting(store: InspectionStore | null): void {
  globalStore.__qcheckInspectionStore = store ?? undefined;
}
