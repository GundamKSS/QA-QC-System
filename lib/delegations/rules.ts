import type { Role } from "@/lib/auth/types";

export const sides = ["QC", "QA"] as const;
export type Side = typeof sides[number];
export const managedSides = (roles: readonly Role[]) =>
  sides.filter(side => roles.includes("ADMIN") || roles.includes(`${side}_HEAD`));
export const inspectorSides = (roles: readonly Role[]) =>
  sides.filter(side => roles.includes(`${side}_INSPECTOR`));

export class DispatchError extends Error {
  constructor(message: string, readonly status = 403) { super(message); }
}
export const adminOnly = "เฉพาะ Admin เท่านั้นที่แก้ไขผู้ตรวจในใบงานที่จ่ายแทนหัวหน้าได้";
export const correctionNotice: Record<Side, string> = {
  QC: "หลังยืนยัน หากต้องการแก้ผู้ตรวจหรือยกเลิกใบงาน QC ให้ติดต่อ Admin โดยขึ้นอยู่กับสถานะใบงาน",
  QA: "หลังยืนยัน หากต้องการแก้ผู้ตรวจ ให้ติดต่อ Admin เพื่อปรับเปลี่ยนผู้ตรวจในแท็บแผนสุ่มตรวจ QA",
};
export const expired = "ไม่มีสิทธิ์จ่ายงานแทน หรือสิทธิ์สิ้นสุดแล้ว";

export function timeWindow(from: string, to: string, now = Date.now()) {
  function bangkok(value: string) {
    const date = new Date(value + ":00+07:00");
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(+date) ||
        new Date(+date + 7 * 3600000).toISOString().slice(0, 16) !== value) {
      throw new DispatchError("กรุณาระบุวันเวลาให้ถูกต้อง", 422);
    }
    return date;
  }
  const start = bangkok(from), end = bangkok(to);
  if (+end <= now || +end <= +start || +end - +start > 30 * 86400000) {
    throw new DispatchError("เวลาสิ้นสุดต้องอยู่ในอนาคต หลังเวลาเริ่ม และระยะเวลาไม่เกิน 30 วัน", 422);
  }
  return { start, end };
}

/** Reconcile a polled roster without transferring units to another inspector. */
export function reconcileTargets(
  targets: Record<string, string>,
  previous: readonly { id: string; name: string }[],
  current: readonly { id: string }[],
) {
  const available = new Set(current.map(person => person.id));
  const removed = Object.keys(targets).filter(id => !available.has(id));
  if (!removed.length) return null;
  const kept = { ...targets };
  const names = removed.map(id => {
    delete kept[id];
    return previous.find(person => person.id === id)?.name ?? "ผู้ตรวจเดิม";
  });
  return { kept, names };
}
