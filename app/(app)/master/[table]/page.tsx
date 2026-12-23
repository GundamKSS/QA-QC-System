import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MasterTableView } from "@/components/master/MasterTableView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canAccessPage } from "@/lib/auth/page-access";
import { masterBySlug } from "@/lib/master/registry";
import { parseMasterTableQuery, type MasterTableQuery } from "@/lib/master/table-query";

export const metadata = { title: "ข้อมูลหลัก" };

export default function MasterTablePage({ params, searchParams }: { params: Promise<{ table: string }>; searchParams: Promise<MasterTableQuery> }) {
  return (
    <Suspense fallback={<CompressorLoader label="กำลังโหลด…" />}>
      <MasterTable params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * One master table. The role and the table are checked here, on the server, and the address is parsed here;
 * the rows are read by the browser from `GET /api/master/<table>` (components/master).
 */
async function MasterTable({ params, searchParams }: { params: Promise<{ table: string }>; searchParams: Promise<MasterTableQuery> }) {
  const { table } = await params;
  const def = masterBySlug(table);
  if (!def) notFound();
  const user = await requirePageAccess("master", `/master/${def.slug}`);
  const canEdit = canAccessPage(user.roles, "master-edit", user.programRole);
  const canEditChecklist =
    canEdit ||
    user.roles.includes("ADMIN") ||
    user.roles.includes("QC_HEAD") ||
    user.roles.includes("QA_HEAD");
  return (
    <MasterTableView
      def={def}
      canEdit={canEdit}
      canEditChecklist={canEditChecklist}
      values={parseMasterTableQuery(await searchParams)}
    />
  );
}
