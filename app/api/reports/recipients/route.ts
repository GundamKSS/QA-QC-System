import { dbFailure } from "@/lib/api/db";
import { guardApi } from "@/lib/api/guard";
import { apiData } from "@/lib/api/response";
import { dbConfigured } from "@/lib/db/config";
import { searchDatacenterEmployees } from "@/lib/db/central-users";

export type ReportEmailRecipientSuggestion = {
  employeeNo: string;
  fullName: string;
  email: string;
  jobTitle: string | null;
};

/**
 * Searches `[DATA_CENTER].[dbo].[Employee]` by employee code, name, or email
 * for autocomplete suggestions in the Send Report Email modal.
 */
export async function GET(request: Request) {
  const guard = await guardApi(request, { page: "reports", returnTo: "/reports" });
  if ("response" in guard) return guard.response;

  if (!dbConfigured()) {
    return apiData({ recipients: [] as ReportEmailRecipientSuggestion[] });
  }

  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) {
    return apiData({ recipients: [] as ReportEmailRecipientSuggestion[] });
  }

  try {
    const { employees } = await searchDatacenterEmployees(q, 10);
    const recipients: ReportEmailRecipientSuggestion[] = employees
      .filter((emp) => Boolean(emp.email && emp.email.includes("@")))
      .map((emp) => ({
        employeeNo: emp.employeeCode,
        fullName: emp.fullName,
        email: emp.email!.trim().toLowerCase(),
        jobTitle: emp.jobTitle,
      }));

    return apiData({ recipients });
  } catch (error) {
    return dbFailure(error, "report email recipient search");
  }
}
