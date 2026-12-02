import crypto from "node:crypto";

export const PASSWORD_RESET_MIGRATION = "db/035_password_reset.sql";
export const TEMP_PASSWORD_TTL_MINUTES = 15;
export const RESET_COOLDOWN_SECONDS = 60;
export const RESET_MAX_PER_HOUR = 5;
export const MAX_VERIFY_ATTEMPTS = 5;
export const MIN_NEW_PASSWORD_LENGTH = 8;
export const MAX_NEW_PASSWORD_LENGTH = 128;

// Unambiguous uppercase alphanumeric alphabet (excludes 0/O, 1/I/L).
const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TEMP_RAW_LENGTH = 8;

export function normalizeTempPassword(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function generateTempPassword(): string {
  let raw = "";
  while (raw.length < TEMP_RAW_LENGTH) {
    const bytes = crypto.randomBytes(16);
    for (const byte of bytes) {
      // 32 divides 256 evenly, so byte % 32 is uniform without modulo bias.
      raw += TEMP_ALPHABET[byte % TEMP_ALPHABET.length];
      if (raw.length === TEMP_RAW_LENGTH) break;
    }
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function hashTempPassword(code: string): string {
  const normalized = normalizeTempPassword(code);
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(normalized, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyTempPassword(code: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const normalized = normalizeTempPassword(code);
  if (!normalized) return false;

  try {
    const actual = crypto.scryptSync(normalized, salt, 32);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validateNewPassword(
  newPassword: unknown,
  confirmPassword: unknown,
): string | null {
  if (typeof newPassword !== "string" || typeof confirmPassword !== "string") {
    return "กรุณากรอกรหัสผ่านใหม่และยืนยันรหัสผ่าน";
  }
  if (newPassword.length < MIN_NEW_PASSWORD_LENGTH) {
    return `รหัสผ่านใหม่ต้องมีอย่างน้อย ${MIN_NEW_PASSWORD_LENGTH} ตัวอักษร`;
  }
  if (newPassword.length > MAX_NEW_PASSWORD_LENGTH) {
    return `รหัสผ่านใหม่ต้องไม่เกิน ${MAX_NEW_PASSWORD_LENGTH} ตัวอักษร`;
  }
  if (newPassword !== confirmPassword) {
    return "รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน";
  }
  return null;
}

export function getClientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 64) : null;
}
