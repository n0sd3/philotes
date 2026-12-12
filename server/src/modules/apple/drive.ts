// The owner's iCloud Drive through the bridge: folders, Recents, Recently Deleted and storage read live, and six
// writes that reach the real iCloud Drive (create folder, rename, move, move to Recently Deleted, restore, upload).
// Every write but create and upload sends the version the owner saw; the bridge checks it against Apple and never
// replaces a name, which is what makes a retry safe. Nothing is ever deleted for good. Names are never logged.
import type {
  AppleDriveCreateFolderInput,
  AppleDriveEtagInput,
  AppleDriveFolder,
  AppleDriveFolderParams,
  AppleDriveItem,
  AppleDriveList,
  AppleDriveMoveInput,
  AppleDriveRenameInput,
  AppleDriveStorage,
} from "@philotes/shared";
import { appleDriveIdSchema } from "@philotes/shared";
import type { Readable } from "node:stream";
import { BRIDGE_LIMITS, BridgeError } from "../../bridge/client.js";
import { contractError, toAppError, unconfirmed } from "../../bridge/errors.js";
import type { BridgeRuntime } from "../../bridge/runtime.js";
import { flag, isObject, readDriveItem, readDriveItems, readDrivePath, readDriveStorage } from "../../bridge/shapes.js";
import { bridgeStream, bridgeUpload, type BridgeStreamAnswer } from "../../bridge/stream.js";
import { notFound } from "../../lib/errors.js";

const itemPath = (id: string) => `/drive/items/${encodeURIComponent(id)}`;

/** A route's `:id`; a malformed one is 404 NOT_FOUND, as for every route. */
export function driveId(id: string): string {
  if (!appleDriveIdSchema.safeParse(id).success) throw notFound("Item");
  return id;
}

function listed(bridge: BridgeRuntime, raw: unknown): { items: AppleDriveItem[]; truncated: boolean } {
  const { items, dropped, truncated } = readDriveItems(raw);
  if (dropped > 0) bridge.log.warn({ what: "drive item", dropped }, "bridge: items dropped by the allow-list");
  return { items, truncated };
}

const read = (bridge: BridgeRuntime, path: string, query?: Record<string, string>, maxBytes = BRIDGE_LIMITS.pageMaxBytes) =>
  bridge.ask({ method: "GET", path, query, timeoutMs: BRIDGE_LIMITS.driveReadMs, maxBytes }, "folder");

export async function listFolder(bridge: BridgeRuntime, params: AppleDriveFolderParams): Promise<AppleDriveFolder> {
  const raw = await read(bridge, "/drive/items", { parent: params.parent });
  if (!isObject(raw)) throw contractError();
  // The answer must be the folder that was asked for.
  const path = readDrivePath(raw.path, params.parent);
  return { path, ...listed(bridge, raw.items), stale: flag(raw.stale) };
}

/** Recents (files, last opened first) or Recently Deleted: Apple is asked on every call. */
export async function listLive(bridge: BridgeRuntime, which: "recents" | "trash"): Promise<AppleDriveList> {
  const raw = await read(bridge, `/drive/${which}`);
  if (!isObject(raw)) throw contractError();
  return listed(bridge, raw.items);
}

export async function storage(bridge: BridgeRuntime): Promise<AppleDriveStorage> {
  const raw = await read(bridge, "/drive/storage", undefined, BRIDGE_LIMITS.smallMaxBytes);
  if (!isObject(raw)) throw contractError();
  return readDriveStorage(raw);
}

/** A write: "may have happened" answers (and Philotes' own deadline) are 504, never "nothing changed". */
async function write(bridge: BridgeRuntime, path: string, body: unknown, how: string, what: "item" | "folder"): Promise<unknown> {
  let raw: unknown;
  try {
    raw = await bridge.send({ method: "POST", path, body, timeoutMs: BRIDGE_LIMITS.driveWriteMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes });
  } catch (error) {
    if (!(error instanceof BridgeError)) throw error;
    if (error.transport && error.code === "timeout") throw unconfirmed();
    throw toAppError(error, what, true);
  }
  bridge.log.info({ how }, "bridge: drive changed");
  return raw;
}

/** The item a create or an upload answers: of the kind made, with the name sent (and the size sent). */
function made(raw: unknown, kind: "folder" | "file", name: string, size?: number): AppleDriveItem {
  const item = isObject(raw) ? readDriveItem(raw.item) : null;
  if (!item || item.kind !== kind || item.name.normalize("NFC") !== name || (size !== undefined && item.size !== size)) throw contractError();
  return item;
}

export async function createFolder(bridge: BridgeRuntime, input: AppleDriveCreateFolderInput): Promise<AppleDriveItem> {
  // The schema has trimmed and composed the name (NFC).
  return made(await write(bridge, "/drive/folders", { parent: input.parent, name: input.name }, "create folder", "folder"), "folder", input.name);
}

export async function rename(bridge: BridgeRuntime, id: string, input: AppleDriveRenameInput): Promise<void> {
  await write(bridge, `${itemPath(driveId(id))}/rename`, { etag: input.etag, name: input.name }, "rename", "item");
}

export async function move(bridge: BridgeRuntime, id: string, input: AppleDriveMoveInput): Promise<void> {
  // The bridge's not_found does not say whether the item or the destination is missing: both are "item".
  await write(bridge, `${itemPath(driveId(id))}/move`, { etag: input.etag, destination: input.destination }, "move", "item");
}

/** To Apple's Recently Deleted (kept about 30 days); there is no other delete. */
export async function trash(bridge: BridgeRuntime, id: string, input: AppleDriveEtagInput): Promise<void> {
  await write(bridge, `${itemPath(driveId(id))}/trash`, { etag: input.etag }, "trash", "item");
}

export async function restore(bridge: BridgeRuntime, id: string, input: AppleDriveEtagInput): Promise<void> {
  await write(bridge, `/drive/trash/${encodeURIComponent(driveId(id))}/restore`, { etag: input.etag }, "restore", "item");
}

/** One file into `parent`, its bytes passed on as they arrive (never held whole, never on Philotes' disk). */
export async function upload(bridge: BridgeRuntime, parent: string, name: string, length: number, source: Readable): Promise<AppleDriveItem> {
  const ctx = await bridge.open();
  let raw: unknown;
  try {
    raw = await bridgeUpload(ctx, { path: "/drive/upload", query: { parent, name }, source, length });
  } catch (error) {
    if (error instanceof BridgeError) throw toAppError(error, "folder", true);
    throw error;
  }
  bridge.log.info({ how: "upload" }, "bridge: drive changed");
  return made(raw, "file", name, length);
}

export async function download(bridge: BridgeRuntime, id: string, cancel: AbortSignal): Promise<BridgeStreamAnswer> {
  const path = `${itemPath(driveId(id))}/download`;
  const ctx = await bridge.open();
  try {
    return await bridgeStream(ctx, { path, timeoutMs: BRIDGE_LIMITS.downloadMs, maxBytes: BRIDGE_LIMITS.downloadMaxBytes, cancel });
  } catch (error) {
    if (error instanceof BridgeError) throw toAppError(error, "item");
    throw error;
  }
}
