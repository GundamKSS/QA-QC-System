import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { knownProgramRole } from "@/lib/auth/roles";
import type { SessionClaims } from "@/lib/auth/session";

const ISSUER = "qcheck";
const AUDIENCE = "dev-impersonate-handoff";
const KEY_CONTEXT = "qcheck:dev-impersonate-handoff:v1:";
const MAX_PENDING_HANDOFFS = 500;

/** Short window for automatic popup handoff or manual copy-paste into an Incognito window. */
export const IMPERSONATE_HANDOFF_TTL_SECONDS = 60;

type HandoffStore = Map<string, number>;
const globalStore = globalThis as typeof globalThis & { __qcheckImpersonateHandoffs?: HandoffStore };

function pendingStore(): HandoffStore {
  return (globalStore.__qcheckImpersonateHandoffs ??= new Map<string, number>());
}

function sweepExpired(store: HandoffStore, nowMs: number) {
  for (const [jti, expiresAt] of store) {
    if (expiresAt <= nowMs) {
      store.delete(jti);
    }
  }
}

/**
 * Derives an isolated 32-byte encryption key from `SESSION_SECRET` using domain separation so a
 * handoff token can never be accepted as a `qcheck_session` cookie (or vice versa).
 */
function handoffKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  const raw = secret ? Buffer.from(secret, "base64url") : Buffer.alloc(0);
  if (raw.length !== 32) {
    throw new Error("SESSION_SECRET must be exactly 32 random bytes encoded as base64url (see .env.example).");
  }
  return new Uint8Array(createHash("sha256").update(KEY_CONTEXT).update(raw).digest());
}

/**
 * Mints a short-lived, single-use encrypted JWE token that hands off a DEV-authorized
 * impersonation session to a separate browser window (isolated `*.localhost` subdomain or Incognito).
 */
export async function createImpersonateHandoffToken(
  user: SessionClaims,
  actorEmployeeCode: string,
): Promise<{ token: string; expiresInSeconds: number }> {
  const nowMs = Date.now();
  const store = pendingStore();
  sweepExpired(store, nowMs);

  // Evict oldest pending tokens if a flood occurs so memory stays bounded.
  while (store.size >= MAX_PENDING_HANDOFFS) {
    const oldest = store.keys().next().value;
    if (!oldest) break;
    store.delete(oldest);
  }

  const jti = randomUUID();
  const expiresAtMs = nowMs + IMPERSONATE_HANDOFF_TTL_SECONDS * 1000;
  store.set(jti, expiresAtMs);

  const token = await new EncryptJWT({
    code: user.employeeCode,
    name: user.fullName,
    email: user.email,
    roles: user.roles,
    pr: user.programRole,
    ...(user.impersonatedByDev ? { imp: 1 } : {}),
    mcp: user.mustChangePassword ? 1 : 0,
    src: user.source,
    by: actorEmployeeCode,
  })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setSubject(user.id)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${IMPERSONATE_HANDOFF_TTL_SECONDS}s`)
    .encrypt(handoffKey());

  return { token, expiresInSeconds: IMPERSONATE_HANDOFF_TTL_SECONDS };
}

/**
 * Verifies and atomically consumes a single-use handoff token. Returns the session claims once,
 * or `null` when the token is missing, forged, expired, or already redeemed.
 */
export async function consumeImpersonateHandoffToken(token: string): Promise<SessionClaims | null> {
  if (!token || token.length > 4096) return null;
  const nowMs = Date.now();
  const store = pendingStore();
  sweepExpired(store, nowMs);

  try {
    const { payload } = await jwtDecrypt(token, handoffKey(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    const jti = typeof payload.jti === "string" ? payload.jti : null;
    if (!jti) return null;

    const expiresAt = store.get(jti);
    if (expiresAt === undefined || expiresAt <= nowMs) {
      store.delete(jti);
      return null;
    }

    // Consume immediately before returning so replay or concurrent reuse is impossible.
    store.delete(jti);

    if (typeof payload.sub !== "string" || typeof payload.code !== "string") return null;
    return {
      id: payload.sub,
      employeeCode: payload.code,
      fullName: typeof payload.name === "string" ? payload.name : undefined,
      email: typeof payload.email === "string" ? payload.email : undefined,
      roles: Array.isArray(payload.roles) ? (payload.roles as string[]) : undefined,
      programRole: knownProgramRole(payload.pr),
      ...(payload.imp === 1 ? { impersonatedByDev: true } : {}),
      mustChangePassword: payload.mcp === 1,
      source: payload.src === "LOCAL" ? "LOCAL" : undefined,
    };
  } catch {
    return null;
  }
}

/** Helper for unit tests to reset in-memory pending handoff tokens cleanly. */
export function resetImpersonateHandoffStore() {
  pendingStore().clear();
}
