// An in-memory iCloud bridge behind a stub `fetch`, for the route tests (no network). It speaks the bridge's HTTP API
// as Philotes uses it: the token, the owner header, the session states, a sign-in with one fixed code, reminder lists,
// reminders with subtasks and etags, note folders, notes with formatting runs, the not-synced state and the error
// codes; and (v0.7) iCloud Drive with its writes and uploads, and iCloud Photos with images built in code. Every value
// is synthetic. Switches make it hang, trickle, overflow, redirect, answer non-JSON or fail, and cut, stall, stretch or
// mislabel a byte stream.
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { logSerializers as appLogSerializers } from "../app.js";
import { BRIDGE_LIMITS } from "../bridge/client.js";
import { type Inject, OWNER, useTestApp } from "./helpers.js";

export const STUB_BRIDGE_URL = "http://icloud-bridge:8080";
export const STUB_BRIDGE_TOKEN = "stub-bridge-token-0123456789abcdef-synthetic";
export const STUB_APPLE_ID = "owner.synthetic@example.test";
export const STUB_APPLE_PASSWORD = "Synthetic-Apple-Password-7Q";
export const STUB_ACCOUNT_NAME = "Synthetic Owner Name";
export const STUB_CODE = "123456";
export const TRASH_FOLDER = "TrashFolder-CloudKit";
export const DEFAULT_FOLDER = "DefaultFolder-CloudKit";

export type SessionState = "signed_out" | "awaiting_code" | "alive" | "away" | "needs_code" | "needs_sign_in";

export type StubReminder = {
  id: string;
  listId: string;
  parentId: string | null;
  title: string;
  notes: string | null;
  due: string | null;
  allDay: boolean;
  flagged: boolean;
  priority: number;
  completedAt: string | null;
  recurring: boolean;
  version: number;
  extra?: Record<string, unknown>;
};

export type StubNote = {
  id: string;
  folderId: string;
  title: string;
  snippet: string;
  body: string | null;
  runs: unknown;
  locked: boolean;
  pinned: boolean;
  shared: boolean;
  modifiedAt: string;
  createdAt: string;
  extra?: Record<string, unknown>;
};

export type StubDriveItem = {
  id: string;
  parentId: string;
  name: string;
  kind: "folder" | "file";
  /** The file's bytes; null for a folder. */
  bytes: Buffer | null;
  /** The type the bridge declares on download (a hostile bridge may declare anything). */
  type: string;
  modifiedAt: string;
  version: number;
  /** In Recently Deleted since; null otherwise. */
  trashedAt: string | null;
  /** When it was last opened (Recents); null: not in Recents. */
  openedAt: string | null;
  /** Overrides the `Content-Disposition` of a download (null: none). */
  disposition?: string | null;
  extra?: Record<string, unknown>;
};

export type StubPhoto = {
  id: string;
  takenAt: string;
  kind: "photo" | "video";
  width: number;
  height: number;
  durationMs: number | null;
  favorite: boolean;
  screenshot: boolean;
  /** Apple's file name: only ever in the original's `Content-Disposition`. */
  filename: string;
  /** The photo has no full-size version. */
  noFull?: boolean;
};

export type StubCall = { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: unknown; url: string; redirect: RequestInit["redirect"] };

/** A switch applies to the requests whose `METHOD /decoded/path` it matches. */
type Match = RegExp | null;

export type BridgeStubState = {
  token: string;
  /** The owner header value the bridge has recorded; null before any sign-in. */
  owner: string | null;
  /** A stored session without an owner (made by the bridge's command line). */
  ownerUnknown: boolean;
  session: SessionState;
  appleId: string;
  password: string;
  /** Sign-in answers alive at once (a trusted session, no code needed). */
  trusted: boolean;
  trustedDevices: number;
  phones: Array<Record<string, unknown>>;
  smsTo: number | null;
  resends: number;
  accountName: string;
  offered: Services<boolean>;
  advancedProtectionWaiting: string[];
  synced: Services<boolean>;
  running: Services<boolean>;
  lastError: Services<unknown>;
  outbox: { pending: number; refusedCount: number } | null;
  syncAsks: string[];
  lists: Array<Record<string, unknown>>;
  reminders: Map<string, StubReminder>;
  clientRefs: Map<string, string>;
  folders: Array<{ id: string; name: string; parentId: string | null; isTrash: boolean; extra?: Record<string, unknown> }>;
  notes: Map<string, StubNote>;
  /** Requests to routes Philotes must never call (permanent deletes, saves, attachments, folders, Drive, Photos). */
  forbidden: string[];
  hang: Match;
  /** Starts a 200 answer and never ends it. */
  trickle: Match;
  /** A 200 answer that never stops growing. */
  oversize: Match;
  redirect: Match;
  nonJson: Match;
  networkError: Match;
  /** The connection breaks after the request went out (ECONNRESET). */
  resetError: Match;
  /** A proxy's own HTML page with a 5xx status. */
  htmlFailure: Match;
  /** A 200 that carries an `error` key. */
  okWithError: Match;
  /** A 404 without the bridge's error body (an older bridge). */
  missingRoute: Match;
  /** Does the work, then never answers (Philotes' deadline passes first). */
  writeThenHang: Match;
  /** Answers this error instead of doing anything. */
  failWith: { match: RegExp; status: number; error: string } | null;
  /** Answers 200 with this body instead of doing anything. */
  answerWith: { match: RegExp; body: unknown } | null;
  // ---- drive ----
  drive: Map<string, StubDriveItem>;
  /** Folders listed while alive: outside `alive` the bridge serves only their last copy (stale). */
  driveOpened: Set<string>;
  /** The bridge serves the folder from its copy because Apple did not answer. */
  driveStale: boolean;
  storage: { usedBytes: unknown; totalBytes: unknown };
  /** Files received whole, in order. */
  uploads: Array<{ parent: string; name: string; bytes: Buffer }>;
  /** Called with the running count each time a chunk of an upload arrives. */
  onUploadChunk: ((received: number) => void) | null;
  /** Does the write, then answers 504 `unconfirmed` (Apple acted, the bridge could not confirm). */
  writeUnconfirmed: Match;
  // ---- photos ----
  photos: StubPhoto[];
  albums: Array<{ id: string; name: string; photoIds: string[] }>;
  /** Thumbnails in the bridge's disk cache: served outside `alive`. */
  thumbCached: Set<string>;
  /** Digits of the photo cursor (the real one is the hex of a date and an id, often long). */
  cursorPad: number;
  // ---- byte streams ----
  /** The signal of every byte request, to see that the browser leaving stops it. */
  byteSignals: AbortSignal[];
  /** Sends the first half, then the stream fails. */
  cutBytes: Match;
  /** Sends the first half, then nothing, ever. */
  stallBytes: Match;
  /** Declares more bytes than it sends, and ends cleanly. */
  shortBytes: Match;
  /** No declared length, and the bytes never stop. */
  endlessBytes: Match;
  /** Declares this length whatever it sends. */
  declareLength: { match: RegExp; length: string } | null;
  /** Answers 206 (a Range Philotes never asks). */
  partial: Match;
  /** Declares this content type (and coding) instead of the real one. */
  byteType: { match: RegExp; type: string; encoding?: string } | null;
};

