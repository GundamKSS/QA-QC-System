"use client";

import { useId, useState, type ChangeEvent } from "react";
import { ChecklistReferencePhoto } from "@/components/inspections/ChecklistReferencePhoto";
import {
  isChecklistReferenceImage,
  REFERENCE_CAPTION_MAX_LENGTH,
  REFERENCE_IMAGE_MIME_TYPES,
} from "@/lib/inspections/reference-image";

const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const IMAGE_SIZES = [1200, 900, 680, 480];
const JPEG_QUALITIES = [0.82, 0.66, 0.5];

async function prepareReferencePhoto(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const source = new window.Image();
    source.src = url;
    await source.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context || !source.naturalWidth || !source.naturalHeight) throw new Error("image unavailable");

    for (const size of IMAGE_SIZES) {
      const scale = Math.min(1, size / Math.max(source.naturalWidth, source.naturalHeight));
      canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      for (const quality of JPEG_QUALITIES) {
        const data = canvas.toDataURL("image/jpeg", quality);
        if (isChecklistReferenceImage(data)) return data;
      }
    }
    throw new Error("image too large");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ChecklistReferencePhotoEditor({ image, caption, editable, onImage, onCaption, onPending }: {
  image?: string | null;
  caption?: string | null;
  editable: boolean;
  onImage: (image: string | null) => void;
  onCaption: (caption: string) => void;
  onPending: (delta: number) => void;
}) {
  const inputId = useId();
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  async function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!(REFERENCE_IMAGE_MIME_TYPES as readonly string[]).includes(file.type) || file.size > MAX_SOURCE_BYTES) {
      setError("เลือกรูป JPG, PNG หรือ WebP ขนาดไม่เกิน 15 MB");
      return;
    }

    setError(null);
    setPreparing(true);
    onPending(1);
    try {
      onImage(await prepareReferencePhoto(file));
    } catch {
      setError("เปิดหรือย่อรูปนี้ไม่ได้ กรุณาเลือกรูปอื่น");
    } finally {
      setPreparing(false);
      onPending(-1);
    }
  }

  if (!editable && !image) return null;
  return (
    <div className="space-y-2 rounded-control border border-carbon-700 bg-carbon-900/40 p-3">
      <p className="text-xs font-semibold text-ti-100">รูปอ้างอิงประจำขั้นตอน</p>
      {image && <ChecklistReferencePhoto src={image} caption={caption} />}
      {editable && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={inputId} className="cursor-pointer rounded-control border border-carbon-600 px-3 py-2 text-xs text-ti-100 focus-within:outline-2 focus-within:outline-ember-500">
              {preparing ? "กำลังเตรียมรูป…" : image ? "เปลี่ยนรูป" : "แนบรูปอ้างอิง"}
              <input id={inputId} type="file" className="sr-only" accept={REFERENCE_IMAGE_MIME_TYPES.join(",")} disabled={preparing} onChange={selectPhoto} />
            </label>
            {image && <button type="button" disabled={preparing} onClick={() => { onImage(null); setError(null); }}
              className="min-h-9 rounded-control px-2 text-xs text-fail disabled:opacity-50">ลบรูป</button>}
            <span className="text-xs text-ti-400">1 รูป · JPG, PNG, WebP</span>
          </div>
          {image && (
            <label className="block text-xs text-ti-300">
              คำบรรยายรูป (ถ้ามี)
              <input type="text" value={caption ?? ""} maxLength={REFERENCE_CAPTION_MAX_LENGTH} onChange={(event) => onCaption(event.target.value)}
                className="mt-1 min-h-9 w-full rounded-control border border-carbon-600 bg-carbon-900 px-2 text-ti-100" />
            </label>
          )}
          {error && <p role="alert" className="text-xs text-fail">{error}</p>}
        </>
      )}
    </div>
  );
}
