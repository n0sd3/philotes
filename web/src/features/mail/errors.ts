import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** `mail.errors.<CODE>`, then what the provider side said (`details.code`) and what to do about it (`details.hint`). */
export function mailErrorMessage(t: TFunction, error: unknown): string {
  const base = apiErrorMessage(t, error, "mail");
  if (!(error instanceof ApiError)) return base;
  const code = text(error.details?.code);
  const hint = text(error.details?.hint);
  return [base, code && t([`mail.failure.${code}`, "mail.failure.UNKNOWN"]), hint && t(`mail.hint.${hint}`, { defaultValue: "" })].filter(Boolean).join(" ");
}

export const errorCode = (error: unknown) => (error instanceof ApiError ? error.code : null);

/** The folder was renumbered on the server: what the screen holds (open message, selection) may be another message. */
export const isUidValidityChanged = (error: unknown) => errorCode(error) === "MAIL_UIDVALIDITY_CHANGED";

/** The provider refused the saved password (or it cannot be read): the account list says what state it is in now. */
export const isAccountProblem = (error: unknown) => {
  const code = errorCode(error);
  return code === "MAIL_ACCOUNT_AUTH_ERROR" || code === "MAIL_AUTH_FAILED";
};
