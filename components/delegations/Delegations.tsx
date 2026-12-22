"use client";

import Link from "next/link";
import { startTransition, useEffect, useRef, useState } from "react";
import { AppBack } from "@/components/ui/AppBack";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { useApiRead } from "@/lib/api/client";
import type { Grant, overview } from "@/lib/delegations/store";
import { Dispatch } from "@/components/delegations/Dispatch";
import { Feedback, field, local, panel, primary, secondary, stamp, url, useSave } from "@/components/delegations/shared";

type Overview = Awaited<ReturnType<typeof overview>>;
const labels = { active: "ใช้งานอยู่", scheduled: "รอเริ่ม", suspended: "ระงับสิทธิ์", revoked: "ถอนแล้ว", ended: "หมดอายุ" };

export function DelegationNotice() {
  const { data, error } = useApiRead<Overview>(url + "?brief=1", 30000);
  // Expire cards between polls, even if the next refresh is delayed in a background tab.
  const [now, setNow] = useState(() => Date.now());
  const notices = data?.grants.filter(g => g.state !== "revoked" && g.state !== "ended" && Date.parse(g.end) > now) ?? [];
  const nextEnd = Math.min(...notices.map(g => Date.parse(g.end)));
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return;
    // A grant may last longer than the browser's maximum timer interval.
    const wake = () => setNow(Date.now());
    const timer = window.setTimeout(wake, Math.min(2_147_483_647, Math.max(0, nextEnd - Date.now())));
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [nextEnd, now]);
  if (error || !notices.length) return null;
  return <div className="space-y-2" aria-live="polite">
    {notices.map(g => <Link key={g.id} href="/delegations" className="block rounded-panel border border-ember-400/40 bg-ember-500/10 px-4 py-3 text-sm">
      <strong className="text-ember-300">จ่ายงานแทน {g.side} · {g.endingSoon && g.state === "active" ? "หมดอายุภายใน 24 ชั่วโมง" : labels[g.state]} →</strong>
      <p>{g.issuer} · {stamp(g.start)} – {stamp(g.end)}</p>
    </Link>)}
  </div>;
}

export function Delegations() {
  const { data, error, reload, loading } = useApiRead<Overview>(url, 15000);
  const [selected, select] = useState<number>();
  if (!data) return error ? <LoadError message={error} onRetry={reload} /> : <CardsSkeleton label="กำลังโหลดการมอบหมาย" />;
  const current = data.grants.filter(g => !["ended", "revoked"].includes(g.state));
  const history = data.grants.filter(g => ["ended", "revoked"].includes(g.state));
  const grant = current.find(g => g.id === selected && g.mine && g.state === "active");
  return <main className="mx-auto w-full max-w-3xl space-y-4 p-4 text-sm text-ti-200 sm:p-6">
    <AppBack href="/home">หน้าหลัก</AppBack>
    <h1 className="text-xl font-semibold text-ti-50">มอบหมายสิทธิ์ชั่วคราว</h1>
    <p>จ่ายงานได้หลายใบในช่วงที่มีสิทธิ์ รวมถึงจ่ายให้ตัวเองได้ แต่ละใบจ่ายได้ครั้งเดียว หากบันทึกผิดให้ติดต่อ Admin พร้อมแจ้งเลขใบงาน</p>
    {error && <LoadError message={error} onRetry={reload} />}
    {/* Keep drafts mounted through a failed poll, but don't expose stale permissions during retry. */}
    <div className="space-y-4" hidden={!!error || loading} inert={!!error || loading}>
      {grant ? <Dispatch key={grant.id} grant={grant} back={() => select(undefined)} /> : <>
        {data.manages.length > 0 && <details className={panel}>
          <summary className="cursor-pointer font-semibold text-ember-300">＋ มอบหมายผู้จ่ายงาน</summary>
          <GrantForm data={data} />
        </details>}
        {!current.length && <p className={panel}>ยังไม่มีการมอบหมายที่ใช้งานอยู่หรือรอเริ่ม</p>}
        {current.map(g => <section key={g.id} className={panel}>
          <GrantInfo grant={g} />
          {g.mine && g.state === "active" && <button className={primary} onClick={() => select(g.id)}>ดูภาระงานและจ่ายงาน {g.side} →</button>}
          {(g.owner || data.admin) && <>
            {g.state !== "suspended" && <details>
              <summary className="cursor-pointer py-2 text-ember-300">ปรับช่วงเวลา</summary>
              <GrantForm key={g.start + g.end} data={data} grant={g} />
            </details>}
            <Revoke grant={g} />
          </>}
        </section>)}
        {history.length > 0 && <details className={panel}>
          <summary className="cursor-pointer">ประวัติการมอบหมาย ({history.length})</summary>
          {history.map(g => <GrantInfo key={g.id} grant={g} />)}
        </details>}
      </>}
    </div>
  </main>;
}

