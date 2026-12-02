import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { apiMessages } from "@/lib/api/messages";
import { apiError, apiJson } from "@/lib/api/response";
import { buildPasswordChangedEmail, isMailerConfigured, sendGraphMail } from "@/lib/auth/mailer";
import { PASSWORD_RESET_MIGRATION, validateNewPassword } from "@/lib/auth/password-reset";
import { isSameOriginRequest } from "@/lib/auth/same-origin";
import { authPolicy } from "@/lib/config/auth";
import { dbConfigured } from "@/lib/db/config";
import {
  consumePasswordResetAndUpdatePassword,
  lookupDataCenterEmployee,
  passwordResetTableReady,
} from "@/lib/db/password-reset";

const MAX_BODY_BYTES = 16 * 1024;
const INVALID_CODE_MESSAGE = "รหัสผ่านชั่วคราวไม่ถูกต้องหรือหมดอายุแล้ว กรุณาตรวจสอบหรือขอรหัสใหม่";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request.headers)) {
    return apiError(403, apiMessages.origin);
  }

  const fields = await readFields(request, { maxBytes: MAX_BODY_BYTES });
  const identifier = fields.text("identifier").trim();
  const tempPassword = fields.text("tempPassword").trim();
  const newPassword = fields.get("newPassword");
  const confirmPassword = fields.get("confirmPassword");

  if (!identifier) {
    return apiError(422, "กรุณากรอกรหัสพนักงาน (Username) หรืออีเมลบริษัท");
  }
  if (identifier.length > 255) {
    return apiError(422, "ข้อมูลที่กรอกยาวเกินกำหนด");
  }
  if (authPolicy.local.codePattern.test(identifier.toUpperCase())) {
    return apiError(
      422,
      "รหัสช่างหน้างาน (PIN) ไม่สามารถรีเซ็ตผ่านอีเมลได้ กรุณาติดต่อ Admin หรือหัวหน้า QC เพื่อรีเซ็ต PIN",
    );
  }
  if (!tempPassword || tempPassword.length > 64) {
    return apiError(422, "กรุณากรอกรหัสผ่านชั่วคราวที่ได้รับทางอีเมล");
  }

  const passwordError = validateNewPassword(newPassword, confirmPassword);
  if (passwordError) {
    return apiError(422, passwordError);
  }

  if (!dbConfigured()) {
    return apiError(503, "ระบบฐานข้อมูลยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบ");
  }

  let employeeEmail = "";
  let employeeNo = "";
  let displayName = "";

  try {
    if (!(await passwordResetTableReady())) {
      return apiError(503, `กรุณาอัปเดตฐานข้อมูลด้วย ${PASSWORD_RESET_MIGRATION}`);
    }

    const employee = await lookupDataCenterEmployee(identifier);
    if (!employee) {
      return apiError(400, INVALID_CODE_MESSAGE);
    }

    employeeEmail = employee.email;
    employeeNo = employee.no;
    displayName = employee.displayName;

    const outcome = await consumePasswordResetAndUpdatePassword({
      employeeNo,
      tempPassword,
      newPassword: newPassword as string,
    });

    if (outcome.kind === "invalid") {
      return apiError(400, INVALID_CODE_MESSAGE);
    }
    if (outcome.kind === "wrong") {
      return apiError(
        400,
        outcome.exhausted
          ? "กรอกรหัสผ่านชั่วคราวผิดเกินจำนวนครั้งที่กำหนด กรุณาขอรหัสผ่านชั่วคราวใหม่"
          : INVALID_CODE_MESSAGE,
      );
    }
  } catch (error) {
    return dbFailure(error, "reset password");
  }

  if (isMailerConfigured() && employeeEmail && employeeEmail.includes("@")) {
    const emailContent = buildPasswordChangedEmail({
      employeeName: displayName,
      employeeNo,
    });
    await sendGraphMail({
      to: employeeEmail,
      subject: emailContent.subject,
      html: emailContent.html,
    }).catch((err) => {
      console.error("Failed to send password changed confirmation email:", err);
    });
  }

  return apiJson(
    {
      status: "done",
      message: "ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว คุณสามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที",
    },
    200,
  );
}
