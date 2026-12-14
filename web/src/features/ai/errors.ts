import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";

/** The message of a failed AI call; the two codes with a `reason` in their details say more than the code alone. */
export function aiErrorMessage(t: TFunction, error: unknown): string {
  const reason = error instanceof ApiError ? error.details?.reason : undefined;
  if (error instanceof ApiError && typeof reason === "string") {
    if (error.code === "AI_ENGINE_ERROR") return t([`ai.engineReason.${reason}`, "ai.errors.AI_ENGINE_ERROR"]);
    if (error.code === "AI_MEDIA_NOT_SUITABLE") return t([`ai.mediaReason.${reason}`, "ai.errors.AI_MEDIA_NOT_SUITABLE"]);
  }
  return apiErrorMessage(t, error, "ai");
}
