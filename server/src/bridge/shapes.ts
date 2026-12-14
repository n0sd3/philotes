// Allow-list readers: what the bridge answers → the shared types. Every field is checked by type and length, unknown
// fields are dropped, and an item without a usable id is dropped (the caller logs how many). Nothing read here is
// logged: titles, notes, snippets and the account name belong to the owner.
import {
  type AppleChallenge,
  appleNoteFolderIdSchema,
  appleNoteIdSchema,
  type AppleNoteFolder,
  type AppleNoteItem,
  type ApplePhone,
  type AppleReminderList,
  appleReminderListIdSchema,
  type AppleService,
  type AppleServiceSync,
  appleSyncErrors,
  appleCursorSchema,
} from "@philotes/shared";
import {
  APPLE_DRIVE_LIMITS,
  APPLE_DRIVE_ROOT,
  type AppleDriveItem,
  type AppleDrivePathStep,
  type AppleDriveStorage,
  appleDriveEtagSchema,
  appleDriveIdSchema,
  type ApplePhoto,
  type ApplePhotoAlbum,
  applePhotoAlbumIdSchema,
  applePhotoCursorSchema,
  applePhotoIdSchema,
} from "@philotes/shared";
import { contractError } from "./errors.js";
import { isBridgeId } from "./reminderIds.js";

export type Raw = Record<string, unknown>;

export const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
export const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
export const textOrNull = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);
export const flag = (v: unknown): boolean => v === true;
export const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
/** An instant the bridge wrote, normalised; anything unreadable is null. */
export function instant(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 64) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export const cursor = (v: unknown): string | null => (appleCursorSchema.safeParse(v).success ? (v as string) : null);

/** The most items any list of an answer may hold (a page is asked with `limit=50`); more is outside the contract. */
export const MAX_ITEMS = 500;

/** The array, or an empty one; an array over `max` is refused before anything walks it. */
function bounded(raw: unknown, max = MAX_ITEMS): unknown[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > max) throw contractError();
  return raw;
}

/** The list of a v0.7 answer: a missing or non-array field is outside the contract, never an empty list. */
export function listOf(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) throw contractError();
  return raw;
}

/** Reads every item of an array (at most `max`, else `contract`); `dropped` counts the items the reader refused. */
export function readAll<T>(raw: unknown, read: (item: unknown) => T | null, max = MAX_ITEMS): { items: T[]; dropped: number } {
  const list = bounded(raw, max);
  const items: T[] = [];
  for (const item of list) {
    const value = read(item);
    if (value !== null) items.push(value);
  }
  return { items, dropped: list.length - items.length };
}

// ---- session ----

export const SESSION_STATES = ["signed_out", "awaiting_code", "alive", "away", "needs_code", "needs_sign_in"] as const;
export type SessionState = (typeof SESSION_STATES)[number];
export const isSessionState = (v: unknown): v is SessionState => typeof v === "string" && (SESSION_STATES as readonly string[]).includes(v);

export type BridgeStatus = {
  state: SessionState | null;
  accountName: string | null;
  offered: { reminders: boolean; notes: boolean; drive: boolean; photos: boolean };
  advancedProtection: boolean;
};

export function readStatus(raw: unknown): BridgeStatus {
  const r = isObject(raw) ? raw : {};
  const services = isObject(r.services) ? r.services : {};
  const name = typeof r.accountName === "string" ? r.accountName.trim().slice(0, 120) : "";
  return {
    state: isSessionState(r.state) ? r.state : null,
    accountName: name || null,
    offered: { reminders: services.reminders === true, notes: services.notes === true, drive: services.drive === true, photos: services.photos === true },
    advancedProtection: Array.isArray(r.advancedProtectionWaiting) && r.advancedProtectionWaiting.length > 0,
  };
}

function readPhone(raw: unknown): ApplePhone | null {
  if (!isObject(raw) || typeof raw.id !== "number" || !Number.isSafeInteger(raw.id) || raw.id < 0 || typeof raw.masked !== "string") return null;
  return { id: raw.id, masked: raw.masked.slice(0, 40) };
}

/** The two-factor challenge of `POST /login`; null when the answer is not one. */
export function readChallenge(raw: unknown): AppleChallenge | null {
  if (!isObject(raw) || raw.state !== "awaiting_code") return null;
  return {
    trustedDevices: count(raw.trustedDevices),
    tooManyCodes: flag(raw.tooManyCodes),
    securityKey: flag(raw.securityKey),
    phones: readAll(Array.isArray(raw.phones) ? raw.phones.slice(0, 10) : [], readPhone).items,
  };
}

