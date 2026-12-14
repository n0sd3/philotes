// Media bytes live on disk under DATA_DIR/media/<conversation id>/<random>/<sanitized name>; the database keeps
// only the relative path. Files are served only through GET /api/v1/media/:id.
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Db } from "../db/client.js";
import { mediaFiles } from "../db/schema.js";
import { AppError } from "./errors.js";
import { ByteCap } from "./stream.js";

export type MediaConfig = { dataDir: string; maxBytes: number };

export type MediaMeta = {
  mime: string;
  name?: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
};

const mediaRoot = (config: MediaConfig) => resolve(config.dataDir, "media");

/**
 * A name safe to use as one path segment on every platform (a data folder may move between machines): no
 * separators, no "..", no control or invisible format characters, none of Windows' < > : " | ? *, no trailing dots
 * or spaces, and never a Windows device name (CON, NUL, COM1... with or without an extension).
 */
export function sanitizeFileName(name: string | null | undefined): string {
  const base = (name ?? "").split(/[/\\]/).pop() ?? "";
  const clean = trimEnds(
    base
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .replace(/[<>:"|?*]/g, "_")
      .replace(/\.{2,}/g, "."),
  );
  // Cut first, trim again: the cut can expose a dot or a space at the start.
  const short = trimEnds(keepTailBytes(clean, NAME_MAX_BYTES)) || "file";
  return WINDOWS_DEVICE.test(short) ? `_${short}` : short;
}

const trimEnds = (text: string) => text.replace(/^[.\s]+|[.\s]+$/g, "");

// Windows opens a device instead of a file for these names, whatever the extension and case ("nul.txt", "Com1 .log").
const WINDOWS_DEVICE = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])\s*(\.|$)/i;

/** File systems cap a name at 255 bytes (not characters); this leaves room and stays below it. */
const NAME_MAX_BYTES = 200;

/** The end of `text` (where the extension is) in at most `max` UTF-8 bytes, cut between characters. */
function keepTailBytes(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  const chars = [...text];
  let bytes = 0;
  let start = chars.length;
  while (start > 0) {
    const size = Buffer.byteLength(chars[start - 1]!);
    if (bytes + size > max) break;
    bytes += size;
    start--;
  }
  return chars.slice(start).join("");
}

/** Streams a file of a conversation to disk (the cap enforced while reading) and records it. */
export async function storeMedia(
  db: Db,
  config: MediaConfig,
  conversationId: string,
  stream: Readable,
  meta: MediaMeta,
): Promise<{ mediaId: string; size: number }> {
  const dir = posix.join(conversationId, randomBytes(8).toString("hex"));
  const name = sanitizeFileName(meta.name);
  const absoluteDir = join(mediaRoot(config), dir);
  const cap = new ByteCap(config.maxBytes, (max) => new AppError(413, "PAYLOAD_TOO_LARGE", "File too large", { max }));
  // A file whose row was never written could not be found or deleted later: any failure removes it.
  try {
    await mkdir(absoluteDir, { recursive: true });
    await pipeline(stream, cap, createWriteStream(join(absoluteDir, name), { flags: "wx" }));
    const [row] = await db
      .insert(mediaFiles)
      .values({
        conversationId,
        path: posix.join(dir, name),
        mime: meta.mime || "application/octet-stream",
        size: cap.size,
        name: meta.name ? name : null,
        width: meta.width ?? null,
        height: meta.height ?? null,
        durationMs: meta.durationMs ?? null,
      })
      .returning({ id: mediaFiles.id });
    return { mediaId: row!.id, size: cap.size };
  } catch (error) {
    await rm(absoluteDir, { recursive: true, force: true });
    throw error;
  }
}

/** Absolute path of a stored file; refuses anything that would leave the media directory. */
export function mediaPath(config: MediaConfig, relative: string): string {
  const root = mediaRoot(config);
  const full = resolve(root, relative);
  if (!full.startsWith(root + sep)) throw new AppError(404, "NOT_FOUND", "Media not found");
  return full;
}

/** Removes the files of conversations that are gone (their rows were deleted by cascade). */
export async function removeConversationMedia(config: MediaConfig, conversationIds: string[]): Promise<void> {
  await Promise.all(conversationIds.map((id) => rm(mediaPath(config, id), { recursive: true, force: true })));
}

const INLINE_TYPES = /^(image\/(png|jpeg|gif|webp|avif|heic|heif)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf)$/;

/** The type without its parameters: "audio/ogg; codecs=opus" → "audio/ogg". */
export function mimeEssence(mime: string): string {
  return mime.split(";")[0]!.trim().toLowerCase();
}

/** Types a browser may show inline; anything else (html, svg, scripts...) is served as a neutral download. */
export function isInlineType(mime: string): boolean {
  return INLINE_TYPES.test(mimeEssence(mime));
}

/** Types a browser renders or runs when opened (html, any xml/svg, scripts, css): never labelled as themselves in an attachment. */
export function isActiveType(mime: string): boolean {
  return /^text\/(html|xml|css)$|^application\/(xhtml\+xml|xml|css)$|\+xml$|(java|ecma)script/.test(mimeEssence(mime));
}

/** Kind of message for an uploaded file. */
export function mediaKindOf(mime: string): "image" | "video" | "audio" | "document" {
  const type = mimeEssence(mime);
  if (/^image\/(png|jpeg|gif|webp|avif|heic|heif)$/.test(type)) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}
