// The owner's iCloud Photos through the bridge, read only: counts and albums, the library by view, an album's photos
// (all from the bridge's copy), and the bytes of a thumbnail, a full image or the original. Nothing is uploaded,
// changed or deleted. File names, places, people and album names are never logged.
import type { ApplePhotoAlbumParams, ApplePhotoCounts, ApplePhotoPage, ApplePhotoParams } from "@philotes/shared";
import { applePhotoAlbumIdSchema, applePhotoIdSchema } from "@philotes/shared";
import { BRIDGE_LIMITS, BridgeError } from "../../bridge/client.js";
import { contractError, toAppError } from "../../bridge/errors.js";
import type { BridgeRuntime } from "../../bridge/runtime.js";
import { count, isObject, listOf, photoCursor, readAll, readPhoto, readPhotoAlbum } from "../../bridge/shapes.js";
import { bridgeStream, type BridgeStreamAnswer } from "../../bridge/stream.js";
import { notFound } from "../../lib/errors.js";

export function photoId(id: string): string {
  if (!applePhotoIdSchema.safeParse(id).success) throw notFound("Photo");
  return id;
}

function albumId(id: string): string {
  if (!applePhotoAlbumIdSchema.safeParse(id).success) throw notFound("Album");
  return id;
}

export async function counts(bridge: BridgeRuntime): Promise<ApplePhotoCounts> {
  const raw = await bridge.ask({ method: "GET", path: "/photos/counts", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.listMaxBytes }, "album");
  if (!isObject(raw)) throw contractError();
  const albums = readAll(listOf(raw.albums), readPhotoAlbum);
  if (albums.dropped > 0) bridge.log.warn({ what: "photo album", dropped: albums.dropped }, "bridge: items dropped by the allow-list");
  return { all: count(raw.all), favorites: count(raw.favorites), videos: count(raw.videos), screenshots: count(raw.screenshots), albums: albums.items };
}

async function page(bridge: BridgeRuntime, path: string, query: Record<string, string | number | undefined>, what: "photo" | "album"): Promise<ApplePhotoPage> {
  const raw = await bridge.ask({ method: "GET", path, query: { ...query, limit: BRIDGE_LIMITS.pageSize }, timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.listMaxBytes }, what);
  if (!isObject(raw)) throw contractError();
  // A page was asked with limit=50: more is outside the contract.
  const { items, dropped } = readAll(listOf(raw.items), readPhoto, BRIDGE_LIMITS.pageSize);
  if (dropped > 0) bridge.log.warn({ what: "photo", dropped }, "bridge: items dropped by the allow-list");
  return { items, nextCursor: photoCursor(raw.nextCursor) };
}

export const library = (bridge: BridgeRuntime, params: ApplePhotoParams) => page(bridge, "/photos", { view: params.view, cursor: params.cursor }, "photo");

export const album = (bridge: BridgeRuntime, id: string, params: ApplePhotoAlbumParams) =>
  page(bridge, `/photos/albums/${encodeURIComponent(albumId(id))}`, { cursor: params.cursor }, "album");

export type PhotoBytes = "thumb" | "full" | "original";

const LIMITS: Record<PhotoBytes, () => { timeoutMs: number; maxBytes: number }> = {
  thumb: () => ({ timeoutMs: BRIDGE_LIMITS.thumbMs, maxBytes: BRIDGE_LIMITS.thumbMaxBytes }),
  full: () => ({ timeoutMs: BRIDGE_LIMITS.fullMs, maxBytes: BRIDGE_LIMITS.fullMaxBytes }),
  original: () => ({ timeoutMs: BRIDGE_LIMITS.downloadMs, maxBytes: BRIDGE_LIMITS.downloadMaxBytes }),
};

export async function photoBytes(bridge: BridgeRuntime, id: string, which: PhotoBytes, cancel: AbortSignal, size?: "s" | "m"): Promise<BridgeStreamAnswer> {
  const path = `/photos/${encodeURIComponent(photoId(id))}/${which}`;
  const ctx = await bridge.open();
  try {
    return await bridgeStream(ctx, { path, query: size ? { size } : undefined, ...LIMITS[which](), cancel });
  } catch (error) {
    if (error instanceof BridgeError) throw toAppError(error, "photo");
    throw error;
  }
}

