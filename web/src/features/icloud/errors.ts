import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** `icloud.errors.<CODE>`, then what went wrong underneath (`details.code`, a failure code) when the server says it. */
export function icloudErrorMessage(t: TFunction, error: unknown): string {
  const base = apiErrorMessage(t, error, "icloud");
  if (!(error instanceof ApiError)) return base;
  const code = text(error.details?.code);
  return [base, code && t([`icloud.failure.${code}`, "icloud.failure.UNKNOWN"])].filter(Boolean).join(" ");
}

export const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : null);

/** The provider refused the saved password (or it cannot be read): the account list says what state it is in now. */
export function isAccountProblem(error: unknown) {
  const code = errorCode(error);
  return code === "ICLOUD_ACCOUNT_AUTH_ERROR" || code === "ICLOUD_AUTH_FAILED";
}
