// Pure helpers of the Files page: sizes, which actions a row offers, what an upload checks before it sends, how a failed write reads.
import { APPLE_DRIVE_LIMITS, APPLE_DRIVE_ROOT, appleDriveNameSchema, type AppleDriveItem, type AppleDrivePathStep } from "@philotes/shared";
import type { TFunction } from "i18next";
import { ApiError } from "../../api/client";
import { apiErrorMessage } from "../../components/apiErrorMessage";
import { displayName } from "./displayName";

export type DriveView = "browse" | "recents" | "trash";
export const DRIVE_VIEWS: readonly DriveView[] = ["browse", "recents", "trash"];

/** iCloud counts in decimal units, as its own storage screen does. */
export function formatBytes(bytes: number, locale: string): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i++;
  }
  const digits = i === 0 || value >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[i]}`;
}

/** Where a rename's selection ends: before the extension, so typing replaces the name and keeps ".pdf". */
export function stemLength(name: string): number {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? dot : name.length;
}

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif", "tiff", "bmp"]);
const TEXT_EXT = new Set(["txt", "md", "rtf", "doc", "docx", "pages", "html", "htm", "svg", "csv", "xls", "xlsx", "numbers", "key", "ppt", "pptx"]);
export type IconKind = "folder" | "image" | "pdf" | "text" | "file";
/** The extension chooses the icon only; nothing about a file is decided from it. */
export function iconKind(item: Pick<AppleDriveItem, "kind" | "ext">): IconKind {
  if (item.kind === "folder") return "folder";
  const ext = (item.ext ?? "").toLowerCase();
  return ext === "pdf" ? "pdf" : IMAGE_EXT.has(ext) ? "image" : TEXT_EXT.has(ext) ? "text" : "file";
}

export type RowAction = "download" | "rename" | "move" | "trash" | "restore";
export type RowActionSpec = { action: RowAction; /** The action is shown but cannot be used, for this reason. */ disabled?: "tooLarge" };

/**
 * What a row offers. Outside a live session nothing does (a folder can still be opened); an item without a version
 * (`etag` null) offers no change, because the bridge could not check it.
 */
export function rowActions(item: AppleDriveItem, view: DriveView, canWrite: boolean): RowActionSpec[] {
  if (!canWrite) return [];
  const changes: RowActionSpec[] = item.etag === null ? [] : [{ action: "rename" }, { action: "move" }, { action: "trash" }];
  const download: RowActionSpec = { action: "download", ...(item.size !== null && item.size > APPLE_DRIVE_LIMITS.downloadMaxBytes && { disabled: "tooLarge" as const }) };
  if (view === "trash") return item.etag === null ? [] : [{ action: "restore" }];
  if (view === "recents") return item.kind === "file" ? [download] : [];
  return item.kind === "folder" ? changes : [download, ...changes];
}

/** The root step always carries Philotes' own word, whatever the bridge called it. */
export const pathOf = (path: AppleDrivePathStep[], rootLabel: string): AppleDrivePathStep[] => path.map((s) => (s.id === APPLE_DRIVE_ROOT ? { ...s, name: rootLabel } : s));

export type UploadCheck = { ok: true; name: string } | { ok: false; reason: "tooLarge" | "empty" | "badName" | "exists" };

/** What the browser refuses before sending a byte. `taken` are the names already in the folder (case ignored). */
export function checkUpload(file: { name: string; size: number }, taken: Iterable<string>): UploadCheck {
  if (file.size > APPLE_DRIVE_LIMITS.uploadMaxBytes) return { ok: false, reason: "tooLarge" };
  if (file.size === 0) return { ok: false, reason: "empty" };
  const parsed = appleDriveNameSchema.safeParse(file.name);
  if (!parsed.success) return { ok: false, reason: "badName" };
  const lower = parsed.data.toLowerCase();
  for (const name of taken) if (name.normalize("NFC").toLowerCase() === lower) return { ok: false, reason: "exists" };
  return { ok: true, name: parsed.data };
}

/** The folder already holds a file of this name and size: the unconfirmed upload did happen. */
export const hasUploaded = (items: AppleDriveItem[], name: string, size: number) => items.some((i) => i.kind === "file" && i.name === name && i.size === size);

/** Answers after which the form stays open (nothing changed, the owner can fix it). Every other failure closes it and refetches. */
const KEEP_OPEN = ["APPLE_DRIVE_NAME_TAKEN", "VALIDATION_ERROR", "APPLE_REFUSED", "APPLE_UNAVAILABLE"];
export const keepsFormOpen = (error: unknown) => error instanceof ApiError && KEEP_OPEN.includes(error.code);
export const isNameTaken = (error: unknown) => error instanceof ApiError && error.code === "APPLE_DRIVE_NAME_TAKEN";

/** The sentence for a failed Drive write or upload; `name` is the item's name where the sentence names it. */
export function driveErrorText(t: TFunction, error: unknown, name: string): string {
  const code = error instanceof ApiError ? error.code : "";
  switch (code) {
    case "APPLE_DRIVE_NAME_TAKEN":
      return t("apple.files.nameTaken", { name: displayName(name) });
    case "APPLE_NOT_FOUND":
      return t("apple.files.gone");
    case "APPLE_UNCONFIRMED":
      return t("apple.files.unconfirmed");
    case "PAYLOAD_TOO_LARGE":
      return t("apple.files.tooLarge");
    default:
      return apiErrorMessage(t, error, "apple");
  }
}

export const driveDownloadUrl = (id: string) => `/api/v1/apple/drive/items/${encodeURIComponent(id)}/download`;
