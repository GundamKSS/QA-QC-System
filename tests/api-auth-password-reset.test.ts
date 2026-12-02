import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateTempPassword,
  hashTempPassword,
  normalizeTempPassword,
  validateNewPassword,
  verifyTempPassword,
} from "@/lib/auth/password-reset";

const mocks = vi.hoisted(() => ({
  dbConfigured: vi.fn(),
  isMailerConfigured: vi.fn(),
  sendGraphMail: vi.fn(),
  passwordResetTableReady: vi.fn(),
  lookupDataCenterEmployee: vi.fn(),
  getPasswordResetRateLimit: vi.fn(),
  createPasswordResetRecord: vi.fn(),
  deletePasswordResetRecord: vi.fn(),
  consumePasswordResetAndUpdatePassword: vi.fn(),
}));

vi.mock("@/lib/db/config", () => ({ dbConfigured: mocks.dbConfigured }));
vi.mock("@/lib/auth/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/mailer")>()),
  isMailerConfigured: mocks.isMailerConfigured,
  sendGraphMail: mocks.sendGraphMail,
}));
vi.mock("@/lib/db/password-reset", () => ({
  passwordResetTableReady: mocks.passwordResetTableReady,
  lookupDataCenterEmployee: mocks.lookupDataCenterEmployee,
  getPasswordResetRateLimit: mocks.getPasswordResetRateLimit,
  createPasswordResetRecord: mocks.createPasswordResetRecord,
  deletePasswordResetRecord: mocks.deletePasswordResetRecord,
  consumePasswordResetAndUpdatePassword: mocks.consumePasswordResetAndUpdatePassword,
}));

import { POST as forgotPost } from "@/app/api/auth/forgot-password/route";
import { POST as resetPost } from "@/app/api/auth/reset-password/route";

const sampleEmployee = {
  no: "TRW1001",
  firstName: "Somchai",
  lastName: "Jaidee",
  email: "somchai@tirawatgroup.com",
  displayName: "Somchai Jaidee",
};

const postForgot = (body: unknown, headers: Record<string, string> = {}) =>
  forgotPost(
    new Request("http://localhost:3000/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
      body: JSON.stringify(body),
    }),
  );

const postReset = (body: unknown, headers: Record<string, string> = {}) =>
  resetPost(
    new Request("http://localhost:3000/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("password reset helpers", () => {
  it("generates unambiguous codes, hashes with scrypt, and verifies normalized inputs", () => {
    const code = generateTempPassword();
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);

    const hash = hashTempPassword(code);
    expect(hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(hash).not.toContain(code);

    expect(verifyTempPassword(code, hash)).toBe(true);
    expect(verifyTempPassword(code.toLowerCase().replace("-", " "), hash)).toBe(true);
    expect(normalizeTempPassword(" ab12 - cd34 ")).toBe("AB12CD34");
    expect(verifyTempPassword("WRONG-CODE", hash)).toBe(false);
    expect(verifyTempPassword(code, "invalid-hash")).toBe(false);
  });

  it("validates new password length and confirmation match", () => {
    expect(validateNewPassword("short", "short")).toBeTruthy();
    expect(validateNewPassword("ValidPass1", "ValidPass2")).toBeTruthy();
    expect(validateNewPassword("a".repeat(129), "a".repeat(129))).toBeTruthy();
    expect(validateNewPassword("ValidPass123", "ValidPass123")).toBeNull();
  });
});