function GrantInfo({ grant: g }: { grant: Grant }) {
  return <div className="space-y-1 border-b border-carbon-700 pb-3">
    <h2 className="font-semibold text-ti-50">{g.side} · {g.delegate} <span className="text-ember-300"> · {labels[g.state]}</span></h2>
    <p>{stamp(g.start)} – {stamp(g.end)}</p>
    <p className="break-words text-xs text-ti-400">มอบหมายโดย {g.issuer}{g.reason && " · " + g.reason}</p>
  </div>;
}

function Revoke({ grant }: { grant: Grant }) {
  const [result, save, pending] = useSave();
  return <form action={save} onSubmit={e => { if (!confirm("ถอนสิทธิ์ของ " + grant.delegate + " ทันที?")) e.preventDefault(); }}>
    <input type="hidden" name="id" value={grant.id} />
    <input type="hidden" name="side" value={grant.side} />
    <input type="hidden" name="action" value="revoke" />
    <button disabled={pending} className={secondary}>ถอนสิทธิ์</button>
    <Feedback result={result} />
  </form>;
}

function GrantForm({ data, grant }: { data: Overview; grant?: Grant }) {
  const [side, setSide] = useState(grant?.side ?? data.manages[0]);
  const [result, save, pending] = useSave();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!grant && result.status === "done") form.current?.reset();
  }, [grant, result]);

  // A React form action resets uncontrolled inputs even when the API returns a validation error.
  return <form ref={form} className="space-y-3" onSubmit={e => {
    e.preventDefault();
    if (pending || !confirm("ยืนยันการมอบหมายสิทธิ์จ่ายงาน " + side + " ตามช่วงเวลาที่เลือก?")) return;
    const values = new FormData(e.currentTarget);
    startTransition(() => save(values));
  }}>
    <fieldset disabled={pending} className="min-w-0 space-y-3">
      <input type="hidden" name="action" value={grant ? "edit" : "create"} />
      <input type="hidden" name="side" value={side} />
      {grant ? <>
        <input type="hidden" name="id" value={grant.id} />
        <input type="hidden" name="delegate" value={grant.delegateId} />
      </> : <>
        <div className="flex gap-2">{data.manages.map(s => <button type="button" key={s} aria-pressed={side===s}
          className={side===s ? primary : secondary} onClick={() => setSide(s)}>{s}</button>)}</div>
        <label className="block">ผู้ตรวจ {side} ที่รับหน้าที่แทน
          <select key={side} required className={field} name="delegate" defaultValue="">
            <option value="">เลือกผู้ตรวจ</option>
            {data.candidates.filter(c => c.side===side).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </>}
      <p className="text-xs text-ti-400">เวลาไทย · ไม่เกิน 30 วัน · ครั้งละ 1 คนต่อฝ่าย</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0">เริ่ม<input className={field} type="datetime-local" required name="start" defaultValue={grant && local(grant.start)} /></label>
        <label className="min-w-0">สิ้นสุด<input className={field} type="datetime-local" required name="end" defaultValue={grant && local(grant.end)} /></label>
      </div>
      <label className="block">เหตุผล<input className={field} required maxLength={400} name="reason" defaultValue={grant?.reason ?? ""} /></label>
      <button className={primary}>บันทึกการมอบหมาย</button>
    </fieldset>
    <Feedback result={result} />
  </form>;
}
