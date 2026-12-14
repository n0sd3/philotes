// API contract of the "apple" feature (v0.6): the owner's Apple Reminders and Notes, read and changed live through
// the iCloud bridge, a separate program he runs. Nothing of Reminders or Notes is stored in Philotes. The only stored
// value is the link to the bridge (its URL and its sealed token). The Apple Account password crosses Philotes once,
// in the sign-in request, and is stored nowhere.
import { z } from "zod";
import { calendarDateSchema } from "./common.js";

// ---- the link to the bridge ----

/**
 * The bridge's origin: http or https, no user, path, query or fragment. Plain http only for a host on the private
 * network (a single-label container name, `localhost`, or a 10/8, 127/8, 172.16/12 or 192.168/16 address): the
 * token and the Apple password travel to it. The server stores `new URL(url).origin`.
 */
export const appleBridgeUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(isServiceOrigin, { message: "Use the bridge's address, like http://icloud-bridge:8080 (https outside the private network)" });

/** The bridge's own token (its BRIDGE_TOKEN): 32 to 512 visible ASCII characters. Sealed, never returned. */
export const appleBridgeTokenSchema = z
  .string()
  .trim()
  .min(32)
  .max(512)
  .regex(/^[\x21-\x7e]+$/);

/**
 * PUT /apple/bridge. The token is always typed again: it never leaves the server. So is the owner's Philotes password
 * (checked before anything is stored): a stolen session alone cannot point the Apple sign-in at another server.
 */
export const appleBridgeLinkInputSchema = z.object({ url: appleBridgeUrlSchema, token: appleBridgeTokenSchema, currentPassword: z.string().min(1).max(200) });
export type AppleBridgeLinkInput = z.infer<typeof appleBridgeLinkInputSchema>;

/** `managed`: written by the iCloud bridge component (v0.9), which rewrites it at every start; optional only so v0.8 code compiles. */
export const appleBridgeLinkSchema = z.object({ url: z.string(), updatedAt: z.iso.datetime(), managed: z.boolean().optional() });
export type AppleBridgeLink = z.infer<typeof appleBridgeLinkSchema>;

/** GET /apple/bridge (no network): the link, or null when none is set. */
export type AppleBridgeLinkAnswer = { link: AppleBridgeLink | null };

// ---- status ----

/**
 * What the screens show, from GET /apple/status.
 * - `not_linked`: no link stored. `link_unreadable`: the sealed token cannot be opened (SECRET_KEY changed).
 * - `unreachable`: no usable answer from the bridge (network, deadline, size cap, not JSON, a redirect).
 * - `token_refused`: the bridge refused the token. `owned_elsewhere`: the bridge's Apple session belongs to another
 *   client of the bridge (Philotes cannot fix that; sign out there, or use another bridge).
 * - The bridge's session words: `signed_out`; `awaiting_code` (a sign-in waits for its code, dropped by the bridge
 *   after 15 minutes); `alive`; `away` (Apple did not answer now, the session is kept); `needs_code` (Apple wants to
 *   confirm this access again) and `needs_sign_in` (the session expired): both need a new sign-in.
 */
export const appleStates = [
  "not_linked",
  "link_unreadable",
  "unreachable",
  "token_refused",
  "owned_elsewhere",
  "signed_out",
  "awaiting_code",
  "alive",
  "away",
  "needs_code",
  "needs_sign_in",
] as const;
export const appleStateSchema = z.enum(appleStates);
export type AppleState = z.infer<typeof appleStateSchema>;

/** Sign-in is offered only from these: in `alive` and `away` the bridge refuses a new sign-in (sign out first). */
export const appleSignInStates = ["signed_out", "needs_code", "needs_sign_in"] as const satisfies readonly AppleState[];
/** Sign-out is offered from these (a stored session exists, even an expired one, or a sign-in waits for its code). */
export const appleSignOutStates = ["alive", "away", "needs_code", "needs_sign_in", "awaiting_code"] as const satisfies readonly AppleState[];

/** Every service of the feature (v0.7 adds iCloud Drive and Photos): the heartbeat's `service`, the gates, the sync lines. */
export const appleServiceSchema = z.enum(["reminders", "notes", "drive", "photos"]);
export type AppleService = z.infer<typeof appleServiceSchema>;
/** The services of v0.6, kept so the v0.6 code builds unchanged. v0.7 screens list `appleServiceSchema.options`. */
export const appleServices = ["reminders", "notes"] as const satisfies readonly AppleService[];

