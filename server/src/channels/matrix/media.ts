// Media of the Matrix channels: streamed download into host.storeMedia, upload, and the names files are stored under.
import { extname } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { mimeEssence } from "../../lib/media.js";
import type { ChannelHost } from "../types.js";
import { fetchOk, MatrixHttpError, request } from "./http.js";
import { MATRIX_LIMITS } from "./networks.js";

// The stored name decides how the file would be treated if ever served by name: the extension comes from this
// list by type, never from the sender (an "x.html" or "x.svg" would be stored as executable content).
const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/3gpp": ".3gp",
  "video/x-matroska": ".mkv",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/webm": ".webm",
  "audio/amr": ".amr",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/vnd.oasis.opendocument.presentation": ".odp",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/zip": ".zip",
  "application/x-7z-compressed": ".7z",
  "application/vnd.rar": ".rar",
};
const SAFE_EXTENSIONS = new Set(Object.values(EXTENSION_BY_MIME));

/** Extension by type from the allow-list; the sender's name only when the type says nothing, and only a listed one. */
export function safeExtension(mime: string | null | undefined, senderName: string | null | undefined): string {
  const type = mimeEssence(mime ?? "");
  const byType = EXTENSION_BY_MIME[type];
  if (byType) return byType;
  if (!type || type === "application/octet-stream") {
    const fromName = extname(senderName ?? "").toLowerCase();
    if (SAFE_EXTENSIONS.has(fromName)) return fromName;
  }
  return ".bin";
}

/** The sender's name without its extension, plus the safe extension. */
export function storedFileName(mime: string | null | undefined, senderName: string | null | undefined): string {
  const name = (senderName ?? "").trim();
  const base = name.slice(0, name.length - extname(name).length).trim() || "file";
  return base + safeExtension(mime, name);
}

const MXC = /^mxc:\/\/([A-Za-z0-9.:-]+)\/([A-Za-z0-9_-]+)$/;

export const isMxc = (value: unknown): value is string => typeof value === "string" && MXC.test(value);

type Session = { homeserverUrl: string; token: string; signal?: AbortSignal };

/**
 * Streams an `mxc://` file into the media store. Throws MatrixHttpError on HTTP failures (a 4xx is "not available",
 * anything else infrastructure) and the store's 413 when the file is over MEDIA_MAX_BYTES.
 */
export async function downloadInto(
  session: Session,
  host: ChannelHost,
  mxc: string,
  meta: { chatId: string; mime?: string | null; name?: string | null },
): Promise<{ mediaId: string; mime: string; name: string }> {
  const match = MXC.exec(mxc);
  if (!match) throw new MatrixHttpError("GET", "/_matrix/client/v1/media/download/{server}/{media}", 404, "BAD_MXC");
  const body = new AbortController();
  const res = await fetchOk({
    base: session.homeserverUrl,
    path: "/_matrix/client/v1/media/download/{server}/{media}",
    params: { server: match[1]!, media: match[2]! },
    token: session.token,
    timeoutMs: MATRIX_LIMITS.mediaHeadersMs,
    signal: session.signal ? AbortSignal.any([session.signal, body.signal]) : body.signal,
  });
  const mime = mimeEssence(res.headers.get("content-type") || meta.mime || "") || "application/octet-stream";
  const name = storedFileName(mime, meta.name);
  if (!res.body) throw new MatrixHttpError("GET", "/_matrix/client/v1/media/download/{server}/{media}", res.status, "NO_BODY");
  const timer = setTimeout(() => body.abort(), MATRIX_LIMITS.mediaBodyMs);
  try {
    const stored = await host.storeMedia(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), { chatId: meta.chatId, mime, name });
    return { mediaId: stored.mediaId, mime, name };
  } catch (error) {
    // The body broke off mid-way (undici reports "terminated"): the network, not the file.
    const brokeOff = body.signal.aborted || (error as Error).name === "AbortError" || (error as Error).message === "terminated";
    if (!brokeOff || session.signal?.aborted) throw error;
    throw new MatrixHttpError("GET", "/_matrix/client/v1/media/download/{server}/{media}", null, null, body.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
  }
}

export async function upload(session: Session, bytes: Uint8Array, mime: string, name: string): Promise<string> {
  const res = await request<{ content_uri?: string }>({
    base: session.homeserverUrl,
    method: "POST",
    path: "/_matrix/media/v3/upload",
    query: { filename: name },
    token: session.token,
    headers: { "content-type": mime },
    body: bytes,
    timeoutMs: MATRIX_LIMITS.mediaHeadersMs,
    signal: session.signal,
  });
  if (!isMxc(res.content_uri)) throw new MatrixHttpError("POST", "/_matrix/media/v3/upload", 200, "NO_CONTENT_URI");
  return res.content_uri;
}
