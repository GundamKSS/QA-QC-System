import { workQueueHref } from "@/lib/plans/qa-links";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JobsView } from "@/components/jobs/JobsView";
import { requirePageAccess } from "@/lib/auth/dal";
import { jobsView } from "@/lib/plans/jobs";

export const metadata = { title: "งานของฉัน" };

type SearchParams = Record<string, string | string[] | undefined>;

export default function JobsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<CompressorLoader label="กำลังโหลด…" />}>
      <Jobs searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * "งานของฉัน" (FR-JOB-03/04, docs/16 §5). The role is checked here, on the server; the list itself is read by the
 * browser from `GET /api/jobs` (components/jobs). The address picks the view and may carry the marker of an alert's link.
 */
async function Jobs({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageAccess("jobs", "/jobs");
  const { view, notification } = await searchParams;
  // Bookmarks and older notifications may still point QA staff at the QC list.
  if (workQueueHref(user.roles, user.programRole) === "/qa-queue") {
    const query = new URLSearchParams();
    if (view === "mine" || view === "all") query.set("view", view);
    if (typeof notification === "string") query.set("notification", notification);
    redirect(query.size ? `/qa-queue?${query}` : "/qa-queue");
  }
  const hasQaRole = user.roles.includes("QA_HEAD") || user.roles.includes("QA_INSPECTOR");
  const side = user.roles.includes("ADMIN") || hasQaRole ? undefined : "QC";
  return (
    <JobsView
      isHead={user.roles.includes("QC_HEAD") || user.roles.includes("ADMIN")}
      view={jobsView(user.roles, view)}
      notification={typeof notification === "string" ? notification : null}
      side={side}
    />
  );
}