/** The bridge's short reason for its last failed pass; any other value arrives as `failed`. */
export const appleSyncErrors = ["failed", "paused", "preparing", "unavailable"] as const;

/** The bridge's copy of one service. */
export const appleServiceSyncSchema = z.object({
  /** `first_sync`: no pass has finished yet (data routes answer APPLE_NOT_SYNCED); `syncing`: a pass runs now. */
  phase: z.enum(["first_sync", "syncing", "ready"]),
  lastOkAt: z.iso.datetime().nullable(),
  lastError: z.enum(appleSyncErrors).nullable(),
  /** Reminders only (0 for notes): changes made here still waiting to reach Apple, and those Apple refused. */
  pending: z.number().int().min(0),
  refused: z.number().int().min(0),
});
export type AppleServiceSync = z.infer<typeof appleServiceSyncSchema>;

export const appleStatusSchema = z.object({
  state: appleStateSchema,
  link: appleBridgeLinkSchema.nullable(),
  /** The Apple Account's name as the bridge reports it; shown, never logged. Null unless a session exists. */
  accountName: z.string().nullable(),
  /**
   * The account offers the service (reminders, notes and photos use Apple's CloudKit; drive its own service). False while
   * no session exists. The v0.7 server always sends `drive` and `photos`; they are optional in the type only so the v0.6
   * code that builds this object compiled while v0.7 was written. Screens read a missing key as false.
   */
  offered: z.object({ reminders: z.boolean(), notes: z.boolean(), drive: z.boolean().optional(), photos: z.boolean().optional() }),
  /** Advanced Data Protection: Apple waits for an approval on a device before giving data (not supported). */
  advancedProtection: z.boolean(),
  /** Null when the bridge was not asked (no session) or did not answer this part. `drive`/`photos`: always sent from v0.7 (see `offered`). */
  sync: z.object({
    reminders: appleServiceSyncSchema.nullable(),
    notes: appleServiceSyncSchema.nullable(),
    drive: appleServiceSyncSchema.nullable().optional(),
    photos: appleServiceSyncSchema.nullable().optional(),
  }),
});
export type AppleStatus = z.infer<typeof appleStatusSchema>;

// ---- sign-in ----

/** POST /apple/sign-in. The password goes to the bridge in this one request and is stored nowhere. */
export const appleSignInInputSchema = z.object({
  appleId: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(512),
});
export type AppleSignInInput = z.infer<typeof appleSignInInputSchema>;

/** A trusted phone number of the two-factor challenge, masked by Apple (e.g. "•• •••• ••12"). */
export const applePhoneSchema = z.object({ id: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), masked: z.string().max(40) });
export type ApplePhone = z.infer<typeof applePhoneSchema>;

export const appleChallengeSchema = z.object({
  /** How many devices got the code (0: ask for an SMS). */
  trustedDevices: z.number().int().min(0),
  /** Apple is limiting new codes: wait before asking again. */
  tooManyCodes: z.boolean(),
  /** The account signs in with a security key, which the bridge does not support. */
  securityKey: z.boolean(),
  phones: z.array(applePhoneSchema).max(10),
});
export type AppleChallenge = z.infer<typeof appleChallengeSchema>;

/** Answer of POST /apple/sign-in (and `alive` of POST /apple/sign-in/code). */
export const appleSignInResultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("alive") }),
  z.object({ state: z.literal("awaiting_code"), challenge: appleChallengeSchema }),
]);
export type AppleSignInResult = z.infer<typeof appleSignInResultSchema>;

/** POST /apple/sign-in/code. `phoneId` when the code came by SMS to that phone. */
export const appleCodeInputSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  phoneId: applePhoneSchema.shape.id.optional(),
});
export type AppleCodeInput = z.infer<typeof appleCodeInputSchema>;

/** POST /apple/sign-in/resend: without `phoneId` Apple sends again to the devices; with it, an SMS to that phone. */
export const appleResendInputSchema = z.object({ phoneId: applePhoneSchema.shape.id.optional() });
export type AppleResendInput = z.infer<typeof appleResendInputSchema>;

/** POST /apple/sync: the screen's heartbeat while a page is visible. Never fails because of the bridge. */
export const appleSyncInputSchema = z.object({ service: appleServiceSchema });
export type AppleSyncInput = z.infer<typeof appleSyncInputSchema>;
export type AppleSyncResult = { forwarded: boolean };

