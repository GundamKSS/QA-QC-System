import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData } from "@/lib/api/response";
import { MAX_EMAIL_ATTACHMENT_BYTES, MAX_EMAIL_PLANS } from "@/lib/reports/email";
import { loadReportEmailSizeEstimates } from "@/lib/reports/email-estimate";

export async function GET(request: Request) {
  const at = Date.now();
  const guard = await guardApi(request, { page: "reports", returnTo: "/reports" });
  if ("response" in guard) return guard.response;

  const { searchParams } = new URL(request.url);
  const rawIds = searchParams.get("planIds") ?? "";
  const planIds = rawIds
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, MAX_EMAIL_PLANS);

  if (planIds.length === 0) {
    return apiData({ estimates: [], maxBytes: MAX_EMAIL_ATTACHMENT_BYTES });
  }

  try {
    const estimates = await loadReportEmailSizeEstimates(planIds);
    return apiData({ estimates, maxBytes: MAX_EMAIL_ATTACHMENT_BYTES });
  } catch (error) {
    return dbFailure(error, "GET /api/reports/email/estimate", { at });
  }
}
