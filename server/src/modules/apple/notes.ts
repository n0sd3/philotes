// The owner's Apple Notes through the bridge: folders, list, search and reading, plus create, move, trash and
// restore. The bridge writes at Apple within the request and rereads before it answers; when Philotes' own
// deadline passes first, Philotes rereads once before reporting the change as unknown. Never a permanent delete.
import type {
  AppleNote,
  AppleNoteCreateInput,
  AppleNoteFiled,
  AppleNoteFolder,
  AppleNoteFolderAnswer,
  AppleNoteMoveInput,
  AppleNotePage,
  AppleNoteParams,
  AppleNoteRestoreInput,
} from "@philotes/shared";
import { appleNoteFolderIdSchema, appleNoteIdSchema } from "@philotes/shared";
import { BRIDGE_LIMITS, type BridgeContext, BridgeError } from "../../bridge/client.js";
import { contractError, noteReadOnly, toAppError, unconfirmed } from "../../bridge/errors.js";
import { noteHtml } from "../../bridge/noteHtml.js";
import type { BridgeRuntime } from "../../bridge/runtime.js";
import { cursor, instant, isObject, readAll, readNoteFolder, readNoteItem } from "../../bridge/shapes.js";
import { notFound, validationError } from "../../lib/errors.js";

/** Apple's own default folder ("Notes"), where a note goes when no folder is named. */
export const APPLE_DEFAULT_FOLDER = "DefaultFolder-CloudKit";

const notePath = (id: string) => `/notes/${encodeURIComponent(id)}`;

/** A route's `:id`; a malformed one is 404 NOT_FOUND, as for every route. */
function noteId(id: string): string {
  if (!appleNoteIdSchema.safeParse(id).success) throw notFound("Note");
  return id;
}

async function folders(bridge: BridgeRuntime, ctx?: BridgeContext): Promise<AppleNoteFolder[]> {
  const raw = await bridge.ask({ method: "GET", path: "/notes/folders", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.listMaxBytes }, "folder", ctx);
  if (!Array.isArray(raw)) throw contractError();
  const { items, dropped } = readAll(raw, readNoteFolder);
  if (dropped > 0) bridge.log.warn({ what: "note folder", dropped }, "bridge: items dropped by the allow-list");
  return items;
}

/** The note as the screens see it, from the bridge's detail (`GET /notes/{id}` and the write answers). */
function toNote(raw: unknown, inTrash: (folderId: string | null) => boolean, expectedId: string): AppleNote {
  const item = readNoteItem(raw);
  // The answer must be the note that was asked for: a read that authorises a write is never about another one.
  if (!item || !isObject(raw) || item.id !== expectedId) throw contractError();
  const text = !item.locked && typeof raw.body === "string" ? raw.body : null;
  // Cut before any per-unit work; the runs no longer fit the cut text, so it is built as plain text.
  const cut = text !== null && text.length > BRIDGE_LIMITS.noteTextMaxUnits;
  const built = text === null ? { html: null, attachmentCount: 0, truncated: false } : noteHtml(cut ? text.slice(0, BRIDGE_LIMITS.noteTextMaxUnits).replace(/[\uD800-\uDBFF]$/, "") : text, cut ? undefined : raw.runs);
  return { ...item, createdAt: instant(raw.createdAt), html: built.html, attachmentCount: built.attachmentCount, truncated: built.truncated || cut, inTrash: inTrash(item.folderId) };
}

const trashTest = (list: AppleNoteFolder[]) => (folderId: string | null) => list.some((f) => f.isTrash && f.id === folderId);

export async function listFolders(bridge: BridgeRuntime): Promise<AppleNoteFolderAnswer> {
  return { items: await folders(bridge) };
}

export async function listNotes(bridge: BridgeRuntime, params: AppleNoteParams): Promise<AppleNotePage> {
  const raw = await bridge.ask(
    { method: "GET", path: "/notes", query: { folder: params.folder, q: params.q, limit: BRIDGE_LIMITS.pageSize, cursor: params.cursor }, timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.listMaxBytes },
    "folder",
  );
  if (!isObject(raw)) throw contractError();
  const { items, dropped } = readAll(raw.items, readNoteItem);
  if (dropped > 0) bridge.log.warn({ what: "note", dropped }, "bridge: items dropped by the allow-list");
  return { items, nextCursor: cursor(raw.nextCursor) };
}