type Services<T> = { reminders: T; notes: T; drive: T; photos: T };
const ALL = <T>(v: T): Services<T> => ({ reminders: v, notes: v, drive: v, photos: v });

export const DRIVE = {
  taxes: "FOLDER::com.apple.CloudDocs::0A0A0A0A-0000-4000-8000-00000000000A",
  receipts: "FOLDER::com.apple.CloudDocs::0B0B0B0B-0000-4000-8000-00000000000B",
  empty: "FOLDER::com.apple.CloudDocs::0C0C0C0C-0000-4000-8000-00000000000C",
  txt: "FILE::com.apple.CloudDocs::1A1A1A1A-0000-4000-8000-00000000001A",
  pdf: "FILE::com.apple.CloudDocs::1B1B1B1B-0000-4000-8000-00000000001B",
  jpg: "FILE::com.apple.CloudDocs::1C1C1C1C-0000-4000-8000-00000000001C",
  svg: "FILE::com.apple.CloudDocs::1D1D1D1D-0000-4000-8000-00000000001D",
  html: "FILE::com.apple.CloudDocs::1E1E1E1E-0000-4000-8000-00000000001E",
  hostile: "FILE::com.apple.CloudDocs::1F1F1F1F-0000-4000-8000-00000000001F",
  inTaxes: "FILE::com.apple.CloudDocs::2A2A2A2A-0000-4000-8000-00000000002A",
  trashed: "FILE::com.apple.CloudDocs::3A3A3A3A-0000-4000-8000-00000000003A",
} as const;
/** A name no screen should trust: path separators, a right-to-left override and a control character. */
export const HOSTILE_NAME = "../evil\u202etxt.exe\u0007";
export const STUB_ROOT = "root";
const DRIVE_UPLOAD_MAX = 50_000_000;

