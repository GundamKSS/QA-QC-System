import "server-only";
import type { Role, SessionUser } from "@/lib/auth/types";
import { resolveActorId } from "@/lib/db/actor";
import { dbConfigured } from "@/lib/db/config";
import { reworkOwnerSideOf } from "@/lib/inspections/rework";
import { getInspectionStore } from "@/lib/inspections/runtime";
import type { InspectionDraft, InspectorProgress, PendingReworkItem } from "@/lib/inspections/types";
import { OPEN_WORK_ORDER_STATUSES } from "./rules";
import { getPlanStore } from "./runtime";
import type { Inspector, JobCard } from "./store";

/**
 * "งานของฉัน" for `GET /api/jobs` (FR-JOB-03/04, docs/16 §5). The browser side (components/jobs) imports
 * only the types from this file, never a value — it reaches the database.
 */

export type JobsViewName = "all" | "mine";

/**
 * Resolves the effective work-order side for a jobs query.
 * - ADMIN always keeps the requested side (or undefined to view across teams).
 * - Dual-side users keep the requested side (or undefined when working across both sides).
 * - Single-side QC or QA users default to their own side when `side` is omitted so team lists never mix sides.
 */
export function resolveJobsSide(
  roles: readonly Role[],
  requested?: "QC" | "QA",
): "QC" | "QA" | undefined {
  if (requested) return requested;
  if (roles.includes("ADMIN")) return undefined;
  const hasQc = roles.includes("QC_HEAD") || roles.includes("QC_INSPECTOR");
  const hasQa = roles.includes("QA_HEAD") || roles.includes("QA_INSPECTOR");
  if (hasQc && !hasQa) return "QC";
  if (hasQa && !hasQc) return "QA";
  return undefined;
}

/** QC Head / QA Head / Super Admin sees everyone's work orders unless they ask for their own (W6); anyone else only ever gets their own. */
export function jobsView(
  roles: readonly Role[],
  requested: string | string[] | null | undefined,
  side?: "QC" | "QA",
): JobsViewName {
  if (side === "QA") {
    return (roles.includes("QA_HEAD") || roles.includes("ADMIN")) && requested !== "mine" ? "all" : "mine";
  }
  return (roles.includes("QC_HEAD") || roles.includes("ADMIN")) && requested !== "mine" ? "all" : "mine";
}

/** A work order as the jobs screen draws it. Only what is drawn leaves the server (no remarks, plan number or employee codes). */
export type JobAssignee = {
  userId: string;
  assignedAt?: string;
  name: string;
  targetQty?: number | null;
  doneQty?: number;
  passedQty?: number;
  reworkPending?: number;
  rejectedQty?: number;
  /** Shared count only. Other people's draft IDs and serials stay private. */
  inProgressQty?: number;
  /** Only on the signed-in person's own row: machines they opened but have not submitted — "ตรวจต่อ" goes straight back to them. */
  drafts?: InspectionDraft[];
};

export type JobItem = Pick<
  JobCard,
  "recalledFromQa" | "id" | "planId" | "woNo" | "type" | "calledQty" | "calledDate" | "qtyNeed" | "qtyDone" | "status" | "modelCode" | "description" | "docType" | "docNo" | "vendorName"
> & {
  correctionLocked?: boolean;
  assignees: JobAssignee[];
  reworkCount: number;
  adminEditingCount?: number;
  adminReworkCount?: number;
};

/** `me` is the person's `users.id` (null when they have no row yet); without a database it is the session id. */
export type JobsPayload = { inspectors?: Inspector[]; view: JobsViewName; me: string | null; jobs: JobItem[]; reworks: PendingReworkItem[] };

const toJobItem = (
  job: JobCard,
  reworkCount = 0,
  progress?: Map<string, InspectorProgress>,
  me?: string | null,
  planAdminCounts?: { editing: number; rework: number },
): JobItem => ({
  ...(job.recalledFromQa ? { recalledFromQa: true } : {}),
  id: job.id,
  planId: job.planId,
  woNo: job.woNo,
  type: job.type,
  calledQty: job.calledQty,
  calledDate: job.calledDate,
  qtyNeed: job.qtyNeed,
  qtyDone: job.qtyDone,
  status: job.status,
  modelCode: job.modelCode,
  description: job.description,
  docType: job.docType,
  docNo: job.docNo,
  vendorName: job.vendorName,
  assignees: job.assignees.map(({ userId, name, targetQty, assignedAt }) => {
    const p = progress?.get(`${job.id}:${String(userId)}`);
    return {
      userId,
      name,
      targetQty,
      ...(assignedAt ? { assignedAt } : {}),
      ...(job.type === "QC" && p?.drafts?.length ? { inProgressQty: p.drafts.length } : {}),
      ...(progress ? { doneQty: p?.done ?? 0, passedQty: p?.passed ?? 0, reworkPending: p?.reworkPending ?? 0, rejectedQty: p?.rejected ?? 0 } : {}),
      ...(me && String(userId) === String(me) && p?.drafts?.length ? { drafts: p.drafts } : {}),
    };
  }),
  reworkCount,
  ...(planAdminCounts && planAdminCounts.editing > 0 ? { adminEditingCount: planAdminCounts.editing } : {}),
  ...(planAdminCounts && planAdminCounts.rework > 0 ? { adminReworkCount: planAdminCounts.rework } : {}),
});

