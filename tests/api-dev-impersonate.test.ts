import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  createSession: vi.fn(),
  dbConfigured: vi.fn(),
}));

vi.mock("@/lib/auth/dal", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/auth/session", () => ({ createSession: mocks.createSession }));
vi.mock("@/lib/db/config", () => ({ dbConfigured: mocks.dbConfigured }));

import { GET, POST } from "@/app/api/dev/impersonate/route";
import { GET as GET_HANDOFF } from "@/app/api/dev/impersonate/handoff/route";
import { AuthStateUnavailableError } from "@/lib/auth/errors";
import { resetImpersonateHandoffStore } from "@/lib/auth/impersonate-handoff";

const TEST_SECRET = randomBytes(32).toString("base64url");

const postReq = (body: unknown, sameOrigin = true) =>
  new Request("http://localhost:3000/api/dev/impersonate", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": sameOrigin ? "same-origin" : "cross-site",
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SESSION_SECRET", TEST_SECRET);
  resetImpersonateHandoffStore();
  mocks.dbConfigured.mockReturnValue(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetImpersonateHandoffStore();
});

describe("/api/dev/impersonate security & programRole preservation", () => {
  it("returns 401 when unauthenticated even if QCHECK_ALLOW_DEV_ROLE=on", async () => {
    vi.stubEnv("QCHECK_ALLOW_DEV_ROLE", "on");
    mocks.getCurrentUser.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(postReq({ employeeCode: "dev" }))).status).toBe(401);
    vi.unstubAllEnvs();
  });

  it("returns 403 for non-DEV users (including ADMIN & QC_INSPECTOR) even when QCHECK_ALLOW_DEV_ROLE=on", async () => {
    vi.stubEnv("QCHECK_ALLOW_DEV_ROLE", "on");
    mocks.getCurrentUser.mockResolvedValue({
      id: "9",
      employeeCode: "DEMO_ADMIN",
      fullName: "Admin",
      programRole: "ADMIN",
      roles: ["ADMIN"],
      mustChangePassword: false,
    });
    expect((await GET()).status).toBe(403);
    expect((await POST(postReq({ employeeCode: "dev" }))).status).toBe(403);
    vi.unstubAllEnvs();
  });

  it("blocks cross-site POST with 403", async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev",
      programRole: "DEV",
      roles: [],
      mustChangePassword: false,
    });
    expect((await POST(postReq({ employeeCode: "dev" }, false))).status).toBe(403);
  });

  it("allows DEV user to list personas and switch, setting impersonatedByDev=true for non-DEV targets", async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev",
      programRole: "DEV",
      roles: [],
      mustChangePassword: false,
    });
    expect((await GET()).status).toBe(200);

    const switchRes = await POST(postReq({ employeeCode: "TRW1001" }));
    expect(switchRes.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeCode: "TRW1001",
        impersonatedByDev: true,
      }),
    );
  });

  it("allows an impersonatedByDev session to switch back to DEV cleanly (impersonatedByDev=false)", async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: "11",
      employeeCode: "DEMO_QC01",
      fullName: "QC",
      programRole: "USER",
      roles: ["QC_INSPECTOR"],
      impersonatedByDev: true,
      mustChangePassword: false,
    });
    expect((await GET()).status).toBe(200);

    const backRes = await POST(postReq({ employeeCode: "dev" }));
    expect(backRes.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeCode: "dev",
        programRole: "DEV",
        impersonatedByDev: false,
      }),
    );
  });

  it("mints a one-time handoff token in mode='handoff' without mutating the caller's session cookie", async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: "2",
      employeeCode: "dev",
      fullName: "Dev",
      programRole: "DEV",
      roles: [],
      mustChangePassword: false,
    });

    const res = await POST(postReq({ employeeCode: "TRW1001", mode: "handoff" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(mocks.createSession).not.toHaveBeenCalled();

    const body = (await res.json()) as { ok: boolean; handoffToken?: string; expiresInSeconds?: number };
    expect(body.ok).toBe(true);
    expect(typeof body.handoffToken).toBe("string");
    expect(body.expiresInSeconds).toBe(60);

    // Speculative browser prefetch must NOT consume the one-time token.
    const prefetchRes = await GET_HANDOFF(
      new Request(`http://u-trw1001.localhost:3000/api/dev/impersonate/handoff?token=${encodeURIComponent(body.handoffToken!)}`, {
        headers: { "sec-purpose": "prefetch;prerender" },
      }),
    );
    expect(prefetchRes.status).toBe(204);
    expect(mocks.createSession).not.toHaveBeenCalled();

    // Real navigation redeems the token, sets the cookie on the new window, and redirects relatively to /home.
    const handoffRes = await GET_HANDOFF(
      new Request(`http://u-trw1001.localhost:3000/api/dev/impersonate/handoff?token=${encodeURIComponent(body.handoffToken!)}`),
    );
    expect(handoffRes.status).toBe(303);
    expect(handoffRes.headers.get("location")).toBe("/home");
    expect(handoffRes.headers.get("cache-control")).toContain("no-store");
    expect(handoffRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeCode: "TRW1001",
        impersonatedByDev: true,
      }),
    );

    // Replay of the same token must be rejected with 401.
    const replayRes = await GET_HANDOFF(
      new Request(`http://u-trw1001.localhost:3000/api/dev/impersonate/handoff?token=${encodeURIComponent(body.handoffToken!)}`),
    );
    expect(replayRes.status).toBe(401);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });

  it("rejects missing or invalid handoff tokens with 400/401 HTML and no-store", async () => {
    const missing = await GET_HANDOFF(new Request("http://u-trw1001.localhost:3000/api/dev/impersonate/handoff"));
    expect(missing.status).toBe(400);
    expect(missing.headers.get("content-type")).toContain("text/html");
    expect(missing.headers.get("cache-control")).toContain("no-store");

    const invalid = await GET_HANDOFF(
      new Request("http://u-trw1001.localhost:3000/api/dev/impersonate/handoff?token=tampered"),
    );
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("content-type")).toContain("text/html");
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("returns 503 without clearing session when DB account verification fails", async () => {
    mocks.getCurrentUser.mockRejectedValue(new AuthStateUnavailableError(new Error("db down")));
    const getRes = await GET();
    expect(getRes.status).toBe(503);
    expect(getRes.headers.get("cache-control")).toContain("no-store");
    expect(getRes.headers.get("set-cookie")).toBeNull();

    const postRes = await POST(postReq({ employeeCode: "TRW1001" }));
    expect(postRes.status).toBe(503);
    expect(postRes.headers.get("set-cookie")).toBeNull();
  });
});
