import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    get: (name: string) => (cookieStore.has(name) ? { value: cookieStore.get(name)! } : undefined),
    set: (name: string, value: string) => {
      cookieStore.set(name, value);
    },
    delete: (name: string) => {
      cookieStore.delete(name);
    },
  })),
}));

import {
  consumeImpersonateHandoffToken,
  createImpersonateHandoffToken,
  IMPERSONATE_HANDOFF_TTL_SECONDS,
  resetImpersonateHandoffStore,
} from "@/lib/auth/impersonate-handoff";
import {
  buildImpersonateHandoffUrl,
  isImpersonatedSubdomainHost,
  supportsIsolatedSubdomain,
  toPersonaSubdomainLabel,
  toPersonaWindowName,
} from "@/lib/auth/impersonate-window";
import { readSession } from "@/lib/auth/session";
import { authPolicy } from "@/lib/config/auth";

const TEST_SECRET = randomBytes(32).toString("base64url");

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", TEST_SECRET);
  cookieStore.clear();
  resetImpersonateHandoffStore();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetImpersonateHandoffStore();
});

describe("lib/auth/impersonate-window", () => {
  it("formats standard alphanumeric employee codes as clean u-<code> DNS labels", () => {
    expect(toPersonaSubdomainLabel("TRW1001")).toBe("u-trw1001");
    expect(toPersonaSubdomainLabel("F0001")).toBe("u-f0001");
    expect(toPersonaSubdomainLabel("dev")).toBe("u-dev");
  });

  it("produces valid, collision-resistant DNS labels (<= 63 chars) for non-alphanumeric or long codes", () => {
    const underscoreLabel = toPersonaSubdomainLabel("DEMO_QC01");
    const hyphenLabel = toPersonaSubdomainLabel("DEMO-QC01");
    expect(underscoreLabel).toMatch(/^u-[a-z0-9-]+$/);
    expect(hyphenLabel).toMatch(/^u-[a-z0-9-]+$/);
    expect(underscoreLabel).not.toBe(hyphenLabel);

    const longLabel = toPersonaSubdomainLabel("A".repeat(120));
    expect(longLabel.length).toBeLessThanOrEqual(63);
    expect(longLabel).toMatch(/^u-[a-z0-9-]+$/);

    const thaiLabel = toPersonaSubdomainLabel("ช่าง01");
    expect(thaiLabel).toMatch(/^u-[a-z0-9-]+$/);
    expect(thaiLabel.length).toBeLessThanOrEqual(63);
  });

  it("creates deterministic window names per persona", () => {
    expect(toPersonaWindowName("TRW1001")).toBe("qcheck_persona_u_trw1001");
    expect(toPersonaWindowName("trw1001")).toBe("qcheck_persona_u_trw1001");
  });

  it("enables isolated *.localhost subdomains only on plain HTTP localhost hosts", () => {
    expect(supportsIsolatedSubdomain({ protocol: "http:", hostname: "localhost" })).toBe(true);
    expect(supportsIsolatedSubdomain({ protocol: "http:", hostname: "u-trw1001.localhost" })).toBe(true);

    expect(supportsIsolatedSubdomain({ protocol: "https:", hostname: "localhost" })).toBe(false);
    expect(supportsIsolatedSubdomain({ protocol: "http:", hostname: "127.0.0.1" })).toBe(false);
    expect(supportsIsolatedSubdomain({ protocol: "http:", hostname: "192.168.0.248" })).toBe(false);
    expect(supportsIsolatedSubdomain({ protocol: "https:", hostname: "qcheck.tirawat.local" })).toBe(false);
  });

  it("identifies whether the current host is an isolated impersonation subdomain", () => {
    expect(isImpersonatedSubdomainHost("u-trw1001.localhost")).toBe(true);
    expect(isImpersonatedSubdomainHost("localhost")).toBe(false);
    expect(isImpersonatedSubdomainHost("192.168.0.248")).toBe(false);
  });

  it("builds isolated subdomain handoff URLs on HTTP localhost without nesting subdomains", () => {
    const fromRoot = buildImpersonateHandoffUrl("http://localhost:3000", "TRW1001", "tok+1");
    expect(fromRoot).toEqual({
      isolated: true,
      targetOrigin: "http://u-trw1001.localhost:3000",
      url: "http://u-trw1001.localhost:3000/api/dev/impersonate/handoff?token=tok%2B1",
    });

    const fromSubdomain = buildImpersonateHandoffUrl("http://u-trw1001.localhost:3000", "F0001", "tok2");
    expect(fromSubdomain).toEqual({
      isolated: true,
      targetOrigin: "http://u-f0001.localhost:3000",
      url: "http://u-f0001.localhost:3000/api/dev/impersonate/handoff?token=tok2",
    });
  });

  it("keeps the same origin on LAN IP / HTTPS hosts for Incognito handoff", () => {
    const fromLan = buildImpersonateHandoffUrl("http://192.168.0.248:3000", "TRW1001", "tok3");
    expect(fromLan).toEqual({
      isolated: false,
      targetOrigin: "http://192.168.0.248:3000",
      url: "http://192.168.0.248:3000/api/dev/impersonate/handoff?token=tok3",
    });
  });
});

describe("lib/auth/impersonate-handoff", () => {
  const sampleClaims = {
    id: "14",
    employeeCode: "TRW1001",
    fullName: "สมชาย ทดสอบ",
    roles: ["QC_INSPECTOR"],
    programRole: "USER" as const,
    impersonatedByDev: true,
    mustChangePassword: false,
  };

  it("round-trips encrypted handoff tokens once and rejects replay on second consume", async () => {
    const issued = await createImpersonateHandoffToken(sampleClaims, "dev");
    expect(issued.expiresInSeconds).toBe(IMPERSONATE_HANDOFF_TTL_SECONDS);
    expect(issued.token.length).toBeGreaterThan(20);

    const first = await consumeImpersonateHandoffToken(issued.token);
    expect(first).toEqual(sampleClaims);

    // Strictly single-use: second attempt must fail.
    const replay = await consumeImpersonateHandoffToken(issued.token);
    expect(replay).toBeNull();
  });

  it("enforces cryptographic domain separation so a handoff token cannot be used as a session cookie", async () => {
    const { token } = await createImpersonateHandoffToken(sampleClaims, "dev");
    cookieStore.set(authPolicy.sessionCookie, token);
    expect(await readSession()).toBeNull();
  });

  it("rejects empty, malformed, or tampered tokens", async () => {
    expect(await consumeImpersonateHandoffToken("")).toBeNull();
    expect(await consumeImpersonateHandoffToken("not.a.valid.jwe.token")).toBeNull();

    const { token } = await createImpersonateHandoffToken(sampleClaims, "dev");
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(await consumeImpersonateHandoffToken(tampered)).toBeNull();
  });

  it("rejects tokens after TTL expiration", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
      const { token } = await createImpersonateHandoffToken(sampleClaims, "dev");
      vi.advanceTimersByTime((IMPERSONATE_HANDOFF_TTL_SECONDS + 5) * 1000);
      expect(await consumeImpersonateHandoffToken(token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