/** A flat-colour PNG built in code (no binary file in the repository). */
export function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A 1×1 GIF of one colour. */
export const gif = (rgb: [number, number, number]) => Buffer.from([...Buffer.from("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, ...rgb, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b]);

function stubDrive(): Map<string, StubDriveItem> {
  const at = (days: number) => new Date(Date.parse("2026-07-10T12:00:00Z") - days * 86_400_000).toISOString();
  const item = (id: string, parentId: string, name: string, kind: "folder" | "file", more: Partial<StubDriveItem> = {}): StubDriveItem => ({
    id,
    parentId,
    name,
    kind,
    bytes: kind === "file" ? Buffer.from(`synthetic content of ${id}\n`) : null,
    type: "application/octet-stream",
    modifiedAt: at(3),
    version: 1,
    trashedAt: null,
    openedAt: null,
    ...more,
  });
  const items = [
    item(DRIVE.taxes, STUB_ROOT, "Synthetic Taxes", "folder"),
    item(DRIVE.empty, STUB_ROOT, "Synthetic Empty", "folder"),
    item(DRIVE.receipts, DRIVE.taxes, "Synthetic Receipts", "folder"),
    item(DRIVE.txt, STUB_ROOT, "synthetic-notes.txt", "file", { type: "text/plain", openedAt: at(1) }),
    item(DRIVE.pdf, STUB_ROOT, "synthetic-report.pdf", "file", { type: "application/pdf", openedAt: at(2) }),
    item(DRIVE.jpg, STUB_ROOT, "synthetic-photo.jpg", "file", { type: "image/jpeg", bytes: png(4, 3, [200, 80, 40]) }),
    item(DRIVE.svg, STUB_ROOT, "synthetic-drawing.svg", "file", { type: "image/svg+xml", bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }),
    item(DRIVE.html, STUB_ROOT, "synthetic-page.html", "file", { type: "text/html", bytes: Buffer.from("<script>alert(document.cookie)</script>") }),
    item(DRIVE.hostile, STUB_ROOT, HOSTILE_NAME, "file", { type: "application/x-msdownload" }),
    item(DRIVE.inTaxes, DRIVE.taxes, "synthetic-2025.pdf", "file", { type: "application/pdf" }),
    item(DRIVE.trashed, STUB_ROOT, "synthetic-old.txt", "file", { type: "text/plain", trashedAt: at(5) }),
  ];
  return new Map(items.map((i) => [i.id, i]));
}

function stubPhotos(): { photos: StubPhoto[]; albums: BridgeStubState["albums"] } {
  // Forty photos over five months, newest first: one video, some favourites and screenshots.
  const photos: StubPhoto[] = Array.from({ length: 40 }, (_, i) => ({
    id: `PHOTO-${String(i + 1).padStart(4, "0")}`,
    takenAt: new Date(Date.parse("2026-07-28T10:00:00Z") - i * 3.5 * 86_400_000).toISOString(),
    kind: i === 4 ? "video" : "photo",
    width: 4032,
    height: 3024,
    durationMs: i === 4 ? 12_345 : null,
    favorite: i % 7 === 0,
    screenshot: i % 9 === 3,
    filename: i === 4 ? `IMG_${1000 + i}.MOV` : `IMG_${1000 + i}.HEIC`,
  }));
  photos[1]!.noFull = true;
  const ids = (from: number, to: number) => photos.slice(from, to).map((p) => p.id);
  return {
    photos,
    albums: [
      { id: "ALBUM-HOLIDAYS", name: "Synthetic Holidays", photoIds: ids(0, 12) },
      { id: "ALBUM-FAMILY", name: "Synthetic Family", photoIds: ids(10, 15) },
      { id: "ALBUM-EMPTY", name: "Synthetic Garden", photoIds: [] },
    ],
  };
}

const ago = (minutes: number) => new Date(Date.parse("2026-07-10T12:00:00Z") - minutes * 60_000).toISOString();

export function bridgeStubState(): BridgeStubState {
  const reminder = (r: Partial<StubReminder> & { id: string; title: string }): StubReminder => ({
    listId: "list-home",
    parentId: null,
    notes: null,
    due: null,
    allDay: false,
    flagged: false,
    priority: 0,
    completedAt: null,
    recurring: false,
    version: 1,
    ...r,
  });
  const reminders = [
    reminder({ id: "Reminder/0001", title: "Buy synthetic bread", due: "2026-07-15T00:00:00Z", allDay: true, priority: 1, notes: "Whole grain" }),
    reminder({ id: "Reminder/0002", title: "Call the synthetic plumber", due: "2026-07-15T13:30:00Z", flagged: true, priority: 5 }),
    reminder({ id: "Reminder/0003", title: "Water synthetic plants", recurring: true, due: "2026-07-14T09:00:00Z" }),
    reminder({ id: "Reminder/0004", title: "Pack synthetic bag", listId: "list-trip" }),
    reminder({ id: "Reminder/0005", title: "Synthetic socks", listId: "list-trip", parentId: "Reminder/0004" }),
    reminder({ id: "Reminder/0006", title: "Old synthetic task", completedAt: "2026-07-01T10:00:00Z", priority: 9 }),
  ];
  return {
    token: STUB_BRIDGE_TOKEN,
    owner: null,
    ownerUnknown: false,
    session: "signed_out",
    appleId: STUB_APPLE_ID,
    password: STUB_APPLE_PASSWORD,
    trusted: false,
    trustedDevices: 2,
    phones: [{ id: 3, masked: "•• •••• ••42" }],
    smsTo: null,
    resends: 0,
    accountName: STUB_ACCOUNT_NAME,
    offered: ALL(true),
    advancedProtectionWaiting: [],
    synced: ALL(true),
    running: ALL(false),
    lastError: ALL(null),
    outbox: { pending: 0, refusedCount: 0 },
    syncAsks: [],
    lists: [
      { id: "list-home", name: "Home", color: "#FF2968FF", count: 4, smart: false, isDefault: true, sections: [{ id: "s1", name: "Kitchen" }] },
      { id: "list-trip", name: "Trip", color: "not-a-colour", count: 2, smart: false, isDefault: false, sections: [] },
      { id: "smart-urgent", name: "Urgent", color: null, count: 1, smart: true, isDefault: false, sections: [] },
    ],
    reminders: new Map(reminders.map((r) => [r.id, r])),
    clientRefs: new Map(),
    folders: [
      { id: DEFAULT_FOLDER, name: "Notes", parentId: null, isTrash: false },
      { id: "F-RECIPES", name: "Recipes", parentId: null, isTrash: false },
      { id: "F-SOUPS", name: "Soups", parentId: "F-RECIPES", isTrash: false },
      { id: TRASH_FOLDER, name: "Recently Deleted", parentId: null, isTrash: true },
    ],
    notes: new Map(
      [
        note("N-PLAIN", DEFAULT_FOLDER, "Synthetic shopping list", "Synthetic shopping list\nMilk\nEggs", null),
        note("N-LOCKED", DEFAULT_FOLDER, "Synthetic secret", null, null, { locked: true }),
        note("N-SHARED", "F-RECIPES", "Synthetic shared soup", "Synthetic shared soup", null, { shared: true }),
        note("N-TRASHED", TRASH_FOLDER, "Synthetic old idea", "Synthetic old idea", null),
      ].map((n) => [n.id, n]),
    ),
    forbidden: [],
    hang: null,
    trickle: null,
    oversize: null,
    redirect: null,
    nonJson: null,
    networkError: null,
    resetError: null,
    htmlFailure: null,
    okWithError: null,
    missingRoute: null,
    writeThenHang: null,
    failWith: null,
    answerWith: null,
    drive: stubDrive(),
    driveOpened: new Set(),
    driveStale: false,
    storage: { usedBytes: 5_368_709_120, totalBytes: 53_687_091_200 },
    uploads: [],
    onUploadChunk: null,
    writeUnconfirmed: null,
    ...stubPhotos(),
    thumbCached: new Set(),
    cursorPad: 8,
    byteSignals: [],
    cutBytes: null,
    stallBytes: null,
    shortBytes: null,
    endlessBytes: null,
    declareLength: null,
    partial: null,
    byteType: null,
  };
}

export function note(id: string, folderId: string, title: string, body: string | null, runs: unknown, more: Partial<StubNote> = {}): StubNote {
  return { id, folderId, title, snippet: body?.split("\n")[1] ?? "", body, runs, locked: false, pinned: false, shared: false, modifiedAt: ago(5), createdAt: ago(600), ...more };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
// `detail` may carry Apple's own words on the real bridge: the stub puts a recognisable text there.
const error = (status: number, code: string, detail = "") => json({ error: code, detail: detail || `stub detail for ${code}` }, status);
export const STUB_DETAIL_MARK = "stub detail for";

// Photos are read only, and nothing in Drive is ever deleted for good.
const FORBIDDEN = [/^POST \/notes\/[^/]+\/(save|attach)$/, /^POST \/notes\/folders$/, /^POST \/notes\/folders\/[^/]+\/rename$/, /^(?!GET )\w+ \/photos(\/|$)/, /^DELETE \/drive(\/|$)/];

const etagOf = (r: StubReminder) => `v1-${r.id.length}-${r.version}`;
const WORDS = [
  ...["folders", "lists", "batch", "login", "status", "move", "trash", "restore", "resend", "sms", "code"],
  ...["items", "recents", "storage", "download", "rename", "upload", "counts", "albums", "thumb", "full", "original"],
];
export const driveEtag = (i: StubDriveItem) => `e-${i.id.slice(-4)}-${i.version}`;

/** Never resolves; rejects when the caller's signal aborts, like a real fetch. */
function hung(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export function createBridgeStub(): { fetch: typeof fetch; state: BridgeStubState; calls: StubCall[]; reset(): void } {
  const state = bridgeStubState();
  const calls: StubCall[] = [];

  const reminderItem = (r: StubReminder) => ({
    id: r.id,
    title: r.title,
    notes: r.notes,
    due: r.due,
    allDay: r.allDay,
    flagged: r.flagged,
    priority: r.priority,
    completed: r.completedAt !== null,
    completedAt: r.completedAt,
    listId: r.listId,
    sectionId: null,
    parentId: r.parentId,
    hasSubtasks: [...state.reminders.values()].some((s) => s.parentId === r.id),
    ...r.extra,
  });
  const noteItem = (n: StubNote) => ({
    id: n.id,
    title: n.title,
    snippet: n.snippet,
    folderId: n.folderId,
    pinned: n.pinned,
    locked: n.locked,
    modifiedAt: n.modifiedAt,
    hasAttachments: n.body?.includes("￼") ?? false,
    ...n.extra,
  });
  const noteDetail = (n: StubNote) => ({ ...noteItem(n), createdAt: n.createdAt, body: n.locked ? null : n.body, runs: n.locked ? null : n.runs, editable: false, editableReason: "stub" });
  const page = <T>(items: T[], query: Record<string, string>) => {
    const from = query.cursor ? Number(/^v1:(\d+)$/.exec(query.cursor)?.[1] ?? NaN) : 0;
    if (!Number.isInteger(from)) return null;
    const limit = Number(query.limit ?? 50);
    const slice = items.slice(from, from + limit);
    return { items: slice, nextCursor: from + slice.length < items.length ? `v1:${from + slice.length}` : null };
  };

  // ---- drive and photos ----

  let byteSignal: AbortSignal | null = null;
  const matches = (m: Match, key: string) => m !== null && m.test(key);
  const live = (i: StubDriveItem) => i.trashedAt === null;
  const children = (folder: string) => [...state.drive.values()].filter((i) => live(i) && i.parentId === folder);
  const taken = (folder: string, name: string, except?: string) => children(folder).some((i) => i.id !== except && i.name.toLowerCase() === name.trim().normalize("NFC").toLowerCase());
  const isFolder = (id: string) => id === STUB_ROOT || (state.drive.get(id)?.kind === "folder" && live(state.drive.get(id)!));
  const driveItem = (i: StubDriveItem) => ({
    id: i.id,
    name: i.name,
    kind: i.kind,
    size: i.bytes?.length ?? null,
    modifiedAt: i.modifiedAt,
    ext: i.kind === "file" ? (i.name.split(".").pop() ?? null) : null,
    etag: driveEtag(i),
    ...i.extra,
  });
  const trail = (folder: string) => {
    const steps = [];
    for (let cur = folder; cur !== STUB_ROOT; cur = state.drive.get(cur)!.parentId) steps.unshift({ id: cur, name: state.drive.get(cur)!.name });
    return [{ id: STUB_ROOT, name: "iCloud Drive" }, ...steps];
  };
  const insideOf = (id: string, folder: string): boolean => {
    for (let cur = folder; cur !== STUB_ROOT; cur = state.drive.get(cur)!.parentId) if (cur === id) return true;
    return false;
  };
  const photoItem = (p: StubPhoto) => ({
    id: p.id,
    takenAt: p.takenAt,
    kind: p.kind,
    width: p.width,
    height: p.height,
    favorite: p.favorite,
    ...(p.kind === "video" ? { durationMs: p.durationMs } : {}),
    // Fields the allow-list must drop.
    filename: p.filename,
    location: { lat: 1.5, lon: 2.5 },
    people: ["Synthetic Person"],
  });
  const photoPage = (photos: StubPhoto[], query: Record<string, string>) => {
    const m = query.cursor ? /^v2:([0-9a-f]+)$/.exec(query.cursor) : null;
    if (query.cursor && !m) return error(400, "bad_cursor");
    const from = m ? parseInt(m[1]!, 16) : 0;
    const limit = Math.min(200, Number(query.limit ?? 50));
    const slice = photos.slice(from, from + limit);
    const next = from + slice.length < photos.length ? `v2:${(from + slice.length).toString(16).padStart(state.cursorPad, "0")}` : null;
    return json({ items: slice.map(photoItem), nextCursor: next });
  };

  /** A byte answer, as the bridge streams one, bent by the byte switches. */
  function bytes(key: string, data: Buffer, type: string, disposition: string | null): Response {
    if (byteSignal) state.byteSignals.push(byteSignal);
    const override = state.byteType && state.byteType.match.test(key) ? state.byteType : null;
    const headers = new Headers({ "content-type": override?.type ?? type, "x-content-type-options": "nosniff", "cache-control": "private, no-store", "accept-ranges": "bytes" });
    if (override?.encoding) headers.set("content-encoding", override.encoding);
    if (disposition) headers.set("content-disposition", disposition);
    const half = data.subarray(0, Math.max(1, data.length >> 1));
    const declare = state.declareLength?.match.test(key) ? state.declareLength.length : null;
    if (matches(state.endlessBytes, key)) {
      return new Response(new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(64 * 1024)) }), { status: 200, headers });
    }
    headers.set("content-length", declare ?? String(matches(state.shortBytes, key) ? data.length + 10 : data.length));
    if (matches(state.partial, key)) return new Response(half, { status: 206, headers });
    if (matches(state.cutBytes, key) || matches(state.stallBytes, key)) {
      const cut = matches(state.cutBytes, key);
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            if (!sent) {
              sent = true;
              c.enqueue(half);
              return;
            }
            // Apple's stream failed a moment later (the first half is already on its way): the bridge aborts its own
            // answer. Or nothing more comes, ever.
            if (cut) return new Promise<void>((resolve) => setTimeout(() => resolve(c.error(new Error("apple_stream"))), 50));
            return new Promise(() => undefined);
          },
        }),
        { status: 200, headers },
      );
    }
    return new Response(data, { status: 200, headers });
  }

  /** The Drive and Photos routes, with what each answers in each session state (read in the bridge's source). */
  function filesAndPhotos(route: string, segments: string[], query: Record<string, string>, b: Record<string, unknown>, key: string): Response {
    const service = segments[0] as "drive" | "photos";
    const alive = state.session === "alive";
    if (!state.offered[service]) return error(503, "not_offered");
    // Storage asks Apple only and needs no copy; everything else needs the bridge's copy, which a sign-out deletes.
    if (route === "GET drive/storage") {
      if (!alive) return error(409, "not_connected");
      return json({ ...state.storage, account: STUB_APPLE_ID });
    }
    if (!state.synced[service]) return error(409, "not_synced");
    const id = segments[segments.length === 3 ? 1 : 2] ?? "";

    if (service === "photos") {
      const photo = state.photos.find((p) => p.id === segments[1]);
      switch (route) {
        case "GET photos/counts":
          return json({
            all: state.photos.length,
            favorites: state.photos.filter((p) => p.favorite).length,
            videos: state.photos.filter((p) => p.kind === "video").length,
            screenshots: state.photos.filter((p) => p.screenshot).length,
            albums: state.albums.map((a) => ({ id: a.id, name: a.name, count: a.photoIds.length, cover: "x" })),
          });
        case "GET photos": {
          const view = query.view || "all";
          if (!["all", "favorites", "videos", "screenshots"].includes(view)) return error(400, "bad_query");
          const pick = { all: () => true, favorites: (p: StubPhoto) => p.favorite, videos: (p: StubPhoto) => p.kind === "video", screenshots: (p: StubPhoto) => p.screenshot }[view as "all"];
          return photoPage(state.photos.filter(pick), query);
        }
        case "GET photos/albums/:id": {
          const album = state.albums.find((a) => a.id === segments[2]);
          if (!album) return error(404, "not_found");
          return photoPage(album.photoIds.map((pid) => state.photos.find((p) => p.id === pid)!), query);
        }
        case "GET photos/:id/thumb": {
          if (!photo) return error(404, "not_found");
          if (query.size && !["s", "m"].includes(query.size)) return error(400, "bad_query");
          // Outside a live session only the thumbnails on the bridge's disk can be served.
          if (!alive && !state.thumbCached.has(photo.id)) return error(409, "not_connected");
          const shade = Number(photo.id.slice(-2)) * 6;
          return bytes(key, query.size === "m" ? png(8, 6, [shade, 120, 200]) : gif([shade, 120, 200]), query.size === "m" ? "image/png" : "image/gif", null);
        }
        case "GET photos/:id/full":
        case "GET photos/:id/original": {
          if (!photo) return error(404, "not_found");
          if (!alive) return error(409, "not_connected");
          const original = route.endsWith("original");
          if (!original && photo.noFull) return error(404, "no_full");
          const name = photo.filename;
          return bytes(
            key,
            original ? Buffer.concat([Buffer.from("synthetic original "), png(16, 12, [10, 200, 90])]) : png(16, 12, [10, 200, 90]),
            original ? (photo.kind === "video" ? "video/quicktime" : "image/heic") : "image/jpeg",
            `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
          );
        }
      }
      return new Response("not found", { status: 404 });
    }

    // A folder already opened is served from the bridge's last copy outside a live session; nothing else is.
    if (!alive && !(route === "GET drive/items" && state.driveOpened.has(query.parent || STUB_ROOT))) return error(409, "not_connected");
    const item = state.drive.get(id);
    const changed = () => typeof b.etag !== "string" || !item || b.etag !== driveEtag(item);
    const touch = (i: StubDriveItem) => {
      i.version += 1;
      i.modifiedAt = new Date().toISOString();
    };
    switch (route) {
      case "GET drive/items": {
        const folder = query.parent || STUB_ROOT;
        if (folder !== STUB_ROOT && !state.drive.get(folder)) return error(404, "not_found");
        if (!isFolder(folder)) return error(400, "bad_query");
        if (alive) state.driveOpened.add(folder);
        const items = children(folder).sort((x, y) => Number(y.kind === "folder") - Number(x.kind === "folder") || x.name.localeCompare(y.name));
        return json({ items: items.map(driveItem), path: trail(folder), ...(state.driveStale || !alive ? { stale: true } : {}) });
      }
      case "GET drive/recents":
        return json({ items: [...state.drive.values()].filter((i) => live(i) && i.openedAt).map((i) => ({ ...driveItem(i), openedAt: i.openedAt })) });
      case "GET drive/trash":
        return json({ items: [...state.drive.values()].filter((i) => !live(i)).map((i) => ({ ...driveItem(i), expiresAt: new Date(Date.parse(i.trashedAt!) + 30 * 86_400_000).toISOString() })) });
      case "GET drive/items/:id/download": {
        if (!item || !live(item)) return error(404, "not_found");
        if (item.kind !== "file") return error(400, "bad_query");
        const disposition = item.disposition !== undefined ? item.disposition : `attachment; filename="${item.name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(item.name)}`;
        return bytes(key, item.bytes!, item.type, disposition);
      }
      case "POST drive/folders": {
        const parent = typeof b.parent === "string" && b.parent ? b.parent : STUB_ROOT;
        if (typeof b.name !== "string" || !b.name.trim() || b.name.trim().startsWith(".")) return error(400, "bad_name");
        if (parent !== STUB_ROOT && !state.drive.get(parent)) return error(404, "not_found");
        if (taken(parent, b.name)) return error(409, "name_taken");
        const made: StubDriveItem = { id: `FOLDER::com.apple.CloudDocs::${randomUUID().toUpperCase()}`, parentId: parent, name: b.name.trim().normalize("NFC"), kind: "folder", bytes: null, type: "", modifiedAt: new Date().toISOString(), version: 1, trashedAt: null, openedAt: null };
        state.drive.set(made.id, made);
        return json({ item: driveItem(made) });
      }
      case "POST drive/items/:id/rename": {
        if (!item || !live(item)) return error(404, "not_found");
        if (typeof b.name !== "string" || !b.name.trim() || b.name.includes("/")) return error(400, "bad_name");
        if (changed()) return error(409, "changed");
        if (taken(item.parentId, b.name, item.id)) return error(409, "name_taken");
        item.name = b.name.trim().normalize("NFC");
        touch(item);
        return json({ ok: true });
      }
      case "POST drive/items/:id/move": {
        if (!item || !live(item)) return error(404, "not_found");
        const to = typeof b.destination === "string" ? b.destination : "";
        if (to !== STUB_ROOT && !state.drive.get(to)) return error(404, "not_found");
        if (!isFolder(to)) return error(400, "bad_query");
        if (to === item.parentId || insideOf(item.id, to)) return error(400, "bad_destination");
        if (changed()) return error(409, "changed");
        if (taken(to, item.name)) return error(409, "name_taken");
        item.parentId = to;
        touch(item);
        return json({ ok: true });
      }
      case "POST drive/items/:id/trash": {
        if (!item || !live(item)) return error(404, "not_found");
        if (changed()) return error(409, "changed");
        item.trashedAt = new Date().toISOString();
        return json({ ok: true });
      }
      case "POST drive/trash/:id/restore": {
        if (!item || live(item)) return error(404, "not_found");
        if (changed()) return error(409, "changed");
        if (taken(item.parentId, item.name)) return error(409, "name_taken");
        item.trashedAt = null;
        return json({ ok: true });
      }
    }
    return new Response("not found", { status: 404 });
  }

  /** `POST /drive/upload`: the body is read as it arrives and counted; a short or long body stores nothing. */
  async function upload(query: Record<string, string>, headers: Record<string, string>, body: unknown, signal: AbortSignal | null | undefined): Promise<Response> {
    const refused = authorize(headers);
    if (refused) return refused;
    const declared = headers["content-length"] === undefined ? null : Number(headers["content-length"]);
    if (declared !== null && !(declared >= 0)) return error(400, "bad_body");
    if (declared !== null && declared > DRIVE_UPLOAD_MAX) return error(413, "too_large");
    if (!state.offered.drive) return error(503, "not_offered");
    if (!state.synced.drive) return error(409, "not_synced");
    if (typeof query.name !== "string" || !query.name || query.name.startsWith(".")) return error(400, "bad_name");
    const chunks: Buffer[] = [];
    let received = 0;
    if (body instanceof ReadableStream) {
      const reader = (body as ReadableStream<Uint8Array>).getReader();
      // As a real fetch: an abort rejects at once, even while the body waits for bytes.
      const aborted = new Promise<never>((_, reject) => {
        if (signal?.aborted) reject(signal.reason);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      aborted.catch(() => undefined);
      for (;;) {
        let next: Awaited<ReturnType<typeof reader.read>>;
        try {
          next = await Promise.race([reader.read(), aborted]);
        } catch (failure) {
          // The sender went away: the bridge sees a short body and stores nothing. A real fetch wraps the body's failure.
          void reader.cancel().catch(() => undefined);
          throw signal?.aborted ? signal.reason : new TypeError("fetch failed", { cause: failure });
        }
        if (next.done) break;
        received += next.value.byteLength;
        chunks.push(Buffer.from(next.value));
        state.onUploadChunk?.(received);
        if (received > DRIVE_UPLOAD_MAX) return error(413, "too_large");
      }
    }
    if (signal?.aborted) throw signal.reason;
    if (declared !== null && received !== declared) return error(400, "bad_body");
    // The bridge checks the session only once the whole body is on its disk.
    if (state.session !== "alive") return error(409, "not_connected");
    const parent = query.parent || STUB_ROOT;
    if (parent !== STUB_ROOT && !state.drive.get(parent)) return error(404, "not_found");
    if (!isFolder(parent)) return error(400, "bad_query");
    if (taken(parent, query.name)) return error(409, "name_taken");
    const name = query.name.trim().normalize("NFC");
    const data = Buffer.concat(chunks);
    state.uploads.push({ parent, name, bytes: data });
    const made: StubDriveItem = { id: `FILE::com.apple.CloudDocs::${randomUUID().toUpperCase()}`, parentId: parent, name, kind: "file", bytes: data, type: "application/octet-stream", modifiedAt: new Date().toISOString(), version: 1, trashedAt: null, openedAt: null };
    state.drive.set(made.id, made);
    return json({ item: driveItem(made) });
  }

  function authorize(headers: Record<string, string>): Response | null {
    const company = headers["x-company-id"] ?? "";
    if (headers.authorization !== `Bearer ${state.token}`) return error(401, "bad_token");
    if (!/^\d{1,18}$/.test(company.trim())) return error(400, "missing_company");
    if (state.ownerUnknown) return error(403, "owner_unknown");
    if (state.owner !== null && state.owner !== company) return error(403, "not_owner");
    return null;
  }

  function handle(method: string, segments: string[], query: Record<string, string>, headers: Record<string, string>, body: unknown): Response {
    const refused = authorize(headers);
    if (refused) return refused;
    const company = headers["x-company-id"] ?? "";
    const b = (body ?? {}) as Record<string, unknown>;
    const route = `${method} ${segments.map((s, i) => (i > 0 && !WORDS.includes(s) ? ":id" : s)).join("/")}`;

    switch (route) {
      case "GET status":
        return json({
          state: state.session,
          owner: state.owner,
          accountName: state.accountName,
          awaitingCode: state.session === "awaiting_code",
          advancedProtectionWaiting: state.advancedProtectionWaiting,
          lastCheckAt: null,
          services: { calendar: true, contacts: true, ...state.offered },
          // Unknown fields the allow-list must drop.
          password: state.password,
          token: state.token,
        });
      case "POST login": {
        if (typeof b.appleId !== "string" || typeof b.password !== "string" || !b.appleId.trim() || !b.password) return error(400, "missing_fields");
        if (state.session === "alive" || state.session === "away") return error(409, "already_signed_in");
        if (b.appleId !== state.appleId || b.password !== state.password) return error(401, "bad_credentials", `Apple refused ${String(b.appleId)}`);
        state.owner = company;
        state.smsTo = null;
        if (state.trusted) {
          state.session = "alive";
          return json({ state: "alive" });
        }
        state.session = "awaiting_code";
        return json({ state: "awaiting_code", trustedDevices: state.trustedDevices, tooManyCodes: false, securityKey: false, phones: state.phones, extra: "<script>x</script>" });
      }
      case "POST login/resend":
        if (state.session !== "awaiting_code") return error(409, "no_login");
        state.resends += 1;
        return json({ ok: true });
      case "POST login/sms":
        if (state.session !== "awaiting_code") return error(409, "no_login");
        if (typeof b.phoneId !== "number") return error(400, "bad_body");
        state.smsTo = b.phoneId;
        return json({ ok: true });
      case "POST login/code": {
        if (typeof b.code !== "string" || !/^\d{6}$/.test(b.code)) return error(400, "bad_code_format");
        if (state.session !== "awaiting_code") return error(409, "no_login");
        if (b.code !== STUB_CODE || (state.smsTo !== null && b.phoneId !== state.smsTo)) return error(401, "bad_code");
        state.session = "alive";
        return json({ state: "alive" });
      }
      case "POST logout":
        state.session = "signed_out";
        state.owner = null;
        state.synced = ALL(false);
        return json({ state: "signed_out" });
      case "GET sync/status": {
        const entry = (service: keyof Services<unknown>) => ({
          service,
          lastOkAt: state.synced[service] ? ago(3) : null,
          lastErrorAt: null,
          lastError: state.lastError[service],
          running: state.running[service],
          nextAt: ago(-10),
          counts: null,
          ...(service === "reminders" ? { outbox: state.outbox && { ...state.outbox, retrying: 0, refused: [{ id: "x", kind: "edit", reason: "Apple's synthetic refusal words", at: ago(1) }] } } : {}),
        });
        return json({ services: [entry("notes"), entry("reminders"), entry("drive"), entry("photos")] });
      }
      case "POST sync":
        if (state.session !== "alive") return error(409, "not_connected");
        state.syncAsks.push(String(b.service));
        return json({ ok: true, service: b.service }, 202);
    }

    if (segments[0] === "drive" || segments[0] === "photos") return filesAndPhotos(route, segments, query, b, `${method} /${segments.join("/")}`);

    const service = segments[0] === "reminders" ? "reminders" : segments[0] === "notes" ? "notes" : null;
    if (service && !state.synced[service]) return error(409, "not_synced");
    // Reads answer from the bridge's copy whatever the session. A reminder write only changes that copy and is
    // queued for Apple, so it is accepted too; a note write goes to Apple within the request and needs a live session.
    if (service === "notes" && method !== "GET" && state.session !== "alive") return error(409, "not_connected");

    switch (route) {
      case "GET reminders/lists":
        return json(state.lists);
      case "GET reminders": {
        if (query.view && !["all", "today", "scheduled", "flagged", "completed"].includes(query.view)) return error(400, "bad_query");
        let items = [...state.reminders.values()].filter((r) => (query.view === "completed" ? r.completedAt !== null : r.completedAt === null));
        if (query.list) items = items.filter((r) => r.listId === query.list);
        if (query.view === "flagged") items = items.filter((r) => r.flagged);
        if (query.q) items = items.filter((r) => `${r.title}\n${r.notes ?? ""}`.toLowerCase().includes(query.q!.toLowerCase()));
        const out = page(items.map(reminderItem), query);
        return out ? json(out) : error(400, "bad_cursor");
      }
      case "GET reminders/batch": {
        const ids = (query.ids ?? "").split(",").filter(Boolean);
        if (ids.length === 0) return error(400, "bad_query");
        const items = [];
        const missing = [];
        for (const id of ids) {
          const r = state.reminders.get(id);
          if (r && r.parentId === null) items.push({ id, listId: r.listId, title: r.title, notes: r.notes, dueAt: r.due, allDay: r.allDay, priority: r.priority, completed: r.completedAt !== null, completedAt: r.completedAt, recurring: r.recurring, etag: etagOf(r) });
          else missing.push(id);
        }
        return json({ items, missing });
      }
      case "GET reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r) return error(404, "not_found");
        return json({ ...reminderItem(r), subtasks: [...state.reminders.values()].filter((s) => s.parentId === r.id).map(reminderItem) });
      }
      case "POST reminders": {
        if (typeof b.clientRef !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(b.clientRef)) return error(400, "bad_client_ref");
        if (typeof b.title !== "string" || !b.title.trim()) return error(400, "bad_title");
        const known = state.clientRefs.get(b.clientRef);
        if (known) {
          const r = state.reminders.get(known);
          return r ? json({ id: r.id, etag: etagOf(r) }) : error(410, "gone");
        }
        if (!state.lists.some((l) => l.id === b.listId && l.smart === false)) return error(404, "list_not_found");
        const allDay = b.allDay === true;
        const due = typeof b.dueAt === "string" ? (allDay ? `${b.dueAt}T00:00:00Z` : b.dueAt) : null;
        const r: StubReminder = { id: `Reminder/${randomUUID()}`, listId: String(b.listId), parentId: null, title: b.title.trim(), notes: typeof b.notes === "string" ? b.notes : null, due, allDay, flagged: false, priority: typeof b.priority === "number" ? b.priority : 0, completedAt: null, recurring: false, version: 1 };
        state.reminders.set(r.id, r);
        state.clientRefs.set(b.clientRef, r.id);
        if (state.outbox) state.outbox.pending += 1;
        return json({ id: r.id, etag: etagOf(r) });
      }
      case "PATCH reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r || r.parentId !== null) return error(404, "not_found");
        if (typeof b.baseEtag === "string" && b.baseEtag !== etagOf(r)) return error(409, "conflict", etagOf(r));
        if (typeof b.title === "string") r.title = b.title.trim();
        if ("notes" in b) r.notes = typeof b.notes === "string" && b.notes.trim() ? b.notes : null;
        if ("dueAt" in b) {
          r.allDay = b.allDay === true;
          r.due = typeof b.dueAt === "string" ? (r.allDay ? `${b.dueAt}T00:00:00Z` : b.dueAt) : null;
        }
        if (typeof b.priority === "number") r.priority = b.priority;
        let advanced = false;
        if (b.completed === true && r.recurring && r.due) {
          r.due = new Date(Date.parse(r.due) + 86_400_000).toISOString();
          advanced = true;
        } else if (typeof b.completed === "boolean") r.completedAt = b.completed ? ago(0) : null;
        r.version += 1;
        return json({ etag: etagOf(r), ...(advanced ? { advanced: true, dueAt: r.due } : {}) });
      }
      case "DELETE reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r || r.parentId !== null) return error(404, "not_found");
        state.reminders.delete(r.id);
        for (const s of [...state.reminders.values()]) if (s.parentId === r.id) state.reminders.delete(s.id);
        return json({ deleted: true });
      }
      case "GET notes/folders":
        return json(state.folders.map((f) => ({ id: f.id, name: f.name, count: [...state.notes.values()].filter((n) => n.folderId === f.id).length, isTrash: f.isTrash, parentId: f.parentId, ...f.extra })));
      case "GET notes": {
        let items = [...state.notes.values()].filter((n) => (query.folder ? n.folderId === query.folder : n.folderId !== TRASH_FOLDER));
        if (query.q) items = items.filter((n) => n.folderId !== TRASH_FOLDER && `${n.title}\n${n.body ?? ""}`.toLowerCase().includes(query.q!.toLowerCase()));
        items.sort((a, b2) => Number(b2.pinned) - Number(a.pinned) || b2.modifiedAt.localeCompare(a.modifiedAt));
        const out = page(items.map(noteItem), query);
        return out ? json(out) : error(400, "bad_cursor");
      }
      case "GET notes/:id": {
        const n = state.notes.get(segments[1]!);
        return n ? json(noteDetail(n)) : error(404, "not_found");
      }
      case "POST notes": {
        if (typeof b.id !== "string" || !/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(b.id)) return error(400, "bad_id");
        if (typeof b.body !== "string" || !b.body.trim() || b.body.includes("\r") || b.body.includes("￼")) return error(400, "bad_body");
        const folder = typeof b.folder === "string" && b.folder ? b.folder : DEFAULT_FOLDER;
        if (!state.folders.some((f) => f.id === folder && !f.isTrash)) return error(400, "bad_folder");
        const known = state.notes.get(b.id);
        if (known) return json({ ...noteDetail(known), ok: true });
        const title = b.body.split("\n")[0]!;
        const n = note(b.id, folder, title, b.body, [{ length: b.body.length, style: null, indent: 0, checked: null, start: null, quote: false, bold: false, italic: false, underline: false, strike: false, link: null, attachment: null, emphasis: null }]);
        state.notes.set(n.id, n);
        return json({ ...noteDetail(n), ok: true });
      }
      case "POST notes/:id/move":
      case "POST notes/:id/trash":
      case "POST notes/:id/restore": {
        const how = segments[2]!;
        const n = state.notes.get(segments[1]!);
        if (!n) return error(404, "not_found");
        const to = how === "trash" ? TRASH_FOLDER : typeof b.folder === "string" && b.folder ? b.folder : how === "restore" ? DEFAULT_FOLDER : "";
        if (how === "move" && !to) return error(400, "bad_folder");
        if (how !== "trash" && !state.folders.some((f) => f.id === to && !f.isTrash)) return error(400, "bad_folder");
        if (n.shared) return error(409, "shared");
        const inTrash = n.folderId === TRASH_FOLDER;
        if (how === "move" && inTrash) return error(409, "in_trash");
        if (how === "restore" && !inTrash && n.folderId !== to) return error(409, "not_in_trash");
        n.folderId = to;
        return json({ ok: true, folderId: to });
      }
    }
    return new Response("not found", { status: 404 });
  }

  const stubFetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    // Split first, then decode each segment: reminder ids carry an encoded slash.
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const query = Object.fromEntries(url.searchParams.entries());
    calls.push({ method, path: `/${segments.join("/")}`, query, headers, body, url: url.href, redirect: init.redirect });
    const key = `${method} /${segments.join("/")}`;
    const on = (m: Match) => m !== null && m.test(key);

    if (FORBIDDEN.some((f) => f.test(key))) {
      state.forbidden.push(key);
      return error(500, "internal");
    }
    if (on(state.networkError)) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    if (on(state.resetError)) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    if (on(state.hang)) return hung(init.signal);
    if (on(state.redirect)) return new Response(null, { status: 302, headers: { location: "http://elsewhere.example/steal" } });
    if (on(state.nonJson)) return new Response("<html>gateway</html>", { status: 200, headers: { "content-type": "text/html" } });
    if (on(state.okWithError)) return json({ error: "internal" });
    if (on(state.missingRoute)) return new Response("", { status: 404 });
    if (state.failWith && state.failWith.match.test(key)) return error(state.failWith.status, state.failWith.error);
    if (state.answerWith && state.answerWith.match.test(key)) return json(state.answerWith.body);
    if (on(state.trickle) || on(state.oversize)) {
      const endless = on(state.oversize);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"items":['));
        },
        pull(controller) {
          // Oversize: an endless body (pulled as fast as it is read). Trickle: nothing more, ever.
          if (endless) controller.enqueue(new TextEncoder().encode(`${'"x",'.repeat(1024)}`));
          else return new Promise(() => undefined);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    }
    byteSignal = init.signal ?? null;
    const answer = key === "POST /drive/upload" ? await upload(query, headers, init.body, init.signal) : handle(method, segments, query, headers, body);
    // After the work (an upload's body is read): the bridge acted, then a proxy in front answered with its own page.
    if (on(state.htmlFailure)) {
      await answer.body?.cancel();
      return new Response("<html>bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } });
    }
    if (on(state.writeThenHang)) {
      await answer.body?.cancel();
      return hung(init.signal);
    }
    if (on(state.writeUnconfirmed) && answer.ok) {
      await answer.body?.cancel();
      return error(504, "unconfirmed");
    }
    return answer;
  };

  return {
    fetch: stubFetch as typeof fetch,
    state,
    calls,
    reset() {
      Object.assign(state, bridgeStubState());
      calls.length = 0;
    },
  };
}

// ---- the harness of the apple tests ----

/** What the app's logger writes for a request (its own serializer) or a reply (Fastify's): never a body or a query. */
function logSerializers(key: string, value: unknown): unknown {
  if (key === "req" && isRecord(value)) return appLogSerializers.req(value as never);
  if (key === "res" && isRecord(value)) return { statusCode: value.statusCode };
  return value;
}
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/**
 * A test app whose bridge is the stub, with every answer body and every log line captured, the bridge's limits
 * restored after each test, and the checks every test shares: no forbidden route was asked, every request went to
 * the linked origin with the token and the owner header, and no body or log line carries a secret.
 */
export function useBridgeTest() {
  const stub = createBridgeStub();
  const ctx = useTestApp({ bridgeFetch: stub.fetch });
  const limits = { ...BRIDGE_LIMITS };
  const bodies: string[] = [];
  const logged: string[] = [];
  let inject: Inject;
  let cookie = "";
  let address: string | null = null;

  beforeEach(async () => {
    stub.reset();
    bodies.length = 0;
    logged.length = 0;
    ({ inject, cookie } = await ctx.signUpOwner());
    address = null;
    for (const level of ["fatal", "error", "warn", "info", "debug", "trace"] as const) {
      vi.spyOn(ctx.app.log, level).mockImplementation(((...args: unknown[]) => {
        logged.push(JSON.stringify(args, logSerializers));
      }) as never);
    }
  });

  afterEach(() => {
    Object.assign(BRIDGE_LIMITS, limits);
    expect(stub.state.forbidden).toEqual([]);
    for (const call of stub.calls) {
      expect(new URL(call.url).origin).toBe(STUB_BRIDGE_URL);
      expect(call.headers["x-company-id"]).toBe("999999");
      // Real fetch follows redirects by default and would forward the body (the Apple password) to wherever it points.
      expect(call.redirect).toBe("manual");
    }
    const secrets = [STUB_BRIDGE_TOKEN, STUB_APPLE_PASSWORD, STUB_DETAIL_MARK, OWNER.password];
    for (const body of bodies) for (const secret of [...secrets, STUB_APPLE_ID]) expect(body).not.toContain(secret);
    for (const line of logged) {
      for (const secret of [...secrets, STUB_APPLE_ID, STUB_ACCOUNT_NAME, "synthetic", "Synthetic", "icloud-bridge"]) expect(line).not.toContain(secret);
    }
    vi.restoreAllMocks();
  });

  const call: Inject = async (options) => {
    const res = await inject(options);
    bodies.push(res.body);
    return res;
  };

  return {
    ctx,
    stub,
    call,
    logged,
    /** The owner's session cookie, for requests over a real socket. */
    cookie: () => cookie,
    /** The test's app on a real socket: a cut stream is a destroyed socket, which `inject` does not model. */
    async listen(): Promise<string> {
      address ??= await ctx.app.listen({ port: 0, host: "127.0.0.1" });
      return address;
    },
    /** Links the stub through the route, as the screen does. */
    async link() {
      const res = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url: STUB_BRIDGE_URL, token: STUB_BRIDGE_TOKEN, currentPassword: OWNER.password } });
      expect(res.statusCode, res.body).toBe(200);
    },
    /** Linked, with a live Apple session that Philotes owns. */
    async signedIn() {
      await this.link();
      stub.state.session = "alive";
      stub.state.owner = "999999";
    },
  };
}
