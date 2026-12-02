import { readFields } from "@/lib/api/body";
import { dbFailure } from "@/lib/api/db";
import { apiMessages } from "@/lib/api/messages";
import { apiError, apiJson } from "@/lib/api/response";
import { buildTempPasswordEmail, isMailerConfigured, sendGraphMail } from "@/lib/auth/mailer";
import {
  generateTempPassword,
  getClientIp,
  hashTempPassword,
  PASSWORD_RESET_MIGRATION,
  RESET_COOLDOWN_SECONDS,
  RESET_MAX_PER_HOUR,
  TEMP_PASSWORD_TTL_MINUTES,
} from "@/lib/auth/password-reset";
import { isSameOriginRequest } from "@/lib/auth/same-origin";
import { authPolicy } from "@/lib/config/auth";
import { dbConfigured } from "@/lib/db/config";
import {
  createPasswordResetRecord,
  deletePasswordResetRecord,
  getPasswordResetRateLimit,
  lookupDataCenterEmployee,
  passwordResetTableReady,
} from "@/lib/db/password-reset";

const MAX_BODY_BYTES = 16 * 1024;
const GENERIC_SUCCESS_MESSAGE =
  "หากข้อมูลตรงกับบัญชีที่มีอีเมลในระบบ เราได้ส่งรหัสผ่านชั่วคราวไปยังอีเมลบริษัทของคุณแล้ว (มีอายุ 15 นาที)";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request.headers)) {
    return apiError(403, apiMessages.origin);
  }

  if (!isMailerConfigured()) {
    console.error("Forgot password requested while M365 mailer env vars are incomplete");
    return apiError(503, "ระบบส่งอีเมลยังตั้งค่าไม่สมบูรณ์ กรุณาติดต่อผู้ดูแลระบบ");
  }

  const fields = await readFields(request, { maxBytes: MAX_BODY_BYTES });
  const identifier = fields.text("identifier").trim();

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

  if (!dbConfigured()) {
    return apiError(503, "ระบบฐานข้อมูลยังไม่ได้ตั้งค่า กรุณาติดต่อผู้ดูแลระบบ");
  }

  let insertedResetId: number | null = null;
  let targetEmail = "";
  let employeeNo = "";
  let displayName = "";
  let tempPassword = "";
  let expiresAt = new Date();

  try {
    if (!(await passwordResetTableReady())) {
      return apiError(503, `กรุณาอัปเดตฐานข้อมูลด้วย ${PASSWORD_RESET_MIGRATION}`);
    }

    const employee = await lookupDataCenterEmployee(identifier);
    if (!employee) {
      const isEmailQuery = identifier.includes("@");
      return apiError(
        404,
        isEmailQuery
          ? "ไม่พบ E-Mail กรุณาติดต่อ HR ให้เพิ่มอีเมลในระบบ BC365"
          : "ไม่พบรหัสพนักงานนี้ในระบบ กรุณาตรวจสอบอีกครั้ง",
        isEmailQuery ? { contactHr: true } : undefined,
      );
    }

    targetEmail = employee.email;
    if (!targetEmail || !targetEmail.includes("@")) {
      return apiError(422, "ไม่พบ E-Mail กรุณาติดต่อ HR ให้เพิ่มอีเมลในระบบ BC365", {
        contactHr: true,
      });
    }

    employeeNo = employee.no;
    displayName = employee.displayName;

    const rate = await getPasswordResetRateLimit(employeeNo);
    if (
      rate.secondsSinceLast !== null &&
      rate.secondsSinceLast >= 0 &&
      rate.secondsSinceLast < RESET_COOLDOWN_SECONDS
    ) {
      const retryAfterSeconds = Math.max(1, RESET_COOLDOWN_SECONDS - rate.secondsSinceLast);
      return apiError(
        429,
        `กรุณารอ ${retryAfterSeconds} วินาที ก่อนขอรหัสผ่านชั่วคราวใหม่อีกครั้ง`,
        { retryAfterSeconds },
      );
    }

    if (rate.recentCount >= RESET_MAX_PER_HOUR) {
      return apiError(429, "คุณขอรหัสผ่านชั่วคราวเกินจำนวนครั้งที่กำหนด กรุณาลองใหม่ในอีก 1 ชั่วโมง");
    }

    tempPassword = generateTempPassword();
    const tempPasswordHash = hashTempPassword(tempPassword);
    const requestedIp = getClientIp(request.headers);
    const programCode = process.env.PROGRAM_CODE?.trim() || authPolicy.datacenter.defaultProgramCode;
    expiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MINUTES * 60 * 1000);

    insertedResetId = await createPasswordResetRecord({
      employeeNo,
      emailSentTo: targetEmail,
      tempPasswordHash,
      ttlMinutes: TEMP_PASSWORD_TTL_MINUTES,
      programCode,
      requestedIp,
    });
  } catch (error) {
    return dbFailure(error, "forgot password");
  }

  const emailContent = buildTempPasswordEmail({
    employeeName: displayName,
    employeeNo,
    tempPassword,
    expiresAt,
    expiresMinutes: TEMP_PASSWORD_TTL_MINUTES,
  });

  try {
    await sendGraphMail({
      to: targetEmail,
      subject: emailContent.subject,
      html: emailContent.html,
    });
  } catch (mailErr) {
    console.error("Failed to send password reset email:", mailErr);
    if (insertedResetId !== null) {
      await deletePasswordResetRecord(insertedResetId).catch((cleanupErr) =>
        console.error("Failed to clean up unsent reset record:", cleanupErr),
      );
    }
    return apiError(502, "ไม่สามารถส่งอีเมลได้ในขณะนี้ กรุณาลองใหม่อีกครั้งหรือติดต่อผู้ดูแลระบบ");
  }

  return apiJson(
    {
      status: "done",
      message: GENERIC_SUCCESS_MESSAGE,
      cooldownSeconds: RESET_COOLDOWN_SECONDS,
    },
    200,
  );
}
