"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "./confirm-dialog.css";

export type ConfirmTone = "danger" | "warning" | "default";

export type ConfirmOptions = {
  /** หัวข้อหลักสั้นกระชับ เช่น "ปิดใช้งานรายการนี้?" */
  title: string;
  /** ชื่อรายการหรือรหัสที่จะถูกกระทำ แสดงเป็นป้ายเน้นกันกดผิด */
  subject?: string;
  /** คำอธิบายผลกระทบเพิ่มเติม */
  description?: string;
  /** ข้อความปุ่มยืนยัน (ค่าเริ่มต้น "ยืนยัน") */
  confirmLabel?: string;
  /** ข้อความปุ่มยกเลิก (ค่าเริ่มต้น "ยกเลิก") */
  cancelLabel?: string;
  /** โทนสีตามความเสี่ยง: danger (แดง), warning (ส้ม terracotta), default (เขียวเข้ม) */
  tone?: ConfirmTone;
};

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

const TONE_STYLES: Record<
  ConfirmTone,
  {
    iconWrap: string;
    dot: string;
    confirmBtn: string;
  }
> = {
  danger: {
    iconWrap: "border-fail/25 bg-fail/10 text-fail",
    dot: "bg-fail",
    confirmBtn: "bg-fail text-[#fff9ed] hover:bg-fail/90",
  },
  warning: {
    iconWrap: "border-ember-500/25 bg-ember-500/12 text-ember-500",
    dot: "bg-ember-500",
    confirmBtn: "bg-ember-500 text-[#fff9ed] hover:bg-ember-400",
  },
  default: {
    iconWrap: "border-pass/25 bg-pass/10 text-pass",
    dot: "bg-pass",
    confirmBtn: "bg-pass text-[#fff9ed] hover:bg-pass/90",
  },
};

function ToneIcon({ tone }: { tone: ConfirmTone }) {
  if (tone === "danger") {
    return (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    );
  }
  if (tone === "warning") {
    return (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9.5" />
        <line x1="12" y1="8" x2="12" y2="12.5" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
    );
  }
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="m8.5 12.5 2.4 2.4 4.8-5.2" />
    </svg>
  );
}

/**
 * App-wide themed confirm dialog (Style A: Centered Editorial Card).
 * Uses native top-layer `<dialog>` so it always renders cleanly above page containers and forms.
 */
export function ConfirmDialogProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  const settle = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    resolve?.(result);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setRequest(options);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (resolverRef.current) {
        resolverRef.current(false);
        resolverRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const element = dialogRef.current;
    if (!request || !element) return;

    const previousOverflow = document.body.style.overflow;
    if (!element.open) {
      element.showModal();
    }
    document.body.style.overflow = "hidden";

    // Default focus on Cancel for risky actions so accidental Enter doesn't confirm.
    const tone = request.tone ?? "default";
    if (tone === "danger" || tone === "warning") {
      cancelBtnRef.current?.focus();
    } else {
      confirmBtnRef.current?.focus();
    }

    return () => {
      if (element.open) element.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [request]);

  const tone: ConfirmTone = request?.tone ?? "default";
  const styles = TONE_STYLES[tone];

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <dialog
          ref={dialogRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={request.description ? descId : undefined}
          className="confirm-dialog"
          onCancel={(event) => {
            event.preventDefault();
            settle(false);
          }}
          onClick={(event) => {
            if (event.target === dialogRef.current) settle(false);
          }}
        >
          <div className="flex items-start gap-4 p-6">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border ${styles.iconWrap}`}
            >
              <ToneIcon tone={tone} />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
              <h2
                id={titleId}
                className="text-[17px] font-semibold leading-snug text-ti-50"
              >
                {request.title}
              </h2>

              {request.subject && (
                <div className="inline-flex max-w-full items-center gap-2 rounded-control border border-carbon-700/80 bg-carbon-850 px-2.5 py-1 text-sm font-medium text-ti-100">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${styles.dot}`}
                    aria-hidden="true"
                  />
                  <span className="break-words">{request.subject}</span>
                </div>
              )}

              {request.description && (
                <p
                  id={descId}
                  className="text-sm leading-relaxed text-ti-300"
                >
                  {request.description}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-carbon-700/70 bg-carbon-850/75 px-6 py-4 sm:flex-row sm:justify-end">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={() => settle(false)}
              className="confirm-dialog-btn inline-flex min-h-11 items-center justify-center rounded-control border border-carbon-600/60 bg-carbon-800 px-4 text-sm font-medium text-ti-200 transition-colors hover:border-carbon-600 hover:bg-carbon-900/60 hover:text-ti-50 cursor-pointer"
            >
              {request.cancelLabel ?? "ยกเลิก"}
            </button>
            <button
              ref={confirmBtnRef}
              type="button"
              onClick={() => settle(true)}
              className={`confirm-dialog-btn inline-flex min-h-11 items-center justify-center rounded-control px-5 text-sm font-semibold shadow-xs transition-colors cursor-pointer ${styles.confirmBtn}`}
            >
              {request.confirmLabel ?? "ยืนยัน"}
            </button>
          </div>
        </dialog>
      )}
    </ConfirmContext.Provider>
  );
}

/**
 * Opens the themed QCheck confirm dialog and resolves `true` if confirmed or `false` if cancelled.
 * Falls back safely to `window.confirm` if called outside `ConfirmDialogProvider`.
 */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  return useCallback<ConfirmFn>(
    (options) => {
      if (ctx) return ctx(options);
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        const parts = [
          options.subject ? `${options.title} (${options.subject})` : options.title,
          options.description,
        ].filter(Boolean);
        return Promise.resolve(window.confirm(parts.join("\n")));
      }
      return Promise.resolve(false);
    },
    [ctx],
  );
}
