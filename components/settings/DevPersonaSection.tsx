"use client";

import { useEffect, useState } from "react";
import {
  buildImpersonateHandoffUrl,
  IMPERSONATE_WINDOW_FEATURES,
  isImpersonatedSubdomainHost,
  supportsIsolatedSubdomain,
  toPersonaWindowName,
} from "@/lib/auth/impersonate-window";

type ImpersonateUser = {
  id: string;
  employeeCode: string;
  fullName: string;
  role: string;
};

type Notice =
  | { kind: "success"; message: string }
  | { kind: "error"; message: string }
  | { kind: "blocked"; message: string; href: string; label: string }
  | { kind: "copy-fallback"; message: string; href: string };

/** Safely renders a lightweight dark loading screen in a newly opened blank popup (no HTML interpolation). */
function renderPopupLoading(popup: Window, fullName: string, employeeCode: string) {
  const doc = popup.document;
  doc.title = `กำลังเปิดหน้าต่างสวมบทบาท (${employeeCode})…`;
  doc.body.style.margin = "0";
  doc.body.style.minHeight = "100vh";
  doc.body.style.display = "grid";
  doc.body.style.placeItems = "center";
  doc.body.style.background = "#14171c";
  doc.body.style.color = "#f4f5f7";
  doc.body.style.fontFamily = "system-ui, -apple-system, sans-serif";

  const box = doc.createElement("div");
  box.style.textAlign = "center";
  box.style.padding = "24px";

  const title = doc.createElement("p");
  title.style.margin = "0 0 6px";
  title.style.fontSize = "16px";
  title.style.fontWeight = "600";
  title.style.color = "#fcd34d";
  title.textContent = `กำลังเข้าสู่ระบบในฐานะ ${fullName}`;

  const sub = doc.createElement("p");
  sub.style.margin = "0";
  sub.style.fontSize = "13px";
  sub.style.color = "#94a3b8";
  sub.textContent = `รหัสพนักงาน: ${employeeCode} · กำลังเตรียม Session แยกหน้าต่าง…`;

  box.append(title, sub);
  doc.body.replaceChildren(box);
}