const SYNC_ERRORS: readonly string[] = appleSyncErrors;

/** One service of `GET /sync/status`; the refused changes' reasons (Apple's words) are never read. */
export function readServiceSync(raw: unknown, service: AppleService): AppleServiceSync | null {
  const entry = (isObject(raw) && Array.isArray(raw.services) ? raw.services.slice(0, 50) : []).find((s: unknown) => isObject(s) && s.service === service);
  if (!isObject(entry)) return null;
  const lastOkAt = instant(entry.lastOkAt);
  const outbox = service === "reminders" && isObject(entry.outbox) ? entry.outbox : {};
  return {
    phase: lastOkAt === null ? "first_sync" : entry.running === true ? "syncing" : "ready",
    lastOkAt,
    lastError: typeof entry.lastError === "string" ? ((SYNC_ERRORS.includes(entry.lastError) ? entry.lastError : "failed") as AppleServiceSync["lastError"]) : null,
    pending: count(outbox.pending),
    refused: count(outbox.refusedCount),
  };
}

// ---- reminders ----

const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

export function readReminderList(raw: unknown): AppleReminderList | null {
  if (!isObject(raw) || !appleReminderListIdSchema.safeParse(raw.id).success) return null;
  const color = typeof raw.color === "string" ? raw.color.toLowerCase() : "";
  return {
    id: raw.id as string,
    name: text(raw.name, 500),
    color: COLOR.test(color) ? color.slice(0, 7) : null,
    openCount: count(raw.count),
    smart: flag(raw.smart),
    isDefault: flag(raw.isDefault),
  };
}

/** A reminder of a list page (`GET /reminders`, `GET /reminders/{id}`), before dates and etags are applied. */
export type RawReminder = {
  bridgeId: string;
  parentBridgeId: string | null;
  listId: string | null;
  title: string;
  notes: string;
  /** Milliseconds of `due`, or null. */
  due: number | null;
  allDay: boolean;
  flagged: boolean;
  priority: number;
  completed: boolean;
  completedAt: string | null;
  hasSubtasks: boolean;
};

export const REMINDER_TEXT = { title: 2_000, notes: 100_000 } as const;

export function readReminder(raw: unknown): RawReminder | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !isBridgeId(raw.id)) return null;
  const due = instant(raw.due);
  return {
    bridgeId: raw.id,
    parentBridgeId: typeof raw.parentId === "string" && isBridgeId(raw.parentId) ? raw.parentId : null,
    listId: appleReminderListIdSchema.safeParse(raw.listId).success ? (raw.listId as string) : null,
    title: text(raw.title, REMINDER_TEXT.title),
    notes: text(raw.notes, REMINDER_TEXT.notes),
    due: due === null ? null : Date.parse(due),
    allDay: flag(raw.allDay),
    flagged: flag(raw.flagged),
    priority: typeof raw.priority === "number" ? raw.priority : 0,
    completed: flag(raw.completed),
    completedAt: instant(raw.completedAt),
    hasSubtasks: flag(raw.hasSubtasks),
  };
}

/**
 * Marks an etag read for a list row: the list's text and its etag come from two reads, so that etag may only complete,
 * reopen or delete, never edit text (the edit form rereads the detail). One character, so it still fits the 256 of
 * `baseEtag`; the bridge's own etags are cut at 255 and never start with it.
 */
export const LISTED_ETAG = "~";

/** `GET /reminders/batch`: the etag and repeat flag of each top-level id, and the ids it does not hold. */
export function readBatch(raw: unknown): { found: Map<string, { etag: string; recurring: boolean }>; missing: Set<string> } {
  const r = isObject(raw) ? raw : {};
  const found = new Map<string, { etag: string; recurring: boolean }>();
  for (const item of bounded(r.items)) {
    if (!isObject(item) || typeof item.id !== "string" || typeof item.etag !== "string" || !item.etag || item.etag.length > 255 || item.etag.startsWith(LISTED_ETAG)) continue;
    found.set(item.id, { etag: item.etag, recurring: flag(item.recurring) });
  }
  const missing = new Set(bounded(r.missing).filter((m): m is string => typeof m === "string"));
  return { found, missing };
}

// ---- notes ----

export function readNoteFolder(raw: unknown): AppleNoteFolder | null {
  if (!isObject(raw) || !appleNoteFolderIdSchema.safeParse(raw.id).success) return null;
  return {
    id: raw.id as string,
    name: text(raw.name, 500),
    parentId: appleNoteFolderIdSchema.safeParse(raw.parentId).success ? (raw.parentId as string) : null,
    count: count(raw.count),
    isTrash: flag(raw.isTrash),
  };
}

