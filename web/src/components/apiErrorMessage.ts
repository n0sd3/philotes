import type { TFunction } from "i18next";
import { ApiError } from "../api/client";

/**
 * Translated message for a failed call: `<feature>.errors.<CODE>`, then `common.errors.<CODE>`,
 * then a generic message. Example: apiErrorMessage(t, error, "groups").
 */
export function apiErrorMessage(t: TFunction, error: unknown, feature?: string): string {
  const code = error instanceof ApiError ? error.code : "UNKNOWN";
  const keys = [feature && `${feature}.errors.${code}`, `common.errors.${code}`, "common.errors.generic"];
  return t(keys.filter((k): k is string => !!k));
}
