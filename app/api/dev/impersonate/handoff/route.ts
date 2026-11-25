import { NextResponse } from "next/server";
import { consumeImpersonateHandoffToken } from "@/lib/auth/impersonate-handoff";
import { createSession } from "@/lib/auth/session";
import { authPolicy } from "@/lib/config/auth";

const SENSITIVE_HEADERS = {
  "Cache-Control": "no-store, private",
  "Referrer-Policy": "no-referrer",
} as const;

function isSpeculativePrefetch(headers: Headers): boolean {
  const secPurpose = headers.get("sec-purpose") ?? "";
  const purpose = headers.get("purpose") ?? "";
  return /prefetch|prerender/i.test(`${secPurpose} ${purpose}`);
}

function errorHtmlResponse(status: 400 | 401, heading: string, detail: string) {
  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>ไม่สามารถเปิดหน้าต่างสวมบทบาทได้ · QA &amp; QC System</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #14171c; color: #f4f5f7; font-family: system-ui, -apple-system, sans-serif; }
    .card { max-width: 440px; width: 100%; border-radius: 16px; border: 1px solid rgba(245, 158, 11, 0.35); background: #1d222a; padding: 24px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45); }
    h1 { margin: 0 0 8px; font-size: 18px; color: #fcd34d; }
    p { margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #cbd5e1; }
    a { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 10px; background: #f59e0b; color: #111827; font-weight: 600; font-size: 14px; text-decoration: none; }
    a:hover { background: #fbbf24; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${heading}</h1>
    <p>${detail}</p>
    <a href="${authPolicy.loginPath}">ไปหน้าเข้าสู่ระบบ</a>
  </main>
</body>
</html>`;

  return new NextResponse(html, {
    status,
    headers: {
      ...SENSITIVE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}

/**
 * Redeems a single-use, short-lived encrypted Dev impersonation handoff token on the target
 * browser window's origin (either an isolated `http://u-<code>.localhost:<port>` subdomain or
 * a manually opened Incognito window), mints the host-only `qcheck_session` cookie there, and
 * immediately redirects to `/home` so the token never remains in the address bar.
 */
export async function GET(request: Request) {
  if (isSpeculativePrefetch(request.headers)) {
    return new NextResponse(null, { status: 204, headers: SENSITIVE_HEADERS });
  }

  const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  if (!token) {
    return errorHtmlResponse(
      400,
      "ไม่พบโทเคนสำหรับสวมบทบาท",
      "ลิงก์นี้ไม่สมบูรณ์ กรุณากลับไปหน้าการตั้งค่าในหน้าต่างหลักแล้วกดเปิดหน้าต่างใหม่อีกครั้ง",
    );
  }

  const claims = await consumeImpersonateHandoffToken(token);
  if (!claims) {
    return errorHtmlResponse(
      401,
      "ลิงก์สวมบทบาทหมดอายุหรือถูกใช้งานไปแล้ว",
      "เพื่อความปลอดภัย ลิงก์สวมบทบาทใช้ได้ครั้งเดียวภายใน 60 วินาที กรุณาปิดหน้าต่างนี้แล้วกดสวมบทบาทใหม่จากหน้าการตั้งค่า",
    );
  }

  await createSession(claims);

  // Relative Location keeps the browser on the exact target host (e.g. u-trw1001.localhost:3000)
  // rather than the server bind address (localhost:3000).
  return new NextResponse(null, {
    status: 303,
    headers: {
      ...SENSITIVE_HEADERS,
      Location: authPolicy.homePath,
    },
  });
}
