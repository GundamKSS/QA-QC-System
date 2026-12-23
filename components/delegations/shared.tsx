"use client";

import { useEffect, useState } from "react";
import { useApiAction, useApiCall } from "@/lib/api/client";
import type { Side } from "@/lib/delegations/rules";
import type { Grant } from "@/lib/delegations/store";

export const url = "/api/delegations";

export const panel =
  "app-panel rounded-panel border border-carbon-700 bg-carbon-800 p-4 sm:p-5";
export const field =
  "mt-1.5 block min-h-11 w-full min-w-0 rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-sm text-ti-50 placeholder:text-ti-500 transition-colors focus:border-ember-400";
export const primary =
  "app-primary-action inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control bg-ember-500 px-4 text-sm font-semibold text-white hover:bg-ember-400 active:bg-ember-600 disabled:cursor-not-allowed disabled:opacity-50";
export const secondary =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-carbon-600 bg-carbon-800 px-4 text-sm font-medium text-ti-100 hover:border-carbon-500 hover:bg-carbon-750 disabled:cursor-not-allowed disabled:opacity-50";
export const dangerOutline =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-control border border-fail/40 bg-fail/5 px-4 text-sm font-medium text-fail hover:border-fail/70 hover:bg-fail/12 disabled:cursor-not-allowed disabled:opacity-50";

const BKK_MS = 7 * 3600_000;
const MIN_MS = 60_000;

const dateTimeFmt = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  dateStyle: "medium",
  timeStyle: "short",
  hour12: false,
});

const dateFmt = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  dateStyle: "medium",
});

const timeFmt = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const bkkDayKey = (ms: number) => new Date(ms + BKK_MS).toISOString().slice(0, 10);

export const stamp = (iso: string) => dateTimeFmt.format(new Date(iso));

export const stampMs = (ms: number) => dateTimeFmt.format(new Date(ms));

/** Format a `YYYY-MM-DD` date string in Thai medium style (e.g. `23 ธ.ค. 2569`). */
export function stampDate(isoDate: string): string {
  if (!/^\d{4}-\d\d-\d\d$/.test(isoDate)) return isoDate;
  const ms = Date.parse(`${isoDate}T00:00:00+07:00`);
  return Number.isFinite(ms) ? dateFmt.format(new Date(ms)) : isoDate;
}

/** Collapses the second date when start and end fall on the same Bangkok calendar day. */
export function stampRange(startIso: string, endIso: string): string {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return `${startIso} – ${endIso}`;
  if (bkkDayKey(s) === bkkDayKey(e)) {
    return `${dateFmt.format(new Date(s))} · ${timeFmt.format(new Date(s))} – ${timeFmt.format(new Date(e))}`;
  }
  return `${dateTimeFmt.format(new Date(s))} – ${dateTimeFmt.format(new Date(e))}`;
}

export const local = (iso: string) =>
  new Date(Date.parse(iso) + BKK_MS).toISOString().slice(0, 16);

export const localFromMs = (ms: number) =>
  new Date(ms + BKK_MS).toISOString().slice(0, 16);

/** Parse a `datetime-local` string in Asia/Bangkok (+07:00), rejecting impossible calendar dates. */
export function parseBangkokLocal(value: string): number | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const ms = Date.parse(`${value}:00+07:00`);
  if (!Number.isFinite(ms)) return null;
  return localFromMs(ms) === value ? ms : null;
}

/** Round `ms` up to the next 5-minute mark so preset windows look neat. */
export function ceilTo5Min(ms: number): number {
  const step = 5 * MIN_MS;
  return Math.ceil(ms / step) * step;
}

/** Today at 18:00 Asia/Bangkok if it is still at least 15 minutes ahead, otherwise null. */
export function endOfWorkdayBkk(nowMs: number): number | null {
  const day = bkkDayKey(nowMs);
  const endMs = Date.parse(`${day}T18:00:00+07:00`);
  return endMs - nowMs >= 15 * MIN_MS ? endMs : null;
}

