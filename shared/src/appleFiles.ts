// API contract of the "apple" feature, v0.7: the owner's iCloud Drive and iCloud Photos, read (and, for Drive, changed)
// live through the iCloud bridge. Nothing of Drive or Photos is stored in Philotes, in its database or on its disk:
// listings are asked for on every read, and file and image bytes are streamed through (docs/ARCHITECTURE.md, v0.7).
import { z } from "zod";

// ---- ids ----

/** Bytes of `v` in UTF-8 (the bridge counts its limits in bytes; `shared` has no TextEncoder). */
function utf8Length(v: string): number {
  let n = 0;
  for (const c of v) {
    const cp = c.codePointAt(0)!;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

/** A C0 or C1 control character (what the bridge refuses in an id, a name or an etag). */
const isControl = (c: string) => {
  const cp = c.codePointAt(0)!;
  return cp < 0x20 || (cp >= 0x7f && cp <= 0x9f);
};

/** An id the bridge gives that travels in a path (encoded): at most `max` UTF-8 bytes, no slash, backslash or control character, not "." or "..". */
const pathIdSchema = (max: number) =>
  z
    .string()
    .min(1)
    .refine((v) => utf8Length(v) <= max && v !== "." && v !== ".." && ![...v].some((c) => c === "/" || c === "\\" || isControl(c)), { message: "Not an id" });

/** A Drive file or folder (`FOLDER::com.apple.CloudDocs::<uuid>`, `FILE::…`), or `root`. */
export const appleDriveIdSchema = pathIdSchema(256);
/** The id of the top of iCloud Drive in the bridge's API. Screens label it with Philotes' own word, never the bridge's name. */
export const APPLE_DRIVE_ROOT = "root";
export const applePhotoIdSchema = pathIdSchema(128);
export const applePhotoAlbumIdSchema = pathIdSchema(128);

// ---- drive ----

export const APPLE_DRIVE_LIMITS = {
  /** The bridge's own cap on an uploaded file (decimal, as iCloud shows sizes). The screen refuses a bigger file before sending. */
  uploadMaxBytes: 50_000_000,
  /** The most Philotes streams in one download; the screen offers no download for a bigger file. */
  downloadMaxBytes: 4 * 1024 ** 3,
  /** Items shown of one folder, Recents or Recently Deleted (the bridge does not page them): the rest is cut, with `truncated`. */
  listMaxItems: 500,
  nameMaxChars: 255,
} as const;

/** The upload's file name travels in this header, percent-encoded UTF-8 (`encodeURIComponent`), never in the URL. */
export const APPLE_DRIVE_UPLOAD_NAME_HEADER = "x-philotes-file-name";

/** The version of an item as the owner saw it; sent back with every change, compared by the bridge with Apple's. */
export const appleDriveEtagSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((v) => ![...v].some(isControl), { message: "Not a version" });

/**
 * A file or folder name as iCloud takes it: trimmed and composed (NFC: a Mac sends accents decomposed), 1 to 255
 * characters and at most 255 UTF-8 bytes, not starting with ".", without ":", "/" or a control character.
 */
export const appleDriveNameSchema = z
  .string()
  .transform((v) => v.trim().normalize("NFC"))
  .pipe(
    z
      .string()
      .min(1)
      .max(APPLE_DRIVE_LIMITS.nameMaxChars)
      .refine((v) => !v.startsWith("."), { message: "A name cannot start with a dot" })
      .refine((v) => ![...v].some((c) => c === ":" || c === "/" || isControl(c)), { message: "A name cannot hold : or /" })
      .refine((v) => utf8Length(v) <= 255, { message: "The name is too long" }),
  );

export const appleDriveKinds = ["folder", "file"] as const;

export const appleDriveItemSchema = z.object({
  id: appleDriveIdSchema,
  /** As Apple shows it (with the extension). Shown, never logged. */
  name: z.string(),
  kind: z.enum(appleDriveKinds),
  /** Bytes; null for a folder or when Apple does not say. */
  size: z.number().int().min(0).nullable(),
  modifiedAt: z.iso.datetime().nullable(),
  /** The extension Apple records for a file (lower or upper case, no dot); null for a folder. Chooses the icon only. */
  ext: z.string().nullable(),
  /** The version shown; every write sends it back. Null: the bridge gave none, so no write is offered on this item. */
  etag: appleDriveEtagSchema.nullable(),
  /** Recents only: when the owner last opened it. Null elsewhere. */
  openedAt: z.iso.datetime().nullable(),
  /** Recently Deleted only: when Apple deletes it for good. Null elsewhere. */
  expiresAt: z.iso.datetime().nullable(),
});
export type AppleDriveItem = z.infer<typeof appleDriveItemSchema>;

export const appleDrivePathStepSchema = z.object({ id: appleDriveIdSchema, name: z.string() });
export type AppleDrivePathStep = z.infer<typeof appleDrivePathStepSchema>;

/** GET /apple/drive/items?parent=: one folder (`root` when absent). */
export const appleDriveFolderParamsSchema = z.object({ parent: appleDriveIdSchema.default(APPLE_DRIVE_ROOT) });
export type AppleDriveFolderParams = z.infer<typeof appleDriveFolderParamsSchema>;

export type AppleDriveFolder = {
  /** From the top (`root`) to this folder, which is the last step. */
  path: AppleDrivePathStep[];
  /** Folders first, then files, by name (the bridge's order). */
  items: AppleDriveItem[];
  /** Apple did not answer just now: this is the bridge's last copy of the folder. */
  stale: boolean;
  /** The folder holds more than `listMaxItems`: only the first ones are listed. */
  truncated: boolean;
};

/** GET /apple/drive/recents (files, last opened first) and GET /apple/drive/trash (Recently Deleted). */
export type AppleDriveList = { items: AppleDriveItem[]; truncated: boolean };

/** GET /apple/drive/storage: the whole iCloud storage of the account (not only Drive). */
export type AppleDriveStorage = { usedBytes: number | null; totalBytes: number | null };

/** POST /apple/drive/folders → 201 AppleDriveItem. */
export const appleDriveCreateFolderInputSchema = z.object({ parent: appleDriveIdSchema, name: appleDriveNameSchema });
export type AppleDriveCreateFolderInput = z.input<typeof appleDriveCreateFolderInputSchema>;

/** POST /apple/drive/items/:id/rename → 204. */
export const appleDriveRenameInputSchema = z.object({ etag: appleDriveEtagSchema, name: appleDriveNameSchema });
export type AppleDriveRenameInput = z.input<typeof appleDriveRenameInputSchema>;

/** POST /apple/drive/items/:id/move → 204. Never Recently Deleted, the item itself, something inside it, or where it already is. */
export const appleDriveMoveInputSchema = z.object({ etag: appleDriveEtagSchema, destination: appleDriveIdSchema });
export type AppleDriveMoveInput = z.infer<typeof appleDriveMoveInputSchema>;

/** POST /apple/drive/items/:id/trash and POST /apple/drive/trash/:id/restore → 204. */
export const appleDriveEtagInputSchema = z.object({ etag: appleDriveEtagSchema });
export type AppleDriveEtagInput = z.infer<typeof appleDriveEtagInputSchema>;

/** POST /apple/drive/upload?parent=: the body is the file itself (`application/octet-stream`); the name is in the header above. → 201 AppleDriveItem. */
export const appleDriveUploadParamsSchema = z.object({ parent: appleDriveIdSchema });
export type AppleDriveUploadParams = z.infer<typeof appleDriveUploadParamsSchema>;

// ---- photos ----

/** Apple's library views: `all` is the whole library (photos and videos, newest first). */
export const applePhotoViews = ["all", "favorites", "videos", "screenshots"] as const;
export const applePhotoViewSchema = z.enum(applePhotoViews);
export type ApplePhotoView = z.infer<typeof applePhotoViewSchema>;

/** The bridge's photo cursor (`v2:` and the hex of the last item's date and id), passed back as it came. */
export const applePhotoCursorSchema = z.string().min(1).max(1000).regex(/^[\x21-\x7e]+$/);

/** GET /apple/photos. */
export const applePhotoParamsSchema = z.object({ view: applePhotoViewSchema.default("all"), cursor: applePhotoCursorSchema.optional() });
export type ApplePhotoParams = z.infer<typeof applePhotoParamsSchema>;

/** GET /apple/photos/albums/:id. */
export const applePhotoAlbumParamsSchema = z.object({ cursor: applePhotoCursorSchema.optional() });
export type ApplePhotoAlbumParams = z.infer<typeof applePhotoAlbumParamsSchema>;

/** GET /apple/photos/:id/thumb?size=: `s` for the grid, `m` for the viewer's placeholder. */
export const applePhotoThumbSizes = ["s", "m"] as const;
export const applePhotoThumbParamsSchema = z.object({ size: z.enum(applePhotoThumbSizes).default("s") });
export type ApplePhotoThumbParams = z.infer<typeof applePhotoThumbParamsSchema>;

export const applePhotoSchema = z.object({
  id: applePhotoIdSchema,
  takenAt: z.iso.datetime().nullable(),
  /** A Live Photo is a `photo` (its motion is not offered by the bridge). */
  kind: z.enum(["photo", "video"]),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  /** Videos only. */
  durationMs: z.number().int().min(0).nullable(),
  favorite: z.boolean(),
});
export type ApplePhoto = z.infer<typeof applePhotoSchema>;

/** GET /apple/photos and GET /apple/photos/albums/:id: pages of at most 50, newest first (an album: the album's order). */
export type ApplePhotoPage = { items: ApplePhoto[]; nextCursor: string | null };

export const applePhotoAlbumSchema = z.object({ id: applePhotoAlbumIdSchema, name: z.string(), count: z.number().int().min(0) });
export type ApplePhotoAlbum = z.infer<typeof applePhotoAlbumSchema>;

/** GET /apple/photos/counts: the size of each view, and the albums (album folders are not listed). */
export type ApplePhotoCounts = { all: number; favorites: number; videos: number; screenshots: number; albums: ApplePhotoAlbum[] };

// ---- bytes ----

/**
 * The only types Philotes serves inline (thumbnails and full images), each sent with exactly this text. A thumbnail or
 * full image of any other type is refused before its first byte; downloads are always `application/octet-stream`.
 */
export const APPLE_INLINE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/heic"] as const;
