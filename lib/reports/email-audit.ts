import "server-only";
import type { AuditContext } from "@/lib/auth/audit";
import type { SessionUser } from "@/lib/auth/types";
import { insertAuditRow } from "@/lib/db/audit-log";
import { toAuditRow } from "@/lib/db/audit-row";
import { dbConfigured } from "@/lib/db/config";

export async function recordReportEmail(
  user: SessionUser,
  context: AuditContext,
  sent: boolean,
  detail: {
    subject: string;
    planNos: string[];
    to: string[];
    cc: string[];
    attachmentNames: string[];
  },
): Promise<boolean> {
  if (!dbConfigured()) return false;

  try {
    await insertAuditRow(toAuditRow({
      action: sent ? "report.send_email" : "report.send_email.failure",
      employeeCode: user.employeeCode,
      userId: user.id,
      entity: { type: "reports", id: detail.planNos.join(", ") },
      detail: { ...detail, senderName: user.fullName },
    }, context));
    return true;
  } catch {
    // Keep recipient addresses out of server logs and avoid asking the user to resend.
    console.error("[audit] report email history write failed");
    return false;
  }
}