export async function getNote(bridge: BridgeRuntime, id: string): Promise<AppleNote> {
  const ctx = await bridge.open();
  const [raw, list] = await Promise.all([bridge.ask({ method: "GET", path: notePath(noteId(id)), timeoutMs: BRIDGE_LIMITS.readMs }, "note", ctx), folders(bridge, ctx)]);
  return toNote(raw, trashTest(list), id);
}

/** One reread of the bridge's copy after Philotes' deadline; null when the note is not there (or the read fails). */
async function reread(bridge: BridgeRuntime, ctx: BridgeContext, id: string): Promise<unknown> {
  try {
    return await bridge.send({ method: "GET", path: notePath(id), timeoutMs: BRIDGE_LIMITS.readMs }, ctx);
  } catch {
    return null;
  }
}

/** A note write: Philotes' deadline passing runs `settle` (one reread) instead of failing at once. */
async function write<T>(bridge: BridgeRuntime, ctx: BridgeContext, path: string, body: unknown, settle: () => Promise<T | null>): Promise<{ raw: unknown } | { settled: T }> {
  try {
    return { raw: await bridge.send({ method: "POST", path, body, timeoutMs: BRIDGE_LIMITS.noteWriteMs, maxBytes: BRIDGE_LIMITS.responseMaxBytes }, ctx) };
  } catch (error) {
    if (!(error instanceof BridgeError)) throw error;
    if (error.transport && error.code === "timeout") {
      const settled = await settle();
      if (settled === null) throw unconfirmed();
      return { settled };
    }
    throw toAppError(error, "note");
  }
}

export async function createNote(bridge: BridgeRuntime, input: AppleNoteCreateInput): Promise<AppleNote> {
  const body = input.text.replace(/\r\n?/g, "\n").replace(/￼/g, "");
  if (body.trim() === "") throw validationError("text", "Write something");
  const ctx = await bridge.open();
  const notInTrash = () => false;
  const out = await write(bridge, ctx, "/notes", { id: input.id, ...(input.folder ? { folder: input.folder } : {}), body }, async () => {
    const raw = await reread(bridge, ctx, input.id);
    return raw === null ? null : toNote(raw, notInTrash, input.id);
  });
  bridge.log.info("bridge: note created");
  return "settled" in out ? out.settled : toNote(out.raw, notInTrash, input.id);
}

type Filing = "move" | "trash" | "restore";

async function file(bridge: BridgeRuntime, id: string, how: Filing, folder: string | undefined): Promise<AppleNoteFiled> {
  const ctx = await bridge.open();
  const current = readNoteItem(await bridge.ask({ method: "GET", path: notePath(noteId(id)), timeoutMs: BRIDGE_LIMITS.readMs }, "note", ctx));
  if (current?.id !== id) throw contractError();
  // Locked notes are refused here, before anything is sent for writing.
  if (current.locked) throw noteReadOnly("locked");
  const body = how === "move" ? { folder } : how === "restore" ? (folder ? { folder } : {}) : undefined;
  const target = how === "restore" ? (folder ?? APPLE_DEFAULT_FOLDER) : folder;
  const out = await write(bridge, ctx, `${notePath(id)}/${how}`, body, async () => {
    const after = readNoteItem(await reread(bridge, ctx, id));
    if (after?.id !== id || !after.folderId) return null;
    if (how === "trash") return (await folders(bridge, ctx).catch(() => [])).some((f) => f.isTrash && f.id === after.folderId) ? after.folderId : null;
    return after.folderId === target ? after.folderId : null;
  });
  const folderId = "settled" in out ? out.settled : isObject(out.raw) ? out.raw.folderId : null;
  if (!appleNoteFolderIdSchema.safeParse(folderId).success) throw contractError();
  bridge.log.info({ how }, "bridge: note filed");
  return { folderId: folderId as string };
}

export const moveNote = (bridge: BridgeRuntime, id: string, input: AppleNoteMoveInput) => file(bridge, id, "move", input.folder);
export const trashNote = (bridge: BridgeRuntime, id: string) => file(bridge, id, "trash", undefined);
export const restoreNote = (bridge: BridgeRuntime, id: string, input: AppleNoteRestoreInput) => file(bridge, id, "restore", input.folder);