// ---- reminders ----

/** Opaque ids the bridge gives (lists, note folders): passed only in queries and bodies, never in a path. */
const bridgeTokenSchema = z
  .string()
  .min(1)
  .max(128)
  // No control character, and no comma (the bridge's batch query is comma-separated).
  .refine((v) => ![...v].some((c) => c === "," || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f), { message: "Not an id" });

/** base64url of the bridge's reminder id (`Reminder/<UUID>` carries a slash, so it never goes raw into a path). */
export const appleReminderIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,172}$/);
export const appleReminderListIdSchema = bridgeTokenSchema;

/** Apple's scale 0/1/5/9 read as: 0 none, 1–4 high, 5 medium, 6–9 low; written as 0, 1, 5, 9. */
export const applePriorities = ["none", "low", "medium", "high"] as const;
export const applePrioritySchema = z.enum(applePriorities);
export type ApplePriority = z.infer<typeof applePrioritySchema>;

/** The bridge's limits; the form checks the same. */
export const APPLE_REMINDER_LIMITS = { title: 2000, notes: 100_000, query: 200 } as const;

export const appleReminderListSchema = z.object({
  id: appleReminderListIdSchema,
  name: z.string(),
  /** `#rrggbb` or null; drawn only as a small mark, like a calendar's colour. */
  color: z.string().regex(/^#[0-9a-f]{6}$/).nullable(),
  /** Open reminders. */
  openCount: z.number().int().min(0),
  /** A custom smart list: a saved filter, read only, never a target of a create. */
  smart: z.boolean(),
  /** The bridge's default list for new reminders. */
  isDefault: z.boolean(),
});
export type AppleReminderList = z.infer<typeof appleReminderListSchema>;

/** GET /apple/reminders/lists: real lists in Apple's order, then custom smart lists. */
export type AppleReminderListAnswer = { items: AppleReminderList[] };

/** Apple's own smart views. `all` = open; `today` includes overdue; `completed` newest first. */
export const appleReminderViews = ["all", "today", "scheduled", "flagged", "completed"] as const;
export const appleReminderViewSchema = z.enum(appleReminderViews);
export type AppleReminderView = z.infer<typeof appleReminderViewSchema>;

/** The bridge's paging cursor, passed back as it came. */
export const appleCursorSchema = z.string().min(1).max(200).regex(/^[\x21-\x7e]+$/);

/** GET /apple/reminders. A `list` (real or smart) narrows the view; `q` needs every word in the title or the notes. */
export const appleReminderParamsSchema = z.object({
  view: appleReminderViewSchema.default("all"),
  list: appleReminderListIdSchema.optional(),
  q: z.string().trim().max(APPLE_REMINDER_LIMITS.query).optional(),
  cursor: appleCursorSchema.optional(),
});
export type AppleReminderParams = z.infer<typeof appleReminderParamsSchema>;

export const appleReminderSchema = z.object({
  id: appleReminderIdSchema,
  listId: appleReminderListIdSchema.nullable(),
  /** Set on a subtask: the parent's id. The list is flat; the web nests a subtask under its parent when both are loaded. */
  parentId: appleReminderIdSchema.nullable(),
  title: z.string(),
  notes: z.string(),
  /** All-day: Apple's date as written (never shifted by a time zone). Timed: the day in the account time zone. */
  dueDate: calendarDateSchema.nullable(),
  /** `HH:mm` in the account time zone; null when all-day or without a due date. */
  dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  /** Open and due before now (all-day: before today in the account time zone). */
  overdue: z.boolean(),
  priority: applePrioritySchema,
  /** Shown only: the bridge cannot change the flag. */
  flagged: z.boolean(),
  completed: z.boolean(),
  completedAt: z.iso.datetime().nullable(),
  /** Completing a repeating reminder moves it to its next date instead of closing it. */
  recurring: z.boolean(),
  hasSubtasks: z.boolean(),
  /**
 * The version the owner saw, sent back with every change. Null for a subtask (the bridge writes only top-level reminders).
 * In a list page it starts with `~`: that etag may only complete, reopen or delete; to edit text, read the detail
 * (`GET /apple/reminders/:id`) and use its etag.
 */
  etag: z.string().nullable(),
  /** etag !== null: top-level, so it can be edited, completed, reopened and deleted here. */
  editable: z.boolean(),
});
export type AppleReminder = z.infer<typeof appleReminderSchema>;

/** GET /apple/reminders: pages of at most 50; `nextCursor` null on the last page. */
export type AppleReminderPage = { items: AppleReminder[]; nextCursor: string | null };

/** GET /apple/reminders/:id: the reminder and its subtasks (open by date, then completed), read only. */
export type AppleReminderDetail = AppleReminder & { subtasks: AppleReminder[] };

/** A due date, and a time in the account time zone (null = all day). */
export const appleDueInputSchema = z.object({
  date: calendarDateSchema,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
});
export type AppleDueInput = z.infer<typeof appleDueInputSchema>;

const reminderTitleSchema = z.string().trim().min(1).max(APPLE_REMINDER_LIMITS.title);
/** Empty or null removes the notes. */
const reminderNotesSchema = z.string().max(APPLE_REMINDER_LIMITS.notes).nullable();

/** POST /apple/reminders. `clientRef` is made by the web when the dialog opens and reused for a retry. */
export const appleReminderCreateInputSchema = z.object({
  clientRef: z.uuid(),
  listId: appleReminderListIdSchema,
  title: reminderTitleSchema,
  notes: reminderNotesSchema.optional(),
  due: appleDueInputSchema.nullable().optional(),
  priority: applePrioritySchema.default("none"),
});
export type AppleReminderCreateInput = z.infer<typeof appleReminderCreateInputSchema>;

/**
 * PATCH /apple/reminders/:id: only the fields present change. `baseEtag` is the etag the owner saw; when the reminder
 * changed since, nothing is written (409 APPLE_REMINDER_CHANGED). `due: null` removes the due date.
 * An etag taken from a list page (leading `~`) authorises only `completed`; any other field is 400.
 */
export const appleReminderUpdateInputSchema = z
  .object({
    baseEtag: z.string().min(1).max(256),
    title: reminderTitleSchema.optional(),
    notes: reminderNotesSchema.optional(),
    due: appleDueInputSchema.nullable().optional(),
    priority: applePrioritySchema.optional(),
    completed: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: "Nothing to change" });
export type AppleReminderUpdateInput = z.infer<typeof appleReminderUpdateInputSchema>;

export const appleReminderRefSchema = z.object({ id: appleReminderIdSchema, etag: z.string() });
/** Answer of POST /apple/reminders: 201, also for a repeated `clientRef` (the bridge answers it like a new one). */
export type AppleReminderRef = z.infer<typeof appleReminderRefSchema>;

/** DELETE /apple/reminders/:id?etag=: the etag the owner saw; a changed reminder is not deleted. */
export const appleReminderDeleteParamsSchema = z.object({ etag: z.string().min(1).max(256) });
export type AppleReminderDeleteParams = z.infer<typeof appleReminderDeleteParamsSchema>;

/** Answer of PATCH. `advanced`: a repeating reminder was completed and moved to its next date (it stays open). */
export type AppleReminderUpdateResult = { etag: string; advanced: boolean };

// ---- notes ----

/** Note and folder ids as the bridge makes them (a UUID, `DefaultFolder-CloudKit`): safe in a path. */
export const appleNoteIdSchema = z.string().regex(/^(?!\.{1,2}$)[A-Za-z0-9_.:-]{1,128}$/);
export const appleNoteFolderIdSchema = appleNoteIdSchema;
/** The id of a new note, chosen by the web when the dialog opens (`crypto.randomUUID().toUpperCase()`). */
export const appleNewNoteIdSchema = z.string().regex(/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);

export const APPLE_NOTE_LIMITS = { text: 100_000, query: 200 } as const;

export const appleNoteFolderSchema = z.object({
  id: appleNoteFolderIdSchema,
  name: z.string(),
  /** Folders nest; null at the top. */
  parentId: appleNoteFolderIdSchema.nullable(),
  count: z.number().int().min(0),
  /** "Recently Deleted": read only; its notes can only be restored. */
  isTrash: z.boolean(),
});
export type AppleNoteFolder = z.infer<typeof appleNoteFolderSchema>;

/** GET /apple/notes/folders, in the bridge's order. */
export type AppleNoteFolderAnswer = { items: AppleNoteFolder[] };

/** GET /apple/notes. Without `folder`: every note outside Recently Deleted. `q` searches outside it too. */
export const appleNoteParamsSchema = z.object({
  folder: appleNoteFolderIdSchema.optional(),
  q: z.string().trim().max(APPLE_NOTE_LIMITS.query).optional(),
  cursor: appleCursorSchema.optional(),
});
export type AppleNoteParams = z.infer<typeof appleNoteParamsSchema>;

export const appleNoteItemSchema = z.object({
  id: appleNoteIdSchema,
  title: z.string(),
  snippet: z.string(),
  folderId: appleNoteFolderIdSchema.nullable(),
  pinned: z.boolean(),
  /** Locked with a password on the Apple device: no text is read, nothing is changed here. */
  locked: z.boolean(),
  modifiedAt: z.iso.datetime().nullable(),
  hasAttachments: z.boolean(),
});
export type AppleNoteItem = z.infer<typeof appleNoteItemSchema>;

/** GET /apple/notes: pinned first, then most recently changed; pages of at most 50. */
export type AppleNotePage = { items: AppleNoteItem[]; nextCursor: string | null };

export const appleNoteSchema = appleNoteItemSchema.extend({
  createdAt: z.iso.datetime().nullable(),
  /** Built by Philotes from the note's text and formatting, then passed through the mail sanitiser. Null when locked or not read yet. */
  html: z.string().nullable(),
  /** Attachments sit in the text as placeholders; their names are not known. */
  attachmentCount: z.number().int().min(0),
  /** The sanitiser's input cap cut the HTML: the reader says the note is shown in part. */
  truncated: z.boolean(),
  /** In Recently Deleted: only Restore. */
  inTrash: z.boolean(),
});
export type AppleNote = z.infer<typeof appleNoteSchema>;

/** POST /apple/notes: a new plain-text note (its first line becomes the title on Apple's side). */
export const appleNoteCreateInputSchema = z.object({
  id: appleNewNoteIdSchema,
  /** Absent: Apple's default "Notes" folder. Never Recently Deleted. */
  folder: appleNoteFolderIdSchema.optional(),
  text: z
    .string()
    .max(APPLE_NOTE_LIMITS.text)
    .refine((v) => v.trim() !== "", { message: "Write something" }),
});
export type AppleNoteCreateInput = z.infer<typeof appleNoteCreateInputSchema>;

/** POST /apple/notes/:id/move. */
export const appleNoteMoveInputSchema = z.object({ folder: appleNoteFolderIdSchema });
export type AppleNoteMoveInput = z.infer<typeof appleNoteMoveInputSchema>;

/** POST /apple/notes/:id/restore. Absent folder: Apple's default "Notes" folder. */
export const appleNoteRestoreInputSchema = z.object({ folder: appleNoteFolderIdSchema.optional() });
export type AppleNoteRestoreInput = z.infer<typeof appleNoteRestoreInputSchema>;

/** Answer of move, trash and restore: where the note is now. */
export type AppleNoteFiled = { folderId: string };

// ---- errors ----

/** `details.what` of 404 APPLE_NOT_FOUND. `folder` is a note folder or a Drive folder; `item` a Drive file or folder (v0.7). */
export const appleNotFoundKinds = ["reminder", "list", "note", "folder", "item", "photo", "album"] as const;
/** `details.reason` of 409 APPLE_NOTE_READ_ONLY. */
export const appleNoteReadOnlyReasons = ["locked", "shared", "in_trash"] as const;
/** `details.reason` of 502 APPLE_BRIDGE_UNREACHABLE. */
export const appleUnreachableReasons = ["network", "timeout", "too_large", "protocol"] as const;

// Scheme, host and optional port; no user, path, query or fragment. (`shared` has no URL global: plain text rules.)
const BRIDGE_ORIGIN = /^(https?):\/\/([a-z0-9.-]{1,253})(?::(\d{1,5}))?\/?$/i;

// Plain http only to a private-network host: the bridge normally sits next to Philotes on a Docker network.
// Also the rule of the external AI server's address (v0.9, `aiExternalUrlSchema`).
export function isServiceOrigin(value: string): boolean {
  const m = BRIDGE_ORIGIN.exec(value);
  if (!m || (m[3] !== undefined && Number(m[3]) > 65535)) return false;
  const host = m[2].toLowerCase();
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return false;
  if (m[1].toLowerCase() === "https") return true;
  if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host)) return !/^\d+$/.test(host);
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ip || ip.slice(1).some((o) => Number(o) > 255)) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
