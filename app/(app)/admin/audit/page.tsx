import type { Metadata } from "next";
import { Suspense } from "react";
import { AuditLogView } from "@/components/audit/AuditLogView";
import { CardsSkeleton } from "@/components/feedback/CardsSkeleton";
import { canViewReportEmailAudit, parseAuditQuery, REPORT_EMAIL_AUDIT_GROUP } from "@/lib/audit/query";
import { requirePageAccess } from "@/lib/auth/dal";

export const metadata: Metadata = {
  title: "ประวัติการใช้งานระบบ (Audit Log)",
};

type AuditSearch = Promise<Record<string, string | string[] | undefined>>;

export default function AuditLogPage({ searchParams }: { searchParams: AuditSearch }) {
  return (
    <Suspense fallback={<div className="p-6"><CardsSkeleton label="กำลังโหลดประวัติการใช้งานระบบ" /></div>}>
      <AuditContent searchParams={searchParams} />
    </Suspense>
  );
}

async function AuditContent({ searchParams }: { searchParams: AuditSearch }) {
  const user = await requirePageAccess("audit", "/admin/audit");
  const showReportEmail = canViewReportEmailAudit(user);
  const query = parseAuditQuery(await searchParams);
  if (!showReportEmail && query.group === REPORT_EMAIL_AUDIT_GROUP) query.group = "";
  return <AuditLogView key={JSON.stringify(query)} query={query} showReportEmail={showReportEmail} />;
}
