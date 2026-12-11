/**
 * Live camera capture with automatic watermark overlay for unit walkaround photos.
 * Stamps Model Code, Serial Pump, Angle/Caption, Inspector Name, and Date/Time directly onto JPEG canvas.
 */

export type PhotoWatermarkInfo = {
  modelCode: string;
  serialPump: string;
  angleLabel: string;
  inspectorName: string;
  timestamp?: Date;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Format timestamp in consistent factory display format: DD/MM/YYYY HH:mm (Gregorian / local time).
 */
export function formatWatermarkTimestamp(date: Date): string {
  const dd = pad2(date.getDate());
  const mm = pad2(date.getMonth() + 1);
  const yyyy = date.getFullYear();
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

/**
 * Formats the two watermark lines rendered onto unit walkaround photos.
 */
export function formatPhotoWatermarkLines(info: PhotoWatermarkInfo): [string, string] {
  const model = info.modelCode.trim() || "-";
  const serial = info.serialPump.trim() || "-";
  const angle = info.angleLabel.trim() || "ภาพถ่ายตัวเครื่อง";
  const inspector = info.inspectorName.trim() || "ผู้ตรวจ";
  const timeText = formatWatermarkTimestamp(info.timestamp ?? new Date());

  const line1 = `TRW QA & QC System · ${model} · S/N: ${serial} · ${angle}`;
  const line2 = `ผู้ตรวจ: ${inspector} · ${timeText}`;
  return [line1, line2];
}

/**
 * Estimates byte size of a data URL (or fallback string length for external URLs).
 */
export function estimateDataUrlBytes(uri: string): number {
  const commaIdx = uri.indexOf(",");
  if (uri.startsWith("data:") && commaIdx >= 0) {
    const header = uri.slice(0, commaIdx);
    const body = uri.slice(commaIdx + 1);
    if (header.includes(";base64")) {
      const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
      return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
    }
    return body.length;
  }
  return uri.length;
}

function fitTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "…";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, mid)}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low > 0 ? `${text.slice(0, low)}${ellipsis}` : ellipsis;
}

/**
 * Captures a WYSIWYG cropped frame from a live <video> element and stamps the QCheck watermark bar.
 * Compresses to maxDim (default 1080px) JPEG (quality 0.76, ~90–130 KB/photo).
 */
export function captureWatermarkedPhoto(
  videoEl: HTMLVideoElement,
  info: PhotoWatermarkInfo,
  options?: { maxDim?: number; quality?: number },
): { uri: string; bytes: number; timestamp: string } | null {
  const rawW = videoEl.videoWidth || 1280;
  const rawH = videoEl.videoHeight || 720;

  const rect = videoEl.getBoundingClientRect();
  const containerW = rect.width > 0 ? rect.width : rawW;
  const containerH = rect.height > 0 ? rect.height : rawH;

  const containerRatio = containerW / containerH;
  const videoRatio = rawW / rawH;

  let sx = 0;
  let sy = 0;
  let sw = rawW;
  let sh = rawH;

  if (videoRatio > containerRatio) {
    sw = rawH * containerRatio;
    sx = (rawW - sw) / 2;
  } else {
    sh = rawW / containerRatio;
    sy = (rawH - sh) / 2;
  }

  const maxDim = options?.maxDim ?? 1080;
  const quality = options?.quality ?? 0.76;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, width, height);

  const now = info.timestamp ?? new Date();
  const [line1, line2] = formatPhotoWatermarkLines({ ...info, timestamp: now });

  // Draw responsive bottom watermark banner
  const minSide = Math.min(width, height);
  const fontSize1 = Math.max(13, Math.min(22, Math.round(minSide * 0.032)));
  const fontSize2 = Math.max(12, Math.min(19, Math.round(minSide * 0.027)));
  const padX = Math.max(14, Math.round(width * 0.024));
  const padY = Math.max(10, Math.round(height * 0.016));
  const lineGap = Math.max(5, Math.round(fontSize1 * 0.35));
  const barHeight = padY * 2 + fontSize1 + lineGap + fontSize2;
  const barTop = height - barHeight;

  ctx.save();
  ctx.fillStyle = "rgba(10, 12, 16, 0.72)";
  ctx.fillRect(0, barTop, width, barHeight);

  // Left ember accent strip
  const accentW = Math.max(4, Math.round(width * 0.006));
  ctx.fillStyle = "#f97316";
  ctx.fillRect(0, barTop, accentW, barHeight);

  const textStartX = padX + accentW;
  const maxTextW = Math.max(60, width - textStartX - padX);

  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
  ctx.shadowBlur = 2;

  ctx.font = `700 ${fontSize1}px system-ui, -apple-system, "Noto Sans Thai", sans-serif`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(fitTextToWidth(ctx, line1, maxTextW), textStartX, barTop + padY);

  ctx.font = `500 ${fontSize2}px system-ui, -apple-system, "Noto Sans Thai", sans-serif`;
  ctx.fillStyle = "#fde68a";
  ctx.fillText(fitTextToWidth(ctx, line2, maxTextW), textStartX, barTop + padY + fontSize1 + lineGap);
  ctx.restore();

  const uri = canvas.toDataURL("image/jpeg", quality);
  return {
    uri,
    bytes: estimateDataUrlBytes(uri),
    timestamp: now.toISOString(),
  };
}