/** Human-readable Thai duration, e.g. `"5 นาที"`, `"2 ชม. 30 นาที"`, `"3 วัน"`. */
export function formatDuration(ms: number): string {
  const abs = Math.max(0, ms);
  if (abs < MIN_MS) return "น้อยกว่า 1 นาที";
  const totalMin = Math.round(abs / MIN_MS);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} วัน`);
  if (hours > 0) parts.push(`${hours} ชม.`);
  if (mins > 0 && days === 0) parts.push(`${mins} นาที`);
  return parts.join(" ");
}

export function formatRemaining(endMs: number, nowMs: number): string {
  const diff = endMs - nowMs;
  if (diff <= 0) return "หมดเวลาแล้ว";
  if (diff < MIN_MS) return "เหลือน้อยกว่า 1 นาที";
  return `เหลือ ${formatDuration(diff)}`;
}

export function formatStartsIn(startMs: number, nowMs: number): string {
  const diff = startMs - nowMs;
  if (diff <= 0) return "เริ่มแล้ว";
  if (diff < MIN_MS) return "เริ่มในอีกไม่ถึง 1 นาที";
  return `เริ่มในอีก ${formatDuration(diff)}`;
}

export function progressPercent(startIso: string, endIso: string, nowMs: number): number {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.min(100, Math.max(0, Math.round(((nowMs - s) / (e - s)) * 100)));
}

/**
 * Shows amber "ใกล้หมดอายุ" proportionally so freshly opened short grants (e.g. 1h) still read as "ใช้งานอยู่".
 * - Grants ≥ 2 days: warn in the final 24 hours.
 * - Grants < 2 days: warn in the final 25% (at least the last 15 min, capped at half the grant).
 */
export function isGrantEndingSoon(
  grant: Pick<Grant, "state" | "start" | "end">,
  nowMs: number,
): boolean {
  if (grant.state !== "active") return false;
  const startMs = Date.parse(grant.start);
  const endMs = Date.parse(grant.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return false;
  const remaining = endMs - nowMs;
  if (remaining <= 0) return false;
  const duration = endMs - startMs;
  const threshold =
    duration >= 2 * 86_400_000
      ? 86_400_000
      : Math.min(duration * 0.25, 86_400_000);
  return remaining <= Math.max(threshold, Math.min(15 * MIN_MS, duration * 0.5));
}

/** Match the backend's overlap rule: non-revoked grant on the same side intersecting [startMs, endMs). */
export function findOverlappingGrants(
  grants: readonly Grant[],
  side: Side,
  startMs: number,
  endMs: number,
  excludeId?: number,
): Grant[] {
  return grants.filter(
    (g) =>
      g.side === side &&
      g.state !== "revoked" &&
      g.id !== excludeId &&
      Date.parse(g.start) < endMs &&
      Date.parse(g.end) > startMs,
  );
}

/** Extract the first visible consonant/letter grapheme for avatar monograms (skipping Thai leading vowels). */
export function firstGrapheme(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const withoutLeadingVowel = trimmed.replace(/^[เแโใไ]+(?=\S)/, "") || trimmed;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const seg = new Intl.Segmenter("th", { granularity: "grapheme" });
    const first = seg.segment(withoutLeadingVowel)[Symbol.iterator]().next();
    if (!first.done && first.value.segment) return first.value.segment;
  }
  return withoutLeadingVowel[0];
}

export function useLiveNow(intervalMs = 30_000, boundaries?: readonly number[]): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const wake = () => setNow(Date.now());
    const id = window.setInterval(wake, intervalMs);
    document.addEventListener("visibilitychange", wake);
    let exact: number | undefined;
    if (boundaries?.length) {
      const current = Date.now();
      const upcoming = boundaries.filter((t) => Number.isFinite(t) && t > current);
      if (upcoming.length) {
        const nextAt = Math.min(...upcoming);
        exact = window.setTimeout(
          wake,
          Math.min(2_147_483_647, Math.max(0, nextAt - current + 250)),
        );
      }
    }
    return () => {
      window.clearInterval(id);
      if (exact !== undefined) window.clearTimeout(exact);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [intervalMs, boundaries]);
  return now;
}

export const STATE_LABELS: Record<Grant["state"], string> = {
  active: "ใช้งานอยู่",
  scheduled: "รอเริ่ม",
  suspended: "ระงับสิทธิ์",
  revoked: "ถอนแล้ว",
  ended: "หมดอายุ",
};

const STATE_STYLES: Record<Grant["state"] | "endingSoon", { pill: string; dot: string; label?: string }> = {
  active: {
    pill: "border-pass/35 bg-pass/12 text-pass",
    dot: "bg-pass",
  },
  endingSoon: {
    pill: "border-amber-500/45 bg-amber-500/15 text-amber-800",
    dot: "bg-amber-500",
    label: "ใกล้หมดอายุ",
  },
  scheduled: {
    pill: "border-sky-500/35 bg-sky-500/12 text-sky-800",
    dot: "bg-sky-500",
  },
  suspended: {
    pill: "border-amber-500/45 bg-amber-500/15 text-amber-800",
    dot: "bg-amber-500",
  },
  revoked: {
    pill: "border-fail/30 bg-fail/10 text-fail",
    dot: "bg-fail",
  },
  ended: {
    pill: "border-carbon-700 bg-carbon-750/80 text-ti-400",
    dot: "bg-ti-500",
  },
};

export function StatusBadge({
  state,
  endingSoon,
  label,
}: {
  state: Grant["state"];
  endingSoon?: boolean;
  label?: string;
}) {
  const key = state === "active" && endingSoon ? "endingSoon" : state;
  const style = STATE_STYLES[key];
  const text = label ?? style.label ?? STATE_LABELS[state];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.pill}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${style.dot} ${state === "active" ? "animate-pulse" : ""}`}
      />
      <span>{text}</span>
    </span>
  );
}

