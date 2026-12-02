import { AppBack } from "@/components/ui/AppBack";

export function InspectionReportLoading() {
  return (
    <div className="min-w-0 w-full space-y-5 p-4 sm:p-6">
      <AppBack href="/reports">กลับไปรายการรายงาน</AppBack>
      <div role="status" className="app-panel space-y-5 rounded-panel border border-carbon-700 p-6 sm:p-8">
        <p className="text-sm font-medium text-ti-300">กำลังโหลดรายงานผลการตรวจ…</p>
        <div aria-hidden="true" className="space-y-5 motion-safe:animate-pulse">
          <div className="h-7 w-2/3 rounded bg-carbon-700/70" />
          <div className="h-24 rounded-lg bg-carbon-800/80" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[1, 2, 3, 4, 5].map((tile) => <div key={tile} className="h-16 rounded-lg bg-carbon-800/80" />)}
          </div>
          <div className="h-32 rounded-lg bg-carbon-800/80" />
        </div>
      </div>
    </div>
  );
}
