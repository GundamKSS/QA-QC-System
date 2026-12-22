import "server-only";
import { mockUsers } from "@/lib/auth/mock-users";
import { getLocalStore } from "@/lib/auth/local-runtime";
import { memoryPlans } from "@/lib/plans/runtime";
import { demoPlan } from "@/lib/plans/demo";
import { minCallIn } from "@/lib/plans/rules";
import { memoryInspections } from "@/lib/inspections/runtime";
import { DispatchError, expired, inspectorSides, managedSides, adminOnly, type Side } from "./rules";
import type { Actor, Grant } from "./store";

type Input = { id?: number; delegate: string; start: Date; end: Date; reason: string };
type Entry = Input & { id: number; issuer: string; side: Side; revoked: boolean; admin: boolean };
const runtime = globalThis as typeof globalThis & { __qcheckGrants?: Entry[] };
const grants = runtime.__qcheckGrants ??= [] as Entry[];

async function roster() {
  return [...mockUsers, ...await getLocalStore().list()];
}
type Users = Awaited<ReturnType<typeof roster>>;

function state(g: Entry, users: Users): Grant["state"] {
  if (g.revoked) return "revoked";
  if (+g.end <= Date.now()) return "ended";
  if (!users.some(u => u.id === g.delegate && u.isActive && inspectorSides(u.roles).includes(g.side)) ||
      !users.some(u => u.id === g.issuer && u.isActive && u.roles.includes(g.admin ? "ADMIN" : g.side === "QC" ? "QC_HEAD" : "QA_HEAD"))) return "suspended";
  return +g.start > Date.now() ? "scheduled" : "active";
}

export async function overview(actor: Actor, brief: boolean) {
  const users = await roster();
  const manages = brief ? [] : managedSides(actor.roles);
  const name = (id: string) => users.find(u => u.id === id)?.fullName ?? id;
  const candidates = users.filter(u => u.isActive && u.id !== actor.id).flatMap(u =>
    inspectorSides(u.roles).filter(side => manages.includes(side)).map(side => ({ id: u.id, name: u.fullName, side })));
  const rows: Grant[] = [];
  for (const g of grants) {
    const mine = g.delegate === actor.id;
    const manager = manages.includes(g.side);
    if (!manager && !(mine && inspectorSides(actor.roles).includes(g.side))) continue;
    if (brief && (g.revoked || +g.end <= Date.now())) continue;
    rows.push({ id: g.id, side: g.side, mine, owner: g.issuer === actor.id, delegateId: g.delegate,
      delegate: name(g.delegate), issuer: name(g.issuer), reason: manager ? g.reason : null,
      start: g.start.toISOString(), end: g.end.toISOString(), endingSoon: +g.end <= Date.now() + 86400000, state: state(g, users) });
  }
  return { grants: rows.sort((a,b) => b.start.localeCompare(a.start)), candidates, manages, admin: actor.roles.includes("ADMIN") };
}

function editable(actor: Actor, side: Side, id: number) {
  const g = grants.find(g => g.id === id && g.side === side);
  if (!g || g.revoked || +g.end <= Date.now() || (actor.id !== g.issuer && !actor.roles.includes("ADMIN"))) {
    throw new DispatchError("แก้ไขได้เฉพาะผู้มอบหมายหรือ Admin สำหรับรายการที่ยังไม่สิ้นสุด");
  }
  return g;
}

export async function save(actor: Actor, side: Side, input: Input) {
  const users = await roster();
  const current = input.id ? editable(actor, side, input.id) : null;
  if (actor.id === input.delegate || (current && current.delegate !== input.delegate) ||
      !users.some(u => u.id === input.delegate && u.isActive && inspectorSides(u.roles).includes(side)) ||
      grants.some(g => g !== current && !g.revoked && g.side === side && g.start < input.end && g.end > input.start)) {
    throw new DispatchError("ช่วงเวลาซ้อนกับการมอบหมายเดิม หรือผู้ใช้และสิทธิ์มีการเปลี่ยนแปลง", 409);
  }
  if (current) return Object.assign(current, input).id;
  const id = grants.length + 1;
  grants.push({ ...input, id, issuer: actor.id, side, revoked: false, admin: actor.roles.includes("ADMIN") });
  return id;
}

export function revoke(actor: Actor, side: Side, id: number) {
  editable(actor, side, id).revoked = true;
}

export async function authorize(actorId: string, side: Side, id: number) {
  const users = await roster();
  const grant = grants.find(g => g.id === id && g.side === side && g.delegate === actorId);
  if (!grant || state(grant, users) !== "active") throw new DispatchError(expired);
  const people = users.filter(u => u.isActive && inspectorSides(u.roles).includes(side));
  if (side === "QC") {
    const { inspectors } = memoryPlans().demo;
    for (const person of inspectors.values()) person.isActive = people.some(u => u.id === person.id);
    for (const u of people) inspectors.set(u.id, { id: u.id, name: u.fullName, code: u.employeeCode, isActive: true });
  }
  return { issuerId: grant.issuer, people, name: people.find(u => u.id === actorId)!.fullName };
}

export async function checkAdmin(actor: string | null) {
  if (!(await roster()).some(u => u.id === actor && u.isActive && u.roles.includes("ADMIN"))) throw new DispatchError(adminOnly);
}

export async function options(actor: Actor, side: Side, id: number) {
  const users = (await authorize(actor.id, side, id)).people;
  const { workOrders, plans } = memoryPlans().demo;
  const units = [...memoryInspections().inspections.values()];
  const people = users.map(u => {
    const row = { id: u.id, name: u.fullName, orders: 0, done: 0, pending: 0, shared: 0 };
    for (const o of workOrders) {
      const i = o.assigneeIds.indexOf(u.id);
      if (i < 0 || (o.type === "QA") !== (side === "QA") || !["IN_PROGRESS","RETURNED"].includes(o.status)) continue;
      const done = units.filter(x => x.workOrderId === o.id && x.inspectorId === u.id && !x.parentInspectionId && x.status === "COMPLETED").length;
      row.orders++;
      row.done += done;
      const target = o.assigneeTargets?.[i];
      if (target == null) row.shared++;
      else row.pending += Math.max(0, target - done);
    }
    return row;
  }).sort((a,b) => a.orders - b.orders || a.name.localeCompare(b.name));
  return { side, id, people, plans: plans.flatMap(p => {
    const { qa, model, aql, orders } = demoPlan(p.id)!;
    const remaining = p.lotQty - p.lotCalledTotal;
    if (side === "QC" ? remaining <= 0 || !["OPEN","ASSIGNED","QC_IN_PROGRESS","QC_REVIEW"].includes(p.status)
      : !["QA_PENDING","QA_IN_PROGRESS"].includes(p.status) || (qa && (qa.status !== "IN_PROGRESS" || qa.delegatedBy || qa.qtyDone || qa.assigneeIds.length))) return [];
    const lot = { ...p, qcDoneBefore: p.qcDoneTotal, nextSeq: Math.max(0,...orders.map(o => o.seq)) + 1 };
    return [{ id: p.id, number: p.planNo, model: model.code, remaining, aql: side === "QA" ? aql?.level ?? null : null,
      minimum: side === "QC" ? Math.max(1,minCallIn(lot)) : null,
      need: side === "QC" ? Math.max(0,p.qcRequired-p.qcDoneTotal) : aql?.qaRequired ?? null }];
  }).reverse() };
}