const SIDE_STYLES: Record<Side, { badge: string; avatar: string; accent: string }> = {
  QC: {
    badge: "border-[#263c2e]/25 bg-[#263c2e]/10 text-[#263c2e]",
    avatar: "bg-[#263c2e] text-[#fff4dd]",
    accent: "bg-[#263c2e]",
  },
  QA: {
    badge: "border-sky-600/30 bg-sky-500/12 text-sky-800",
    avatar: "bg-sky-700 text-[#fff9ed]",
    accent: "bg-sky-600",
  },
};

export function SideBadge({ side }: { side: Side }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold tracking-wide ${SIDE_STYLES[side].badge}`}
    >
      {side}
    </span>
  );
}

export function AvatarBadge({ name, side }: { name: string; side: Side }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold shadow-xs ${SIDE_STYLES[side].avatar}`}
    >
      {firstGrapheme(name)}
    </span>
  );
}

export type SaveResult = { status: string; message?: string };

export function useSave() {
  return useApiAction<SaveResult>(url, { status: "idle" }, (message) => ({
    status: "error",
    message,
  }));
}

export function useSaveCall() {
  return useApiCall<SaveResult>(url, (message) => ({
    status: "error",
    message,
  }));
}

export function Feedback({ result }: { result: SaveResult }) {
  if (!result.message) return null;
  const isError = result.status === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-control border px-3.5 py-2.5 text-sm font-medium ${
        isError
          ? "border-fail/45 bg-fail/10 text-fail"
          : "border-pass/40 bg-pass/10 text-pass"
      }`}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 font-bold">
        {isError ? "!" : "✓"}
      </span>
      <span className="min-w-0 flex-1 break-words">{result.message}</span>
    </div>
  );
}