/** Copies text to clipboard, including a textarea fallback for plain HTTP LAN hosts. */
async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function DevPersonaSection() {
  const [enabled, setEnabled] = useState(false);
  const [users, setUsers] = useState<ImpersonateUser[]>([]);
  const [currentCode, setCurrentCode] = useState<string>("");
  const [serverImpersonating, setServerImpersonating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [copying, setCopying] = useState<string | null>(null);
  const [openedCodes, setOpenedCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/dev/impersonate", { cache: "no-store" });
        if (!res.ok) {
          setEnabled(false);
          return;
        }
        const data = await res.json();
        if (!cancelled && data.users) {
          setEnabled(true);
          setUsers(data.users);
          setCurrentCode(data.currentEmployeeCode || "");
          setServerImpersonating(data.impersonatedByDev === true);
        }
      } catch {
        setEnabled(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="rounded-panel border border-carbon-700 bg-carbon-800/80 p-5 text-sm text-ti-400 animate-pulse">
        กำลังโหลดรายชื่อผู้ใช้สำหรับสวมบทบาท…
      </div>
    );
  }

  if (!enabled || users.length === 0) return null;

  const isIsolatedEnv = typeof window !== "undefined" && supportsIsolatedSubdomain(window.location);
  const isIsolatedPopup = typeof window !== "undefined" && isImpersonatedSubdomainHost(window.location.hostname);
  const isImpersonating = serverImpersonating || (Boolean(currentCode) && currentCode.toLowerCase() !== "dev");
  const currentUser = users.find((u) => u.employeeCode.toLowerCase() === currentCode.toLowerCase());
  const busy = Boolean(switching || copying);

  async function handleSwitchCurrentWindow(employeeCode: string) {
    if (!employeeCode || employeeCode === currentCode) return;
    setSwitching(employeeCode);
    setNotice(null);
    try {
      const res = await fetch("/api/dev/impersonate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ employeeCode, mode: "current" }),
      });
      if (res.ok) {
        window.location.reload();
      } else {
        setNotice({ kind: "error", message: "ไม่สามารถสลับบัญชีในหน้าต่างนี้ได้ กรุณาลองใหม่อีกครั้ง" });
      }
    } catch (e) {
      console.error("Failed to switch persona", e);
      setNotice({ kind: "error", message: "เชื่อมต่อไม่สำเร็จ ไม่สามารถสลับบัญชีได้" });
    } finally {
      setSwitching(null);
    }
  }

  async function handleOpenNewWindow(targetUser: ImpersonateUser) {
    if (!targetUser.employeeCode) return;
    setSwitching(targetUser.employeeCode);
    setNotice(null);

    // Must call window.open synchronously inside click handler so browsers do not block the popup.
    // Empty URL ("") creates a fresh blank window when unopened, or returns an existing named window without wiping it.
    const windowName = isIsolatedEnv ? toPersonaWindowName(targetUser.employeeCode) : "qcheck_impersonate_window";
    const popup = window.open("", windowName, IMPERSONATE_WINDOW_FEATURES);
    let createdBlank = false;
    if (popup) {
      try {
        if (popup.location.href === "about:blank") {
          createdBlank = true;
          renderPopupLoading(popup, targetUser.fullName, targetUser.employeeCode);
        }
      } catch {
        // Focusing an already-open cross-origin subdomain window: skip modifying its document.
      }
    }

    try {
      if (isIsolatedEnv) {
        const res = await fetch("/api/dev/impersonate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ employeeCode: targetUser.employeeCode, mode: "handoff" }),
        });
        const data = (await res.json().catch(() => ({}))) as { handoffToken?: string; error?: string };
        if (!res.ok || !data.handoffToken) {
          if (createdBlank) popup?.close();
          setNotice({ kind: "error", message: data.error || "ไม่สามารถสร้างเซสชันสำหรับหน้าต่างใหม่ได้" });
          return;
        }

        const handoff = buildImpersonateHandoffUrl(window.location.origin, targetUser.employeeCode, data.handoffToken);
        if (popup && !popup.closed) {
          try {
            popup.location.replace(handoff.url);
          } catch {
            popup.location.href = handoff.url;
          }
          popup.focus();
          setOpenedCodes((prev) => (prev.includes(targetUser.employeeCode) ? prev : [...prev, targetUser.employeeCode]));
          setNotice({
            kind: "success",
            message: `เปิดหน้าต่างใหม่แยก Session สำหรับ ${targetUser.fullName} (${targetUser.employeeCode}) แล้ว — หน้าต่างนี้ยังคงเป็น ${currentUser?.fullName ?? currentCode}`,
          });
        } else {
          setNotice({
            kind: "blocked",
            message: `เบราว์เซอร์บล็อกหน้าต่างป๊อปอัปสำหรับ ${targetUser.fullName} (${targetUser.employeeCode}) กรุณากดปุ่มด้านล่างเพื่อเปิดด้วยตนเอง (ลิงก์ใช้ได้ครั้งเดียวภายใน 60 วินาที)`,
            href: handoff.url,
            label: `เปิดหน้าต่าง ${targetUser.fullName}`,
          });
        }
        return;
      }

      // Non-localhost fallback (LAN IP / HTTPS / Production): switch session cookie and open a new window.
      const res = await fetch("/api/dev/impersonate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ employeeCode: targetUser.employeeCode, mode: "current" }),
      });
      if (!res.ok) {
        if (createdBlank) popup?.close();
        setNotice({ kind: "error", message: "ไม่สามารถสลับบัญชีเพื่อเปิดหน้าต่างใหม่ได้" });
        return;
      }

      if (popup && !popup.closed) {
        popup.location.replace("/home");
        popup.focus();
        // Keep current window aligned with the shared cookie so background polling stays consistent.
        window.location.reload();
      } else {
        setCurrentCode(targetUser.employeeCode);
        setServerImpersonating(targetUser.employeeCode.toLowerCase() !== "dev");
        setNotice({
          kind: "blocked",
          message: `สลับเป็น ${targetUser.fullName} (${targetUser.employeeCode}) แล้ว แต่เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณากดเปิดด้วยตนเอง`,
          href: "/home",
          label: `เปิดหน้าหลักในฐานะ ${targetUser.fullName}`,
        });
      }
    } catch (e) {
      if (createdBlank) popup?.close();
      console.error("Failed to open impersonated window", e);
      setNotice({ kind: "error", message: "เชื่อมต่อไม่สำเร็จ ไม่สามารถเปิดหน้าต่างสวมบทบาทได้" });
    } finally {
      setSwitching(null);
    }
  }

  async function handleCopyIncognitoLink(targetUser: ImpersonateUser) {
    if (!targetUser.employeeCode) return;
    setCopying(targetUser.employeeCode);
    setNotice(null);
    try {
      const res = await fetch("/api/dev/impersonate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ employeeCode: targetUser.employeeCode, mode: "handoff" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        handoffToken?: string;
        expiresInSeconds?: number;
        error?: string;
      };
      if (!res.ok || !data.handoffToken) {
        setNotice({ kind: "error", message: data.error || "ไม่สามารถสร้างลิงก์สำหรับ Incognito ได้" });
        return;
      }

      const handoff = buildImpersonateHandoffUrl(window.location.origin, targetUser.employeeCode, data.handoffToken);
      const ttl = data.expiresInSeconds ?? 60;
      const copied = await copyText(handoff.url);
      if (copied) {
        setNotice({
          kind: "success",
          message: `คัดลอกลิงก์ใช้ครั้งเดียวสำหรับ ${targetUser.fullName} (${targetUser.employeeCode}) แล้ว — เปิดหน้าต่าง Incognito/Private แล้ววางลิงก์ภายใน ${ttl} วินาที (หน้าต่างหลักยังคงเป็นบัญชีเดิม)`,
        });
      } else {
        setNotice({
          kind: "copy-fallback",
          message: `คัดลอกอัตโนมัติไม่ได้ กรุณาคัดลอกลิงก์ด้านล่างไปวางในหน้าต่าง Incognito/Private ภายใน ${ttl} วินาที`,
          href: handoff.url,
        });
      }
    } catch (e) {
      console.error("Failed to mint incognito handoff link", e);
      setNotice({ kind: "error", message: "เชื่อมต่อไม่สำเร็จ ไม่สามารถสร้างลิงก์สำหรับ Incognito ได้" });
    } finally {
      setCopying(null);
    }
  }

  return (
    <section aria-labelledby="dev-persona-heading" className="space-y-4 rounded-panel border-2 border-amber-500/40 bg-carbon-800/90 p-5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="dev-persona-heading" className="text-lg font-semibold text-ti-50">
                Dev สวมบทบาท
              </h2>
              <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                โหมดพัฒนา (Dev Only)
              </span>
              {isIsolatedEnv && (
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  แยก Session อิสระต่อหน้าต่าง
                </span>
              )}
            </div>
            <p className="text-xs text-ti-400">
              {isIsolatedEnv
                ? "เปิดหน้าต่างใหม่แยก Session อิสระ — ทดสอบหลายบทบาทพร้อมกันได้"
                : "เปิดหน้าต่างใหม่ (บน IP/Domain จริงใช้ปุ่ม Incognito เพื่อแยก Session)"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isIsolatedPopup && (
            <button
              type="button"
              onClick={() => window.close()}
              className="rounded-lg border border-carbon-600 bg-carbon-900 hover:bg-carbon-700 px-3 py-1.5 text-xs font-semibold text-ti-200 transition-colors"
            >
              ปิดหน้าต่างนี้
            </button>
          )}
          {isImpersonating && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSwitchCurrentWindow("dev")}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-carbon-950 hover:bg-amber-400 active:scale-95 transition-all shadow-sm disabled:opacity-50"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
                <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
                <path d="M8 16H3v5" />
              </svg>
              <span>กลับเป็นบัญชี dev gundam</span>
            </button>
          )}
        </div>
      </div>

      {/* Active User Callout */}
      <div className={`rounded-xl border p-3.5 ${
        isImpersonating
          ? "border-amber-500/60 bg-amber-950/30 text-amber-200"
          : "border-carbon-700 bg-carbon-900/60 text-ti-200"
      }`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-ti-400">บัญชีปัจจุบันในหน้าต่างนี้:</span>
            {isIsolatedPopup && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                {window.location.hostname}
              </span>
            )}
          </div>
          <span className="font-mono text-[11px] text-ti-400">รหัสพนักงาน: {currentUser?.employeeCode ?? currentCode}</span>
        </div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="text-base font-semibold text-ti-50">
            {currentUser?.fullName ?? currentCode}
          </span>
          <span className="text-xs text-ti-300">({currentUser?.role ?? "ไม่ระบุบทบาท"})</span>
        </div>
      </div>

      {/* Feedback Notice */}
      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`flex flex-col gap-2 rounded-xl border p-3 text-xs ${
            notice.kind === "error"
              ? "border-rose-500/50 bg-rose-950/30 text-rose-200"
              : notice.kind === "success"
                ? "border-emerald-500/40 bg-emerald-950/25 text-emerald-200"
                : "border-amber-500/50 bg-amber-950/30 text-amber-200"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <p className="leading-relaxed">{notice.message}</p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="ปิดการแจ้งเตือน"
              className="shrink-0 rounded px-1.5 py-0.5 text-ti-400 hover:bg-carbon-700/60 hover:text-ti-100"
            >
              ×
            </button>
          </div>
          {notice.kind === "blocked" && (
            <div>
              <a
                href={notice.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setNotice(null)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-carbon-950 hover:bg-amber-400"
              >
                <span>{notice.label}</span>
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          )}
          {notice.kind === "copy-fallback" && (
            <input
              type="text"
              readOnly
              value={notice.href}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border border-carbon-600 bg-carbon-900 px-2.5 py-1.5 font-mono text-[11px] text-ti-100 focus:border-amber-400 focus:outline-none"
            />
          )}
        </div>
      )}

      {/* User Selection Grid */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ti-400">
          เลือกสวมบทบาทเป็นผู้ใช้อื่น (เปิดหน้าต่าง Browser ใหม่):
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {users.map((u) => {
            const isCurrent = u.employeeCode.toLowerCase() === currentCode.toLowerCase();
            const isSwitchingThis = switching === u.employeeCode;
            const isCopyingThis = copying === u.employeeCode;
            const wasOpened = openedCodes.includes(u.employeeCode);

            return (
              <div
                key={u.id}
                className={`relative flex items-center justify-between gap-2 rounded-xl border p-3 transition-all ${
                  isCurrent
                    ? "border-amber-400/80 bg-amber-500/15 ring-1 ring-amber-400/50"
                    : wasOpened
                      ? "border-emerald-500/40 bg-carbon-900/70 hover:border-emerald-400/60"
                      : "border-carbon-700 bg-carbon-900/50 hover:border-carbon-600 hover:bg-carbon-900"
                }`}
              >
                <div className="min-w-0 pr-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-ti-50">{u.fullName}</span>
                    <span className="shrink-0 rounded bg-carbon-800 px-1.5 py-0.5 font-mono text-[10px] text-ti-300">
                      {u.employeeCode}
                    </span>
                    {wasOpened && !isCurrent && (
                      <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        เปิดแล้ว
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ti-400">{u.role}</p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isCurrent ? (
                    <span className="flex items-center gap-1 rounded-md bg-amber-400/20 px-2.5 py-1 text-xs font-semibold text-amber-300">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      กำลังใช้
                    </span>
                  ) : (
                    <>
                      {!isIsolatedEnv && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCopyIncognitoLink(u)}
                          title="คัดลอกลิงก์ใช้ครั้งเดียวสำหรับเปิดแยก Session ในหน้าต่าง Incognito / Private"
                          className="inline-flex items-center gap-1 rounded-md border border-carbon-600 bg-carbon-900 hover:bg-carbon-700 hover:border-amber-500/50 px-2 py-1 text-[11px] font-medium text-ti-300 hover:text-white transition-all disabled:opacity-50"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                          </svg>
                          <span>{isCopyingThis ? "กำลังคัดลอก…" : "Incognito"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleOpenNewWindow(u)}
                        className="inline-flex items-center gap-1 rounded-md border border-carbon-600 bg-carbon-800 hover:bg-carbon-700 hover:border-amber-500/50 px-2.5 py-1 text-xs font-medium text-ti-200 hover:text-white transition-all disabled:opacity-50"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M15 3h6v6" />
                          <path d="M10 14 21 3" />
                          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        </svg>
                        <span>{isSwitchingThis ? "กำลังเปิด…" : "เปิดหน้าต่างใหม่"}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
