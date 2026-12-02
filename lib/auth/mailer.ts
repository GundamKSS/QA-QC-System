import "server-only";

const GRAPH_TIMEOUT_MS = 15_000;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

type CachedToken = {
  accessToken: string;
  expiresAt: number;
};

let cachedToken: CachedToken | null = null;

function getM365Config() {
  const tenantId = process.env.M365_TENANT_ID?.trim() || "";
  const clientId = process.env.M365_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.M365_CLIENT_SECRET?.trim() || "";
  const senderEmail = process.env.M365_SENDER_EMAIL?.trim() || "";
  return { tenantId, clientId, clientSecret, senderEmail };
}

export function isMailerConfigured(): boolean {
  const { tenantId, clientId, clientSecret, senderEmail } = getM365Config();
  return Boolean(tenantId && clientId && clientSecret && senderEmail);
}

export function resetMailerTokenCache(): void {
  cachedToken = null;
}

async function getGraphAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + TOKEN_REFRESH_BUFFER_MS) {
    return cachedToken.accessToken;
  }

  const { tenantId, clientId, clientSecret } = getM365Config();
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error("M365 mailer is not configured");
  }

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
  });

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  } | null;

  if (!res.ok || !data?.access_token) {
    const code = data?.error || `HTTP_${res.status}`;
    throw new Error(`M365 token request failed (${code})`);
  }

  const expiresInSec = typeof data.expires_in === "number" && data.expires_in > 0 ? data.expires_in : 3600;
  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
  return cachedToken.accessToken;
}

export async function sendGraphMail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<void> {
  const { senderEmail } = getM365Config();
  if (!senderEmail) {
    throw new Error("Missing M365_SENDER_EMAIL");
  }

  const token = await getGraphAccessToken();
  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(senderEmail)}/sendMail`;
  const res = await fetch(sendUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        subject: params.subject,
        body: {
          contentType: "HTML",
          content: params.html,
        },
        toRecipients: [
          {
            emailAddress: { address: params.to },
          },
        ],
      },
      saveToSentItems: false,
    }),
    signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errData = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const code = errData?.error?.code || `HTTP_${res.status}`;
    if (res.status === 401) {
      cachedToken = null;
    }
    throw new Error(`M365 sendMail failed (${code})`);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBangkokDateTime(date: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}

export function buildTempPasswordEmail(params: {
  employeeName: string;
  employeeNo: string;
  tempPassword: string;
  expiresAt: Date;
  expiresMinutes: number;
}): { subject: string; html: string } {
  const safeName = escapeHtml(params.employeeName || params.employeeNo);
  const safeNo = escapeHtml(params.employeeNo);
  const safeTemp = escapeHtml(params.tempPassword);
  const expiresText = escapeHtml(formatBangkokDateTime(params.expiresAt));

  return {
    subject: "[TRW] รหัสผ่านชั่วคราวสำหรับรีเซ็ตรหัสผ่าน (Temp Password)",
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827; background-color: #f9fafb;">
        <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px;">
          <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: #ea580c; letter-spacing: 0.02em;">TRW PASSWORD RESET</p>
          <h2 style="margin: 0 0 16px; font-size: 20px; color: #111827;">รหัสผ่านชั่วคราวสำหรับตั้งรหัสผ่านใหม่</h2>
          <p style="margin: 0 0 12px; font-size: 14px; line-height: 1.6; color: #374151;">
            สวัสดีคุณ <strong>${safeName}</strong> (${safeNo})
          </p>
          <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #374151;">
            ระบบได้รับคำขอรีเซ็ตรหัสผ่านสำหรับบัญชีกลางของบริษัท กรุณานำรหัสผ่านชั่วคราวด้านล่างไปกรอกยืนยันที่หน้า <strong>รีเซ็ตรหัสผ่าน</strong> เพื่อตั้งรหัสผ่านใหม่:
          </p>
          <div style="background: #fff7ed; border: 1px solid #fed7aa; border-radius: 12px; padding: 18px; text-align: center; margin: 0 0 20px;">
            <div style="font-size: 12px; color: #9a3412; margin-bottom: 6px;">รหัสผ่านชั่วคราว (Temp Password)</div>
            <div style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 28px; font-weight: 700; letter-spacing: 0.14em; color: #7c2d12;">${safeTemp}</div>
          </div>
          <ul style="margin: 0 0 20px; padding-left: 20px; font-size: 13px; line-height: 1.7; color: #4b5563;">
            <li>รหัสนี้ใช้งานได้ <strong>1 ครั้ง</strong> และมีอายุ <strong>${params.expiresMinutes} นาที</strong> (หมดอายุ ${expiresText})</li>
            <li>รหัสผ่านเดิมของคุณจะยังไม่ถูกเปลี่ยนแปลง จนกว่าคุณจะยืนยันรหัสชั่วคราวและตั้งรหัสผ่านใหม่สำเร็จ</li>
            <li>ห้ามเปิดเผยรหัสนี้ให้ผู้อื่นทราบ</li>
          </ul>
          <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #6b7280; border-top: 1px solid #f3f4f6; padding-top: 16px;">
            หากคุณไม่ได้เป็นผู้ร้องขอรีเซ็ตรหัสผ่าน สามารถเพิกเฉยอีเมลนี้ได้ทันที (รหัสผ่านเดิมจะไม่ได้รับผลกระทบ) หรือติดต่อผู้ดูแลระบบ
          </p>
        </div>
      </div>
    `.trim(),
  };
}

export function buildPasswordChangedEmail(params: {
  employeeName: string;
  employeeNo: string;
  changedAt?: Date;
}): { subject: string; html: string } {
  const safeName = escapeHtml(params.employeeName || params.employeeNo);
  const safeNo = escapeHtml(params.employeeNo);
  const changedText = escapeHtml(formatBangkokDateTime(params.changedAt ?? new Date()));

  return {
    subject: "[TRW] แจ้งเตือนการเปลี่ยนรหัสผ่านเรียบร้อยแล้ว",
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827; background-color: #f9fafb;">
        <div style="background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px;">
          <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: #ea580c; letter-spacing: 0.02em;">TRW PASSWORD RESET</p>
          <h2 style="margin: 0 0 16px; font-size: 20px; color: #111827;">เปลี่ยนรหัสผ่านสำเร็จแล้ว</h2>
          <p style="margin: 0 0 12px; font-size: 14px; line-height: 1.6; color: #374151;">
            สวัสดีคุณ <strong>${safeName}</strong> (${safeNo})
          </p>
          <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #374151;">
            รหัสผ่านสำหรับบัญชีกลางของคุณได้รับการเปลี่ยนแปลงเรียบร้อยแล้วเมื่อ <strong>${changedText}</strong> คุณสามารถใช้รหัสผ่านใหม่เข้าสู่ระบบได้ทันที
          </p>
          <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #6b7280; border-top: 1px solid #f3f4f6; padding-top: 16px;">
            หากคุณไม่ได้เป็นผู้ดำเนินการเปลี่ยนรหัสผ่านนี้ กรุณาติดต่อผู้ดูแลระบบหรือฝ่าย IT ทันที
          </p>
        </div>
      </div>
    `.trim(),
  };
}
