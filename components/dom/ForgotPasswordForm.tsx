"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { publishAuthStage } from "@/lib/auth-stage";
import { authPolicy } from "@/lib/config/auth";
import { forgotPasswordCopy as copy, loginCopy } from "@/lib/config/experience";
import { useOnline } from "@/lib/hooks/useBrowserState";

type Step = "request" | "reset" | "done";

const inputClass =
  "block h-[52px] w-full rounded-control border border-ti-600 bg-carbon-700 px-4 text-base text-ti-50 " +
  "placeholder:text-ti-400 transition-[border-color,box-shadow] duration-200 " +
  "focus:border-ember-500 focus:ring-3 focus:ring-ember-500/25 focus:outline-hidden";

export function ForgotPasswordForm() {
  const ids = useId();
  const online = useOnline();
  const [step, setStep] = useState<Step>("request");
  const [identifier, setIdentifier] = useState("");
  const [tempPassword, setTempPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [infoMessage, setInfoMessage] = useState("");
  const [error, setError] = useState("");
  const [showHrContact, setShowHrContact] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [focused, setFocused] = useState(false);
  const [eventAt, setEventAt] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const stagePhase = !online
    ? "offline"
    : isLoading
      ? "submitting"
      : step === "done"
        ? "success"
        : error
          ? "error"
          : focused
            ? "focus"
            : "idle";

  useEffect(() => {
    publishAuthStage(stagePhase, eventAt, false, false, focused, false);
  }, [stagePhase, eventAt, focused]);

  useEffect(() => () => publishAuthStage("idle"), []);

  async function requestTempPassword(event?: FormEvent) {
    if (event) event.preventDefault();
    if (!navigator.onLine) {
      setError(loginCopy.offline);
      setEventAt(Date.now());
      return;
    }

    const trimmed = identifier.trim();
    if (!trimmed) {
      setError("กรุณากรอกรหัสพนักงาน (Username) หรืออีเมลบริษัท");
      setEventAt(Date.now());
      return;
    }

    setError("");
    setShowHrContact(false);
    setIsLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        retryAfterSeconds?: number;
        contactHr?: boolean;
        cooldownSeconds?: number;
      };

      if (!res.ok) {
        if (typeof data.retryAfterSeconds === "number" && data.retryAfterSeconds > 0) {
          setCooldown(data.retryAfterSeconds);
        }
        setShowHrContact(Boolean(data.contactHr));
        setError(data.message || "ไม่สามารถส่งรหัสผ่านชั่วคราวได้");
        setEventAt(Date.now());
        return;
      }

      setInfoMessage(
        data.message ||
          "หากข้อมูลตรงกับบัญชีที่มีอีเมลในระบบ เราได้ส่งรหัสผ่านชั่วคราวไปยังอีเมลบริษัทของคุณแล้ว (มีอายุ 15 นาที)",
      );
      setCooldown(typeof data.cooldownSeconds === "number" ? data.cooldownSeconds : 60);
      setStep("reset");
      setEventAt(Date.now());
    } catch {
      setError(loginCopy.unexpected);
      setEventAt(Date.now());
    } finally {
      setIsLoading(false);
    }
  }

  async function handleResetPassword(event: FormEvent) {
    event.preventDefault();
    if (!navigator.onLine) {
      setError(loginCopy.offline);
      setEventAt(Date.now());
      return;
    }

    setError("");
    setShowHrContact(false);

    if (!identifier.trim()) {
      setError("กรุณากรอกรหัสพนักงาน (Username) หรืออีเมลบริษัท");
      setEventAt(Date.now());
      return;
    }
    if (!tempPassword.trim()) {
      setError("กรุณากรอกรหัสผ่านชั่วคราวที่ได้รับทางอีเมล");
      setEventAt(Date.now());
      return;
    }
    if (newPassword.length < 8) {
      setError("รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร");
      setEventAt(Date.now());
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน");
      setEventAt(Date.now());
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          tempPassword: tempPassword.trim(),
          newPassword,
          confirmPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };

      if (!res.ok) {
        setError(data.message || "ไม่สามารถตั้งรหัสผ่านใหม่ได้");
        setEventAt(Date.now());
        return;
      }

      setInfoMessage(
        data.message || "ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว คุณสามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที",
      );
      setTempPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setStep("done");
      setEventAt(Date.now());
    } catch {
      setError(loginCopy.unexpected);
      setEventAt(Date.now());
    } finally {
      setIsLoading(false);
    }
  }

  const passwordsMismatch = Boolean(confirmPassword && newPassword !== confirmPassword);

  if (step === "done") {
    return (
      <div className="mt-6 flex flex-col items-center text-center">
        <div className="mb-4 grid size-14 place-items-center rounded-2xl border border-pass/40 bg-pass/10 text-pass">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
            <path d="m9 11 3 3L22 4" />
          </svg>
        </div>
        <h2 className="text-xl font-medium text-ti-50">{copy.doneTitle}</h2>
        <p className="mt-2 text-sm leading-relaxed text-ti-300">{infoMessage}</p>
        <Link
          href={authPolicy.loginPath}
          className="mt-7 flex h-[52px] w-full items-center justify-center rounded-control bg-ember-500 text-base font-semibold text-carbon-900 transition-colors duration-200 hover:bg-ember-400 active:bg-ember-600"
        >
          {copy.goToLogin}
        </Link>
      </div>
    );
  }

  return (
    <div
      className="mt-6"
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
    >
      <div className="mb-6">
        <h1 id="forgot-title" className="text-[26px] font-light leading-[1.3] text-ti-50 sm:text-[30px]">
          {step === "request" ? copy.requestTitle : copy.resetTitle}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ti-400">
          {step === "request" ? copy.requestLead : copy.resetLead}
        </p>
      </div>

      {!online && (
        <p role="status" className="mb-5 flex items-center gap-2 rounded-control border border-carbon-600 bg-carbon-900/60 px-4 py-3 text-sm text-ti-200">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-ti-500" />
          <span>{loginCopy.offline}</span>
        </p>
      )}

      {step === "request" ? (
        <form onSubmit={requestTempPassword} className="space-y-5">
          <div>
            <label htmlFor={`${ids}-identifier`} className="mb-2 block text-sm text-ti-400">
              {copy.identifierLabel}
            </label>
            <input
              id={`${ids}-identifier`}
              name="identifier"
              type="text"
              required
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={255}
              placeholder={copy.identifierPlaceholder}
              value={identifier}
              onChange={(event) => setIdentifier(event.currentTarget.value)}
              className={inputClass}
            />
          </div>

          {error && <ErrorAlert message={error} showHrContact={showHrContact} />}

          <button
            type="submit"
            disabled={isLoading || cooldown > 0 || !online}
            aria-busy={isLoading || undefined}
            className="flex h-[52px] w-full items-center justify-center gap-3 rounded-control bg-ember-500 text-base font-semibold text-carbon-900 transition-colors duration-200 hover:bg-ember-400 active:bg-ember-600 disabled:cursor-not-allowed disabled:bg-carbon-600 disabled:text-ti-400"
          >
            {isLoading ? (
              <>
                <Spinner />
                {copy.sendingTempButton}
              </>
            ) : cooldown > 0 ? (
              copy.cooldownButton(cooldown)
            ) : (
              copy.sendTempButton
            )}
          </button>

          <div className="flex flex-col items-center gap-3 pt-1 text-center text-sm">
            <button
              type="button"
              onClick={() => {
                setError("");
                setShowHrContact(false);
                setInfoMessage("");
                setStep("reset");
              }}
              className="text-ember-400 transition-colors hover:text-ember-300 hover:underline"
            >
              {copy.hasCodeLink}
            </button>
            <Link
              href={authPolicy.loginPath}
              className="text-ti-400 transition-colors hover:text-ti-100"
            >
              ← {copy.backToLogin}
            </Link>
          </div>
        </form>
      ) : (
        <form onSubmit={handleResetPassword} className="space-y-4">
          {infoMessage && (
            <div className="rounded-control border border-pass/35 bg-pass/10 px-4 py-3 text-xs leading-relaxed text-ti-100">
              <p className="font-medium text-pass">{infoMessage}</p>
              <p className="mt-1.5 text-ti-300">
                หากไม่พบอีเมลใน 1–2 นาที กรุณาตรวจสอบโฟลเดอร์ Junk หรือ{" "}
                <a
                  href={copy.hrLineUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-ember-400 underline hover:text-ember-300"
                >
                  {copy.contactHrLine}
                </a>{" "}
                เพื่อตรวจสอบอีเมลในระบบ BC365
              </p>
            </div>
          )}

          <div>
            <label htmlFor={`${ids}-verify-identifier`} className="mb-1.5 block text-sm text-ti-400">
              {copy.identifierLabel}
            </label>
            <input
              id={`${ids}-verify-identifier`}
              name="identifier"
              type="text"
              required
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={255}
              placeholder={copy.identifierPlaceholder}
              value={identifier}
              onChange={(event) => setIdentifier(event.currentTarget.value)}
              className={inputClass}
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor={`${ids}-temp`} className="block text-sm text-ti-400">
                {copy.tempPasswordLabel}
              </label>
              <button
                type="button"
                disabled={isLoading || cooldown > 0 || !online}
                onClick={() => void requestTempPassword()}
                className="text-xs font-medium text-ember-400 transition-colors hover:text-ember-300 hover:underline disabled:cursor-not-allowed disabled:text-ti-500 disabled:no-underline"
              >
                {cooldown > 0 ? copy.cooldownShort(cooldown) : copy.resendButton}
              </button>
            </div>
            <input
              id={`${ids}-temp`}
              name="tempPassword"
              type="text"
              required
              autoComplete="one-time-code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              maxLength={64}
              placeholder={copy.tempPasswordPlaceholder}
              value={tempPassword}
              onChange={(event) => setTempPassword(event.currentTarget.value.toUpperCase())}
              className={`${inputClass} font-mono tracking-[0.14em] placeholder:font-sans placeholder:tracking-normal`}
            />
          </div>

          <div>
            <label htmlFor={`${ids}-new-password`} className="mb-1.5 block text-sm text-ti-400">
              {copy.newPasswordLabel}
            </label>
            <div className="relative">
              <input
                id={`${ids}-new-password`}
                name="newPassword"
                type={showNewPassword ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={copy.newPasswordPlaceholder}
                value={newPassword}
                onChange={(event) => setNewPassword(event.currentTarget.value)}
                className={`${inputClass} pr-14`}
              />
              <button
                type="button"
                aria-label={showNewPassword ? loginCopy.hidePassword : loginCopy.showPassword}
                aria-pressed={showNewPassword}
                aria-controls={`${ids}-new-password`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setShowNewPassword((visible) => !visible)}
                className="absolute inset-y-0 right-1 my-auto grid size-11 place-items-center rounded-inset text-ti-400 transition-colors hover:text-ti-50 aria-pressed:text-ember-400"
              >
                <EyeIcon open={showNewPassword} />
              </button>
            </div>
          </div>

          <div>
            <label htmlFor={`${ids}-confirm-password`} className="mb-1.5 block text-sm text-ti-400">
              {copy.confirmPasswordLabel}
            </label>
            <div className="relative">
              <input
                id={`${ids}-confirm-password`}
                name="confirmPassword"
                type={showConfirmPassword ? "text" : "password"}
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={copy.confirmPasswordPlaceholder}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                aria-invalid={passwordsMismatch ? true : undefined}
                className={`${inputClass} pr-14 aria-[invalid=true]:not-focus:border-fail`}
              />
              <button
                type="button"
                aria-label={showConfirmPassword ? loginCopy.hidePassword : loginCopy.showPassword}
                aria-pressed={showConfirmPassword}
                aria-controls={`${ids}-confirm-password`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setShowConfirmPassword((visible) => !visible)}
                className="absolute inset-y-0 right-1 my-auto grid size-11 place-items-center rounded-inset text-ti-400 transition-colors hover:text-ti-50 aria-pressed:text-ember-400"
              >
                <EyeIcon open={showConfirmPassword} />
              </button>
            </div>
            {passwordsMismatch && (
              <p className="mt-1.5 text-xs text-fail">{copy.passwordsMismatch}</p>
            )}
          </div>

          {error && <ErrorAlert message={error} showHrContact={showHrContact} />}

          <button
            type="submit"
            disabled={isLoading || passwordsMismatch || !online}
            aria-busy={isLoading || undefined}
            className="mt-2 flex h-[52px] w-full items-center justify-center gap-3 rounded-control bg-ember-500 text-base font-semibold text-carbon-900 transition-colors duration-200 hover:bg-ember-400 active:bg-ember-600 disabled:cursor-not-allowed disabled:bg-carbon-600 disabled:text-ti-400"
          >
            {isLoading ? (
              <>
                <Spinner />
                {copy.savingNewPasswordButton}
              </>
            ) : (
              copy.saveNewPasswordButton
            )}
          </button>

          <div className="flex items-center justify-between pt-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setError("");
                setShowHrContact(false);
                setStep("request");
              }}
              className="text-ti-400 transition-colors hover:text-ti-100"
            >
              {copy.backToRequest}
            </button>
            <Link
              href={authPolicy.loginPath}
              className="font-medium text-ember-400 transition-colors hover:text-ember-300 hover:underline"
            >
              {copy.backToLogin}
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}

function ErrorAlert({ message, showHrContact }: { message: string; showHrContact: boolean }) {
  return (
    <div
      role="alert"
      className="flex gap-3 rounded-control border border-fail/40 bg-fail/10 px-4 py-3 text-sm text-ti-50"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-fail">
        <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 5.75v5.5M10 13.75v.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
      <div className="min-w-0 flex-1">
        <p className="leading-relaxed">{message}</p>
        {showHrContact && (
          <a
            href={copy.hrLineUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#06C755] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#05b34c]"
          >
            {copy.contactHrLine}
            <svg viewBox="0 0 20 20" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 4h5v5M16 4l-7 7M8 5H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3" />
            </svg>
          </a>
        )}
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-4 rounded-full border-2 border-carbon-900/30 border-t-carbon-900 motion-safe:animate-spin"
    />
  );
}

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="2.75" />
      {!open && <path d="M4 4l16 16" strokeLinecap="round" />}
    </svg>
  );
}
