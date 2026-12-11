import type { ErrorEnvelope } from "@philotes/shared";

/** The only error type routes and services throw on purpose; the error handler turns it into the envelope. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** 404 `NOT_FOUND`, e.g. `throw notFound("Group")`. */
export function notFound(what = "Resource"): AppError {
  return new AppError(404, "NOT_FOUND", `${what} not found`);
}

/** 400 `VALIDATION_ERROR` for a rule zod cannot see, shaped like the zod errors (`details.issues`). */
export function validationError(path: string, message: string): AppError {
  return new AppError(400, "VALIDATION_ERROR", message, { issues: [{ path, code: "custom", message }] });
}

export function errorBody(code: string, message: string, details?: Record<string, unknown>): ErrorEnvelope {
  return { error: details ? { code, message, details } : { code, message } };
}

/** True when `error` (or its cause, as wrapped by drizzle) is a PostgreSQL unique violation of `constraint`. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const pgError = e as Error & { code?: string; constraint?: string };
    if (pgError.code === "23505") return pgError.constraint === constraint;
  }
  return false;
}