export function readNoteItem(raw: unknown): AppleNoteItem | null {
  if (!isObject(raw) || !appleNoteIdSchema.safeParse(raw.id).success) return null;
  return {
    id: raw.id as string,
    title: text(raw.title, 1_000),
    snippet: text(raw.snippet, 1_000),
    folderId: appleNoteFolderIdSchema.safeParse(raw.folderId).success ? (raw.folderId as string) : null,
    pinned: flag(raw.pinned),
    locked: flag(raw.locked),
    modifiedAt: instant(raw.modifiedAt),
    hasAttachments: flag(raw.hasAttachments),
  };
}

// ---- drive ----

/** Philotes' own word for the top of iCloud Drive; the bridge's name for it is never shown. */
export const DRIVE_ROOT_NAME = "iCloud Drive";
const DRIVE_NAME_MAX = 1_000;

const driveId = (v: unknown): string | null => (appleDriveIdSchema.safeParse(v).success ? (v as string) : null);

export function readDriveItem(raw: unknown): AppleDriveItem | null {
  const id = isObject(raw) ? driveId(raw.id) : null;
  if (!isObject(raw) || id === null || (raw.kind !== "folder" && raw.kind !== "file")) return null;
  const file = raw.kind === "file";
  return {
    id,
    name: text(raw.name, DRIVE_NAME_MAX),
    kind: raw.kind,
    size: file && typeof raw.size === "number" && Number.isSafeInteger(raw.size) && raw.size >= 0 ? raw.size : null,
    modifiedAt: instant(raw.modifiedAt),
    ext: file && typeof raw.ext === "string" && raw.ext ? raw.ext.slice(0, 32) : null,
    etag: appleDriveEtagSchema.safeParse(raw.etag).success ? (raw.etag as string) : null,
    openedAt: instant(raw.openedAt),
    expiresAt: instant(raw.expiresAt),
  };
}

/** A Drive listing (a folder, Recents, Recently Deleted): not paged by the bridge, so it is cut at the limit, not refused. */
export function readDriveItems(raw: unknown): { items: AppleDriveItem[]; dropped: number; truncated: boolean } {
  const list = listOf(raw);
  const max = APPLE_DRIVE_LIMITS.listMaxItems;
  const { items, dropped } = readAll(list.slice(0, max), readDriveItem);
  return { items, dropped, truncated: list.length > max };
}

/** The path from the top to `folder`; its last step must be the folder asked for. */
export function readDrivePath(raw: unknown, folder: string): AppleDrivePathStep[] {
  const steps = readAll(raw, (step) => {
    const id = isObject(step) ? driveId(step.id) : null;
    return id === null || !isObject(step) ? null : { id, name: id === APPLE_DRIVE_ROOT ? DRIVE_ROOT_NAME : text(step.name, DRIVE_NAME_MAX) };
  });
  if (steps.dropped > 0 || steps.items.at(-1)?.id !== folder || steps.items[0]?.id !== APPLE_DRIVE_ROOT) throw contractError();
  return steps.items;
}

const bytes = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

export const readDriveStorage = (raw: Raw): AppleDriveStorage => ({ usedBytes: bytes(raw.usedBytes), totalBytes: bytes(raw.totalBytes) });

// ---- photos ----

/** A Live Photo is a `photo` (its motion is not offered); names, places, people and captions are never read. */
export function readPhoto(raw: unknown): ApplePhoto | null {
  if (!isObject(raw) || !applePhotoIdSchema.safeParse(raw.id).success) return null;
  const video = raw.kind === "video";
  return {
    id: raw.id as string,
    takenAt: instant(raw.takenAt),
    kind: video ? "video" : "photo",
    width: count(raw.width),
    height: count(raw.height),
    durationMs: video && typeof raw.durationMs === "number" && Number.isSafeInteger(raw.durationMs) && raw.durationMs >= 0 ? raw.durationMs : null,
    favorite: flag(raw.favorite),
  };
}

export function readPhotoAlbum(raw: unknown): ApplePhotoAlbum | null {
  if (!isObject(raw) || !applePhotoAlbumIdSchema.safeParse(raw.id).success) return null;
  return { id: raw.id as string, name: text(raw.name, 500), count: count(raw.count) };
}

export const photoCursor = (v: unknown): string | null => (applePhotoCursorSchema.safeParse(v).success ? (v as string) : null);
