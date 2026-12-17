/**
 * Thrown by the auth Data Access Layer when the real database is configured
 * and verifying the signed-in account's live status/roles fails.
 * Callers should answer HTTP 503 without clearing the session cookie so the
 * user can retry once the database recovers.
 */
export class AuthStateUnavailableError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super("Unable to verify account status against database");
    this.name = "AuthStateUnavailableError";
    this.cause = cause;
  }
}

export function isAuthStateUnavailableError(error: unknown): error is AuthStateUnavailableError {
  return error instanceof AuthStateUnavailableError || (error instanceof Error && error.name === "AuthStateUnavailableError");
}
