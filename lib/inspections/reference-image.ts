export const REFERENCE_IMAGE_MAX_BYTES = 96 * 1024;
export const REFERENCE_CAPTION_MAX_LENGTH = 240;
export const REFERENCE_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const JPEG_DATA_PREFIX = "data:image/jpeg;base64,";
const MAX_BASE64_LENGTH = Math.ceil(REFERENCE_IMAGE_MAX_BYTES / 3) * 4;

export function isChecklistReferenceImage(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith(JPEG_DATA_PREFIX)) return false;
  const encoded = value.slice(JPEG_DATA_PREFIX.length);
  if (
    encoded.length > MAX_BASE64_LENGTH ||
    encoded.length % 4 !== 0 ||
    !encoded.startsWith("/9j/") ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  ) return false;

  // Check the final JPEG marker without decoding the entire image.
  const ending = atob(encoded.slice(-8));
  return ending.endsWith("\xFF\xD9");
}
