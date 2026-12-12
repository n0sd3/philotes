// Pure helpers of the apple screens: what a data page shows for a status, how rows nest, how a form turns into a request.
import type {
  AppleChallenge,
  AppleNoteFolder,
  AppleReminder,
  AppleReminderDetail,
  AppleReminderUpdateInput,
  ApplePriority,
  AppleService,
  AppleState,
  AppleStatus,
} from "@philotes/shared";
import type { TFunction } from "i18next";
import { formatDay } from "../dates/format";

/** Apple's own default folder; the server treats an absent `folder` as this one. */
export const DEFAULT_FOLDER_ID = "DefaultFolder-CloudKit";

/** The folder's name as the owner reads it everywhere: the bridge's raw names for Apple's default and trash folders are English. */
export const folderLabel = (t: TFunction, f: Pick<AppleNoteFolder, "id" | "name" | "isTrash">) =>
  f.isTrash ? t("apple.notes.trashFolder") : f.id === DEFAULT_FOLDER_ID ? t("apple.notes.defaultFolder") : f.name;

/** `crypto.randomUUID` exists only in secure contexts: a plain-HTTP address still has `getRandomValues`. */
export function newUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The id of a new note, in the form Apple uses. */
export const newNoteId = () => newUuid().toUpperCase();

// ---- what a data page shows ----

const BLOCKED: readonly AppleState[] = ["link_unreadable", "unreachable", "token_refused", "owned_elsewhere", "signed_out", "awaiting_code"];
const STALE: readonly AppleState[] = ["needs_code", "needs_sign_in", "away"];

export type Gate =
  | { kind: "not_linked" }
  | { kind: "blocked"; state: AppleState }
  | { kind: "not_offered" }
  | { kind: "first_sync" }
  /** The data loads; `warn` says the bridge answers from its last copy (a session that needs a sign-in, or Apple not answering). */
  | { kind: "ready"; warn: AppleState | null };

export function gateOf(status: AppleStatus, service: AppleService): Gate {
  const { state } = status;
  if (state === "not_linked") return { kind: "not_linked" };
  if (BLOCKED.includes(state)) return { kind: "blocked", state };
  if (!status.offered[service] && state === "alive") return { kind: "not_offered" };
  if (status.sync[service]?.phase === "first_sync") return { kind: "first_sync" };
  return { kind: "ready", warn: STALE.includes(state) ? state : null };
}

/** An error whose answer tells the page to look at the session again. */
export const SESSION_ERRORS = ["APPLE_SIGNED_OUT", "APPLE_BRIDGE_TOKEN_REFUSED", "APPLE_BRIDGE_OWNED", "APPLE_BRIDGE_UNREACHABLE"];

// ---- reminders ----

export type ReminderRow = { reminder: AppleReminder; depth: 0 | 1; orphan: boolean };

/** The flat list with every subtask under its parent when both are loaded; a subtask whose parent is not loaded stays alone. */
export function nestRows(items: AppleReminder[]): ReminderRow[] {
  const ids = new Set(items.map((r) => r.id));
  const children = new Map<string, AppleReminder[]>();
  for (const r of items) {
    if (r.parentId && ids.has(r.parentId)) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  }
  const rows: ReminderRow[] = [];
  for (const r of items) {
    if (r.parentId && ids.has(r.parentId)) continue;
    rows.push({ reminder: r, depth: 0, orphan: r.parentId !== null });
    for (const child of children.get(r.id) ?? []) rows.push({ reminder: child, depth: 1, orphan: false });
  }
  return rows;
}

/** "!", "!!", "!!!" for low, medium, high; nothing for none. */
export const priorityMarks = (priority: ApplePriority) => ({ none: "", low: "!", medium: "!!", high: "!!!" })[priority];

/** The due date as Apple wrote it (all-day) or in the account zone, with the time when there is one; null without a due date. */
export function dueText(reminder: Pick<AppleReminder, "dueDate" | "dueTime">, locale: string): string | null {
  if (!reminder.dueDate) return null;
  const day = formatDay(reminder.dueDate, locale, { dateStyle: "medium" });
  return reminder.dueTime ? `${day} ${reminder.dueTime}` : day;
}

export type ReminderValues = { listId: string; title: string; notes: string; date: string; time: string; priority: ApplePriority };

export const dueOf = (values: Pick<ReminderValues, "date" | "time">) => (values.date ? { date: values.date, time: values.time || null } : null);

export function valuesOf(detail: AppleReminderDetail | null, defaultListId: string): ReminderValues {
  return {
    listId: detail?.listId ?? defaultListId,
    title: detail?.title ?? "",
    notes: detail?.notes ?? "",
    date: detail?.dueDate ?? "",
    time: detail?.dueTime ?? "",
    priority: detail?.priority ?? "none",
  };
}

/** Only the fields that differ from what the owner saw, plus the version they were based on; null when nothing changed. */
export function reminderChanges(detail: AppleReminderDetail, values: ReminderValues): AppleReminderUpdateInput | null {
  if (detail.etag === null) return null;
  const change: Record<string, unknown> = {};
  if (values.title.trim() !== detail.title.trim()) change.title = values.title;
  if ((values.notes.trim() || null) !== (detail.notes.trim() || null)) change.notes = values.notes.trim() || null;
  const before = valuesOf(detail, "");
  if (values.date !== before.date || (values.date !== "" && values.time !== before.time)) change.due = dueOf(values);
  if (values.priority !== detail.priority) change.priority = values.priority;
  return Object.keys(change).length === 0 ? null : ({ baseEtag: detail.etag, ...change } as AppleReminderUpdateInput);
}

// ---- notes ----

export type FolderRow = { folder: AppleNoteFolder; depth: number };

/** Folders in the bridge's order, each followed by its children (indented), with Recently Deleted last. */
export function folderRows(folders: AppleNoteFolder[]): FolderRow[] {
  const real = folders.filter((f) => !f.isTrash);
  const ids = new Set(real.map((f) => f.id));
  const rows: FolderRow[] = [];
  const seen = new Set<string>();
  const add = (folder: AppleNoteFolder, depth: number) => {
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    rows.push({ folder, depth });
    for (const child of real) if (child.parentId === folder.id) add(child, depth + 1);
  };
  for (const folder of real) if (folder.parentId === null || !ids.has(folder.parentId)) add(folder, 0);
  // A cycle of parents (never expected) would leave folders out: list them flat rather than hide them.
  for (const folder of real) add(folder, 0);
  for (const folder of folders) if (folder.isTrash) rows.push({ folder, depth: 0 });
  return rows;
}

/** Folders a note can be filed in: not Recently Deleted, and not the one it is in. */
export const targetFolders = (folders: AppleNoteFolder[], currentId: string | null) => folderRows(folders).filter((r) => !r.folder.isTrash && r.folder.id !== currentId);

// ---- sign-in ----

/** After a reload the bridge still waits for a code but the challenge is lost: one device, no phones. */
export const unknownChallenge: AppleChallenge = { trustedDevices: 1, tooManyCodes: false, securityKey: false, phones: [] };
