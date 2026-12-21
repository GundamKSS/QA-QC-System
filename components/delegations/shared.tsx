"use client";

import { useApiAction } from "@/lib/api/client";

export const url = "/api/delegations";
export const panel = "app-panel rounded-panel border border-carbon-600 bg-carbon-800 p-4 space-y-3";
export const field = "block w-full min-w-0 mt-1 rounded-control border border-carbon-600 bg-carbon-900 px-3 py-2 text-ti-50 min-h-11";
export const primary = "app-primary-action bg-ember-500 text-carbon-950 rounded-control px-4 min-h-11 font-semibold disabled:opacity-50";
export const secondary = "rounded-control border border-carbon-600 px-4 min-h-11 text-ti-100 disabled:opacity-50";
export const stamp = (iso: string) => new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short",
}).format(new Date(iso));
export const local = (iso: string) => new Date(Date.parse(iso) + 7 * 3600000).toISOString().slice(0, 16);

type Result = { status: string; message?: string };
export function useSave() {
  return useApiAction<Result>(url, { status: "idle" }, message => ({ status: "error", message }));
}
export function Feedback({ result }: { result: Result }) {
  return result.message ? <p role="status" className={result.status === "error" ? "text-red-300" : "text-emerald-300"}>{result.message}</p> : null;
}