describe("POST /api/auth/forgot-password & /api/auth/reset-password", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.dbConfigured.mockReturnValue(true);
    mocks.isMailerConfigured.mockReturnValue(true);
    mocks.sendGraphMail.mockResolvedValue(undefined);
    mocks.passwordResetTableReady.mockResolvedValue(true);
    mocks.lookupDataCenterEmployee.mockResolvedValue(sampleEmployee);
    mocks.getPasswordResetRateLimit.mockResolvedValue({ recentCount: 0, secondsSinceLast: null });
    mocks.createPasswordResetRecord.mockResolvedValue(42);
    mocks.deletePasswordResetRecord.mockResolvedValue(undefined);
    mocks.consumePasswordResetAndUpdatePassword.mockResolvedValue({ kind: "ok" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects cross-origin requests with 403", async () => {
    const res1 = await postForgot({ identifier: "TRW1001" }, { "sec-fetch-site": "cross-site" });
    expect(res1.status).toBe(403);
    const res2 = await postReset(
      { identifier: "TRW1001", tempPassword: "ABCD-EFGH", newPassword: "Password123", confirmPassword: "Password123" },
      { "sec-fetch-site": "cross-site" },
    );
    expect(res2.status).toBe(403);
  });

  it("returns 503 when mailer or DB or table is not ready", async () => {
    mocks.isMailerConfigured.mockReturnValue(false);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await postForgot({ identifier: "TRW1001" })).status).toBe(503);
    errSpy.mockRestore();

    mocks.isMailerConfigured.mockReturnValue(true);
    mocks.dbConfigured.mockReturnValue(false);
    expect((await postForgot({ identifier: "TRW1001" })).status).toBe(503);

    mocks.dbConfigured.mockReturnValue(true);
    mocks.passwordResetTableReady.mockResolvedValue(false);
    expect((await postForgot({ identifier: "TRW1001" })).status).toBe(503);
  });

  it("validates identifier and rejects field PIN codes with a clear message", async () => {
    expect((await postForgot({ identifier: "  " })).status).toBe(422);
    expect((await postForgot({ identifier: "x".repeat(256) })).status).toBe(422);

    const fieldRes = await postForgot({ identifier: "F0001" });
    expect(fieldRes.status).toBe(422);
    const fieldBody = await fieldRes.json();
    expect(fieldBody.message).toContain("PIN");
  });

  it("returns 404 / 422 with contactHr when employee or email is missing", async () => {
    mocks.lookupDataCenterEmployee.mockResolvedValue(null);
    const unknownCode = await postForgot({ identifier: "TRW9999" });
    expect(unknownCode.status).toBe(404);
    expect((await unknownCode.json()).contactHr).toBeUndefined();

    const unknownEmail = await postForgot({ identifier: "missing@tirawatgroup.com" });
    expect(unknownEmail.status).toBe(404);
    const unknownEmailBody = await unknownEmail.json();
    expect(unknownEmailBody.contactHr).toBe(true);
    expect(unknownEmailBody.message).toContain("BC365");

    mocks.lookupDataCenterEmployee.mockResolvedValue({ ...sampleEmployee, email: "" });
    const blankEmail = await postForgot({ identifier: "TRW1001" });
    expect(blankEmail.status).toBe(422);
    expect((await blankEmail.json()).contactHr).toBe(true);
  });

  it("enforces cooldown and hourly rate limits with 429", async () => {
    mocks.getPasswordResetRateLimit.mockResolvedValue({ recentCount: 1, secondsSinceLast: 20 });
    const cooldownRes = await postForgot({ identifier: "TRW1001" });
    expect(cooldownRes.status).toBe(429);
    expect((await cooldownRes.json()).retryAfterSeconds).toBe(40);

    mocks.getPasswordResetRateLimit.mockResolvedValue({ recentCount: 5, secondsSinceLast: 120 });
    expect((await postForgot({ identifier: "TRW1001" })).status).toBe(429);
  });

  it("cleans up inserted reset record and returns 502 when Graph sendMail fails", async () => {
    mocks.sendGraphMail.mockRejectedValue(new Error("M365 sendMail failed (ErrorAccessDenied)"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await postForgot({ identifier: "TRW1001" });
    errSpy.mockRestore();

    expect(res.status).toBe(502);
    expect(mocks.deletePasswordResetRecord).toHaveBeenCalledWith(42);
  });

  it("sends temp password email and returns 200 with no-store headers on success", async () => {
    const res = await postForgot({ identifier: "somchai@tirawatgroup.com" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.status).toBe("done");
    expect(body.cooldownSeconds).toBe(60);

    expect(mocks.createPasswordResetRecord).toHaveBeenCalledOnce();
    const recordArg = mocks.createPasswordResetRecord.mock.calls[0][0];
    expect(recordArg.tempPasswordHash).toMatch(/^scrypt\$/);
    expect(recordArg.programCode).toBe("PRG003");

    expect(mocks.sendGraphMail).toHaveBeenCalledOnce();
    const mailArg = mocks.sendGraphMail.mock.calls[0][0];
    expect(mailArg.to).toBe("somchai@tirawatgroup.com");
    expect(mailArg.html).toMatch(/[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}/);
  });

  it("validates reset-password inputs and handles wrong/exhausted/valid temp codes", async () => {
    expect(
      (await postReset({ identifier: "TRW1001", tempPassword: "ABCD-EFGH", newPassword: "short", confirmPassword: "short" })).status,
    ).toBe(422);
    expect(
      (await postReset({ identifier: "TRW1001", tempPassword: "ABCD-EFGH", newPassword: "NewPassword123", confirmPassword: "OtherPassword123" })).status,
    ).toBe(422);
    expect(
      (await postReset({ identifier: "F0001", tempPassword: "ABCD-EFGH", newPassword: "NewPassword123", confirmPassword: "NewPassword123" })).status,
    ).toBe(422);

    mocks.consumePasswordResetAndUpdatePassword.mockResolvedValueOnce({ kind: "wrong", exhausted: false });
    expect(
      (await postReset({ identifier: "TRW1001", tempPassword: "WRONG", newPassword: "NewPassword123", confirmPassword: "NewPassword123" })).status,
    ).toBe(400);

    mocks.consumePasswordResetAndUpdatePassword.mockResolvedValueOnce({ kind: "wrong", exhausted: true });
    const exhaustedRes = await postReset({
      identifier: "TRW1001",
      tempPassword: "WRONG",
      newPassword: "NewPassword123",
      confirmPassword: "NewPassword123",
    });
    expect(exhaustedRes.status).toBe(400);
    expect((await exhaustedRes.json()).message).toContain("เกินจำนวนครั้ง");

    mocks.consumePasswordResetAndUpdatePassword.mockResolvedValueOnce({ kind: "ok" });
    const okRes = await postReset({
      identifier: "TRW1001",
      tempPassword: "ABCD-EFGH",
      newPassword: "NewPassword123!",
      confirmPassword: "NewPassword123!",
    });
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).status).toBe("done");
    expect(mocks.sendGraphMail).toHaveBeenCalledOnce();
  });
});