/**
 * Work orders that are still in someone's hands first, then the recent finished ones. Work orders show up as
 * soon as a QC Head picks the person — no accept button (J4). Throws the database's own errors; the route turns them into a 503.
 */
export async function loadJobs(
  user: SessionUser,
  requested: string | null,
  side?: "QC" | "QA",
  includeTeam = false,
): Promise<JobsPayload> {
  const view = jobsView(user.roles, requested, side);
  const effectiveSide = resolveJobsSide(user.roles, side);
  const all = view === "all";
  const me = dbConfigured() ? await resolveActorId(user.id) : user.id;

  let inspectors: Inspector[] | undefined;
  let jobs: JobCard[] = [];
  let reworks: PendingReworkItem[] = [];
  let progress: Map<string, InspectorProgress> | undefined;
  const planAdminMap = new Map<number, { editing: number; rework: number }>();

  if (all || me) {
    const store = getPlanStore();
    if (includeTeam && all && effectiveSide !== "QA") inspectors = await store.listInspectors();
    const actorId = all ? null : me;
    // Every active notification must have a card to open, even beyond the history's 200-row limit.
    const [active, recent] = await Promise.all([
      store.jobs(actorId, effectiveSide ? { activeOnly: true, side: effectiveSide } : { activeOnly: true }),
      effectiveSide ? store.jobs(actorId, { side: effectiveSide }) : store.jobs(actorId),
    ]);
    const activeIds = new Set(active.map((job) => job.id));
    jobs = [...active, ...recent.filter((job) => !activeIds.has(job.id) && !OPEN_WORK_ORDER_STATUSES.includes(job.status))];

    try {
      const inspectionStore = getInspectionStore();
      const activePlanIds = [
        ...new Set(
          jobs
            .filter((j) => OPEN_WORK_ORDER_STATUSES.includes(j.status))
            .map((j) => j.planId),
        ),
      ];
      const [reworkItems, inspectorProgress, summaries] = await Promise.all([
        inspectionStore.getPendingReworks(actorId),
        inspectionStore.getInspectorProgress
          ? inspectionStore.getInspectorProgress(jobs.map((j) => j.id))
          : Promise.resolve(undefined),
        typeof inspectionStore.getPlanInspectionSummary === "function" && activePlanIds.length > 0
          ? Promise.all(
              activePlanIds.map(async (planId) => ({
                planId,
                summary: await inspectionStore.getPlanInspectionSummary(planId).catch(() => null),
              })),
            )
          : Promise.resolve([]),
      ]);
      for (const entry of summaries) {
        if (!entry.summary) continue;
        const editing = entry.summary.adminEditingCount ?? 0;
        const rework = entry.summary.adminReworkCount ?? 0;
        if (editing > 0 || rework > 0) {
          planAdminMap.set(entry.planId, { editing, rework });
        }
      }
      if (effectiveSide) {
        const jobIds = new Set(jobs.map((j) => j.id));
        reworks = reworkItems.filter((rw) => {
          const ownerSide = reworkOwnerSideOf(rw);
          return rw.reworkSide || rw.adminOrder
            ? ownerSide === effectiveSide
            : jobIds.has(rw.workOrderId) || ownerSide === effectiveSide;
        });
      } else {
        reworks = reworkItems;
      }
      progress = inspectorProgress;
    } catch {
      reworks = [];
    }
  }

  const reworkCounts = new Map<string, number>();
  for (const rw of reworks) {
    reworkCounts.set(rw.workOrderId, (reworkCounts.get(rw.workOrderId) ?? 0) + 1);
  }

  return {
    view,
    ...(inspectors && { inspectors }),
    me,
    jobs: jobs.map((job) => ({
      ...toJobItem(job, reworkCounts.get(job.id) ?? 0, progress, me, planAdminMap.get(job.planId)),
      ...(job.delegatedBy && !user.roles.includes("ADMIN") && { correctionLocked: true }),
    })),
    reworks,
  };
}
