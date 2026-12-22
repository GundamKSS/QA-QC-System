"use client";

import { useState } from "react";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { LoadError } from "@/components/feedback/LoadError";
import { useApiRead } from "@/lib/api/client";
import type { dispatchOptions } from "@/lib/delegations/dispatch";
import { correctionNotice, reconcileTargets } from "@/lib/delegations/rules";
import type { Grant } from "@/lib/delegations/store";
import { MAX_ASSIGNEES, thaiToday } from "@/lib/plans/rules";
import { Feedback, field, panel, primary, secondary, stamp, url, useSave } from "@/components/delegations/shared";

type Options = Awaited<ReturnType<typeof dispatchOptions>>;

export function Dispatch({ grant, back }: { grant: Grant; back: () => void }) {
  const { data, error, reload, loading } = useApiRead<Options>(url + "?id=" + grant.id + "&side=" + grant.side, 15000);
  const [round, setRound] = useState(0);
  return <>
    <button className={secondary} onClick={back}>← กลับรายการ</button>
    <p className="text-ember-300">จ่ายงาน {grant.side} แทน {grant.issuer} ถึง {stamp(grant.end)}</p>
    {error && <LoadError message={error} onRetry={reload} />}
    {data ? <div hidden={!!error || loading} inert={!!error || loading}>
      <Assignment key={round} options={data} onNext={() => {
        reload();
        setRound(n => n + 1);
      }} />
    </div> : !error && <CardsSkeleton label="กำลังโหลดภาระงาน" />}
  </>;
}

