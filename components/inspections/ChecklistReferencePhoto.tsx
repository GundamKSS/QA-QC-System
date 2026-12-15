"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";

export function ChecklistReferencePhoto({ src, caption, fullWidth = false }: {
  src: string;
  caption?: string | null;
  fullWidth?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const labelId = useId();
  const [zoomed, setZoomed] = useState(false);
  const alt = caption || "รูปอ้างอิงของขั้นตอน";

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialogRef.current?.showModal()}
        className={fullWidth
          ? "group block w-full cursor-zoom-in overflow-hidden rounded-xl border border-carbon-700/70 bg-carbon-800 text-left shadow-sm hover:border-ember-500"
          : "flex w-full items-center gap-3 rounded-control border border-carbon-700 bg-carbon-900 p-2 text-left hover:border-ember-500"}
      >
        <span className={fullWidth
          ? "relative block h-36 bg-carbon-900 sm:h-44"
          : "relative block h-14 w-[72px] shrink-0 overflow-hidden rounded"}>
          <Image unoptimized loading="lazy" src={src} alt="" fill sizes={fullWidth ? undefined : "72px"} className="object-contain" />
        </span>
        <span className={fullWidth
          ? "box-content flex min-h-10 min-w-0 items-center justify-between gap-3 border-t border-carbon-700/60 px-3 text-xs text-ti-200"
          : "min-w-0 text-xs text-ti-200"}>
          {fullWidth && caption && <span className="min-w-0 truncate">{caption}</span>}
          <span className={fullWidth ? "ml-auto shrink-0 font-semibold text-ti-100 group-hover:text-ember-400" : "block font-semibold text-ti-100"}>
            ขยายรูปอ้างอิง
          </span>
          {!fullWidth && caption && <span className="block break-words">{caption}</span>}
        </span>
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={labelId}
        onClose={() => setZoomed(false)}
        onCancel={(event) => event.stopPropagation()}
        className="app-theme-sand fixed inset-0 m-auto max-h-[92dvh] w-[min(94vw,60rem)] max-w-none overflow-hidden rounded-panel border border-carbon-700 bg-carbon-800 p-0 text-ti-50 shadow-xl backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between gap-2 border-b border-carbon-700 p-3">
          <h2 id={labelId} className="text-sm font-semibold">รูปอ้างอิง</h2>
          <button type="button" className="size-10 rounded-control border border-carbon-700" aria-label="ปิดรูปอ้างอิง" onClick={() => dialogRef.current?.close()}>✕</button>
        </div>
        <div className="max-h-[67dvh] overflow-auto bg-carbon-900">
          <button
            type="button"
            onClick={() => setZoomed(!zoomed)}
            aria-label={zoomed ? "ย่อรูปอ้างอิง" : "ซูมรูปอ้างอิง"}
            aria-pressed={zoomed}
            className={zoomed ? "block w-[200%] cursor-zoom-out" : "block w-full cursor-zoom-in"}
          >
            <Image unoptimized loading="lazy" src={src} alt={alt} width={1200} height={1200}
              className={`mx-auto block h-auto w-full object-contain ${zoomed ? "" : "max-h-[67dvh]"}`} />
          </button>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-carbon-700 px-3 py-2">
          <p className="min-w-0 break-words text-xs text-ti-300">{caption}</p>
          <button type="button" onClick={() => setZoomed(!zoomed)} aria-pressed={zoomed}
            className="min-h-10 shrink-0 rounded-control border border-carbon-600 px-3 text-xs font-semibold">
            {zoomed ? "ย่อให้พอดี" : "ซูม 2 เท่า"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
