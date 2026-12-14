import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { fileSize } from "../conversations/format";

/** The message of a failed components call; the codes with details read them (the reason, the bytes, the components in the way). */
export function componentErrorMessage(t: TFunction, error: unknown, language: string, titleOf: (id: string) => string): string {
  if (!(error instanceof ApiError)) return apiErrorMessage(t, error, "components");
  const d = error.details ?? {};
  if (error.code === "COMPONENT_UNAVAILABLE" && typeof d.reason === "string") return t([`components.unavailable.${d.reason}`, "components.errors.COMPONENT_UNAVAILABLE"]);
  if (error.code === "COMPONENT_NEEDED" && Array.isArray(d.neededBy)) return t("components.errors.COMPONENT_NEEDED", { names: d.neededBy.map((id) => titleOf(String(id))).join(", ") });
  if (error.code === "COMPONENT_NO_SPACE" && typeof d.neededBytes === "number" && typeof d.freeBytes === "number") {
    return t("components.errors.COMPONENT_NO_SPACE", { needed: fileSize(d.neededBytes, language), free: fileSize(d.freeBytes, language) });
  }
  return apiErrorMessage(t, error, "components");
}