function Assignment({ options, onNext }: { options: Options; onNext: () => void }) {
  const { id, side, plans, people } = options;
  const qc = side === "QC";
  const [planId, choose] = useState("");
  const [called, setCalled] = useState("");
  const [date, setDate] = useState(() => thaiToday(new Date()));
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [review, setReview] = useState(false);
  const [token, setToken] = useState("");
  const [result, save, pending] = useSave();
  const [previousPeople, setPreviousPeople] = useState(people);
  const [removed, setRemoved] = useState<string[]>([]);
  if (previousPeople !== people) {
    setPreviousPeople(people);
    const change = reconcileTargets(targets, previousPeople, people);
    if (change) {
      setTargets(change.kept);
      setRemoved(change.names);
      setReview(false);
    }
  }
  const plan = plans.find(p => String(p.id) === planId);
  const selected = people.filter(p => Object.hasOwn(targets, p.id));
  const total = selected.reduce((n,p) => n + Number(targets[p.id]), 0);
  const required = qc ? Number(called) : plan?.need;
  const minimum = plan?.minimum ?? 1;
  const valid = !!plan && !!required && total === required && selected.length > 0 &&
    selected.length === Object.keys(targets).length && selected.every(p => Number.isInteger(+targets[p.id]) && +targets[p.id]>0) &&
    (!qc || (date && Number.isInteger(required) && required >= minimum && required <= plan.remaining));
  if (result.status === "done") return <div className={panel}>
    <Feedback result={result} />
    <p>{correctionNotice[side]}</p>
    <button type="button" className={primary} disabled={pending} onClick={onNext}>จ่ายใบงานถัดไป</button>
  </div>;
  return <form className="space-y-4" action={save} onSubmit={e => {
    if (!review || !valid || pending) e.preventDefault();
  }}>
    <input type="hidden" name="action" value="dispatch" />
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="side" value={side} />
    <section className={panel} hidden={review}>
      <h2 className="font-semibold text-ti-50">{qc ? "เปิดใบงาน QC เพิ่ม" : "รับงานและจ่ายงาน QA"}</h2>
      <label className="block">แผนที่พร้อมจ่ายงาน
        <select name="planId" required className={field} value={planId} onChange={e => {
          choose(e.target.value); setCalled(""); setTargets({}); setRemoved([]);
        }}>
          <option value="">{plans.length ? "เลือกแผน" : "ไม่มีแผนที่รอจ่ายงาน"}</option>
          {plans.map(p => <option key={p.id} value={p.id}>{p.number} · {p.model}</option>)}
        </select>
      </label>
      {plan && (qc ? <>
        <p>เรียกเข้าขั้นต่ำ {minimum} เครื่อง · คงเหลือ {plan.remaining} เครื่อง · เหลือเป้าตรวจ {plan.need} เครื่อง</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0">วันที่เรียกเข้า<input className={field} required name="calledDate" type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
          <label>จำนวนเรียกเข้า<input className={field} required name="calledQty" type="number" min={minimum} max={plan.remaining} value={called} onChange={e => setCalled(e.target.value)} /></label>
        </div>
        {called && Number(called) < minimum && <p role="alert" className="text-red-300">ต้องเรียกเข้าอย่างน้อย {minimum} เครื่อง</p>}
        {called && Number(called) > plan.remaining && <p role="alert" className="text-red-300">เรียกเข้าได้ไม่เกิน {plan.remaining} เครื่อง</p>}
      </> : <p>{plan.need ? "AQL " + plan.aql + " · สุ่มตรวจ " + plan.need + " เครื่อง" : "ยังไม่มี AQL ที่ใช้ได้ กรุณาติดต่อ Admin"}</p>)}
    </section>
    <section className={panel} hidden={review}>
      <h2 className="font-semibold text-ti-50">ภาระงานทีม {side} · {people.length} คน</h2>
      <p className="text-xs text-ti-400">เลือกผู้ตรวจและกำหนดจำนวนเครื่อง · ยอดคงเหลือนับเฉพาะโควตารายคนของใบงานที่ยังเปิดอยู่</p>
      {removed.length > 0 && <p role="alert" className="rounded-control border border-ember-400/40 p-3 text-ember-300">
        รายชื่อผู้ตรวจเปลี่ยนแปลง ระบบนำ {removed.join(" และ ")} ออกจากรายการแล้ว กรุณาตรวจสอบและจัดสรรจำนวนที่เหลือใหม่
      </p>}
      {people.map(p => {
        const picked = Object.hasOwn(targets, p.id);
        return <div key={p.id} className="flex items-center gap-3 border-t border-carbon-700 pt-3">
          <label className="flex min-h-11 flex-1 items-center gap-3">
            <input type="checkbox" name="inspector" value={p.id} checked={picked} className="size-5 shrink-0 accent-orange-500"
              disabled={!picked && selected.length >= (qc ? MAX_ASSIGNEES : 5)}
              onChange={e => {
                const next = { ...targets };
                if (e.target.checked) next[p.id] = String(Math.max(1, (required ?? 0) - total));
                else delete next[p.id];
                setTargets(next);
              }} />
            <span>{p.name}<span className="block text-xs text-ti-400">{p.orders} ใบ · ตรวจแล้ว {p.done} · เหลือ {p.pending}{p.shared ? " · งานร่วม " + p.shared + " ใบ" : ""}</span></span>
          </label>
          {picked && <label className="w-24 text-xs">จำนวนเครื่อง<input className={field} aria-label={"จำนวนของ " + p.name} name={"qty_" + p.id}
            type="number" min={1} required value={targets[p.id]} onChange={e => setTargets({ ...targets, [p.id]: e.target.value })} /></label>}
        </div>;
      })}
      <p className="text-ember-300">จัดสรรแล้ว {total} / {required || "–"} เครื่อง</p>
      <button type="button" className={primary} disabled={!valid} onClick={() => {
        if (!token) {
          const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
          setToken([hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-"));
        }
        setRemoved([]);
        setReview(true);
      }}>ตรวจสอบก่อนจ่ายงาน</button>
    </section>
    {review && <div className={panel}>
      <input type="hidden" name="requestId" value={token} />
      <input type="hidden" name="confirmed" value="yes" />
      <h2 className="font-semibold text-ti-50">ยืนยันการจ่ายงาน {side}</h2>
      <p>{plan?.number} · {plan?.model} · {qc ? date : "AQL " + plan?.aql}</p>
      <p>{qc ? "เรียกเข้า " + required + " เครื่อง · ต้องตรวจ " + Math.min(Number(called), plan?.need ?? 0) : "สุ่มตรวจ " + required} เครื่อง</p>
      {selected.map(p => <div key={p.id} className="flex justify-between"><span>{p.name}</span><strong>{targets[p.id]} เครื่อง</strong></div>)}
      <p className="text-ember-300">{valid ? correctionNotice[side] : "ข้อมูลเปลี่ยนแปลง กรุณากลับไปตรวจสอบ"}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} className={secondary} onClick={() => setReview(false)}>กลับไปแก้ไข</button>
        <button className={primary} disabled={pending || !valid}>{pending ? "กำลังบันทึก…" : "ยืนยันจ่ายงาน"}</button>
      </div>
    </div>}
    <Feedback result={result} />
  </form>;
}
