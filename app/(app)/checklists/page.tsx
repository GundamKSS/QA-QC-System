import { Suspense } from "react";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { ChecklistsView } from "@/components/master/ChecklistsView";
import { requirePageAccess } from "@/lib/auth/dal";
import { canAccessPage } from "@/lib/auth/page-access";
import { parseMasterTableQuery, type MasterTableQuery } from "@/lib/master/table-query";

export const metadata = { title: "เช็กลิสต์" };

type Props = { searchParams: Promise<MasterTableQuery> };

export default function ChecklistsPage(props: Props) {
  return <Suspense fallback={<CompressorLoader label="กำลังโหลดเช็กลิสต์…" />}><Content {...props} /></Suspense>;
}

async function Content({ searchParams }: Props) {
  const user = await requirePageAccess("checklists", "/checklists");
  const { q, page } = parseMasterTableQuery(await searchParams);
  return <ChecklistsView q={q} page={page} canEdit={canAccessPage(user.roles, "master-edit", user.programRole)} />;
}
