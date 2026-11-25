/**
 * Pure URL & window-target helpers for Dev persona impersonation in a new browser window.
 * Safe to import from both client components and server code/tests.
 */

export const IMPERSONATE_WINDOW_FEATURES = "popup,width=1280,height=860";
export const IMPERSONATE_HANDOFF_PATH = "/api/dev/impersonate/handoff";

/** Short deterministic FNV-1a 32-bit hex suffix so distinct codes never collide after DNS sanitization. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 6);
}

/**
 * Converts an employee code into a valid RFC-1123 DNS label prefixed with `u-` (max 63 chars).
 * Standard ASCII alphanumeric codes stay clean and readable (e.g. `TRW1001` -> `u-trw1001`,
 * `F0001` -> `u-f0001`), while non-alphanumeric or overly long codes include a deterministic hash
 * suffix to guarantee uniqueness across personas.
 */
export function toPersonaSubdomainLabel(employeeCode: string): string {
  const trimmed = employeeCode.trim();
  const lowered = trimmed.toLowerCase();
  const sanitized = lowered
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const isPureAsciiAlnum = /^[a-z0-9]+$/.test(lowered);
  if (isPureAsciiAlnum && sanitized.length > 0 && sanitized.length <= 61) {
    return `u-${sanitized}`;
  }

  const suffix = shortHash(lowered || employeeCode);
  if (!sanitized) {
    return `u-${suffix}`;
  }
  const maxBody = 63 - 2 - 1 - suffix.length; // "u-" + body + "-" + suffix
  const body = sanitized.slice(0, maxBody).replace(/-+$/g, "");
  return body ? `u-${body}-${suffix}` : `u-${suffix}`;
}

/** Deterministic popup window target name per persona so re-clicking focuses the same window. */
export function toPersonaWindowName(employeeCode: string): string {
  return `qcheck_persona_${toPersonaSubdomainLabel(employeeCode).replace(/-/g, "_")}`;
}

/**
 * Browsers isolate host-only cookies per `*.localhost` subdomain on plain HTTP without DNS or TLS setup,
 * and Next.js 16 dev server allows `*.localhost` automatically. HTTPS or non-localhost hosts (LAN IPs,
 * staging/production domains) cannot invent subdomains safely, so they fall back to same-origin + Incognito link.
 */
export function supportsIsolatedSubdomain(locationLike: { protocol: string; hostname: string }): boolean {
  const protocol = locationLike.protocol.toLowerCase();
  const hostname = locationLike.hostname.toLowerCase();
  return protocol === "http:" && (hostname === "localhost" || hostname.endsWith(".localhost"));
}

/** True when the current tab/window is already running on an isolated `u-*.localhost` subdomain. */
export function isImpersonatedSubdomainHost(hostname: string): boolean {
  const lowered = hostname.toLowerCase();
  return lowered !== "localhost" && lowered.endsWith(".localhost");
}

export type ImpersonateHandoffTarget = {
  url: string;
  isolated: boolean;
  targetOrigin: string;
};

/**
 * Builds the one-time handoff URL for opening an impersonated persona in a new browser window
 * (isolated `http://u-<code>.localhost:<port>` on HTTP localhost, or current origin for Incognito copy).
 */
export function buildImpersonateHandoffUrl(
  currentOrigin: string,
  employeeCode: string,
  token: string,
): ImpersonateHandoffTarget {
  const parsed = new URL(currentOrigin);
  const isolated = supportsIsolatedSubdomain(parsed);
  const portSegment = parsed.port ? `:${parsed.port}` : "";
  const targetOrigin = isolated
    ? `http://${toPersonaSubdomainLabel(employeeCode)}.localhost${portSegment}`
    : parsed.origin;

  const url = `${targetOrigin}${IMPERSONATE_HANDOFF_PATH}?token=${encodeURIComponent(token)}`;
  return { url, isolated, targetOrigin };
}
