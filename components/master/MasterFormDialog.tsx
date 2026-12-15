"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CompressorLoader } from "@/components/feedback/CompressorLoader";
import { useRouter } from "next/navigation";

/** Native modal focus handling keeps the list inert and confines keyboard navigation to the form. */
export function MasterFormDialog({ title, cancelHref, pending, ready, failed, wide, children }: {
  title: string;
  wide?: boolean;
  cancelHref: string;
  pending: boolean;
  ready: boolean;
  failed: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const router = useRouter();

  const [revealed, setRevealed] = useState(false);
  // Keep the mounted form and its draft through background refreshes.
  if (!revealed && ready) setRevealed(true);
  const preparing = !revealed && !failed;

  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    element?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  function close() {
    if (!pending) router.push(cancelHref, { scroll: false });
  }

  return (
    <dialog
      ref={dialog}
      aria-label={preparing ? "กำลังเตรียมข้อมูล" : undefined}
      aria-labelledby={preparing ? undefined : titleId}
      aria-modal="true"
      className={preparing ? "master-form-dialog master-preparing" : wide ? "master-form-dialog master-dialog-wide" : "master-form-dialog"}
      onCancel={(event) => {
        // A file input also emits a bubbling cancel event when its picker is dismissed.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
    >
      {preparing ? (
        <>
          <CompressorLoader inline />
          <button type="button" onClick={close} className="compressor-cancel">ยกเลิก</button>
        </>
      ) : <>
      <header className="master-form-dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" onClick={close} disabled={pending} aria-label="ปิดหน้าต่าง" className="master-form-dialog-close">×</button>
      </header>
      {children}
      </>}
    </dialog>
  );
}
