// API contract of the "icloud" feature (v0.5): the owner's iCloud calendar (CalDAV, read and written live) and
// contacts (CardDAV, imported on demand, never written). No event is stored; an event is addressed by the stored
// calendar's id and its resource name.
import { z } from "zod";
import { calendarDateSchema, idSchema } from "./common.js";
import { calendarMonthStringSchema } from "./dates.js";
import { mailAddressSchema } from "./mail.js";
import { transferPreviewLimit, transferPreviewPersonSchema, transferRejectedReasons, transferWarningSchema } from "./transfer.js";

// ---- accounts ----

/** "dev" exists only when the server was started with DAV_DEV_URL (never in production). */
export const icloudProviders = ["icloud", "dev"] as const;
export const icloudProviderSchema = z.enum(icloudProviders);
export type IcloudProvider = z.infer<typeof icloudProviderSchema>;

export const icloudAccountStatuses = ["active", "auth_error"] as const;
export const icloudAccountStatusSchema = z.enum(icloudAccountStatuses);
export type IcloudAccountStatus = z.infer<typeof icloudAccountStatusSchema>;

/** Why talking to iCloud failed. Only these codes leave the server, never Apple's own text, a URL or a path. */
export const icloudFailureCodes = [
  "AUTH_FAILED",
  "HOST_REFUSED",
  "HOST_UNREACHABLE",
  "TLS_FAILED",
  "TIMEOUT",
  "RATE_LIMITED",
  "SERVER_ERROR",
  "TOO_LARGE",
  "PROTOCOL",
  "UNKNOWN",
] as const;
export const icloudFailureCodeSchema = z.enum(icloudFailureCodes);
export type IcloudFailureCode = z.infer<typeof icloudFailureCodeSchema>;

/** `lastErrorCode` of an account: AUTH_FAILED (confirmed by the gate), or SECRET_UNREADABLE when SECRET_KEY changed. */
export const icloudAccountErrorCodes = ["AUTH_FAILED", "SECRET_UNREADABLE"] as const;

/** The password never leaves the server: no route returns it, not even masked. */
export const icloudAccountSchema = z.object({
  id: idSchema,
  provider: icloudProviderSchema,
  /** The Apple Account e-mail, lower case. */
  appleId: z.string(),
  status: icloudAccountStatusSchema,
  lastErrorCode: z.enum(icloudAccountErrorCodes).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type IcloudAccount = z.infer<typeof icloudAccountSchema>;

/** GET /icloud/accounts: the accounts (oldest first) and the providers this installation offers. */
export type IcloudAccountList = { items: IcloudAccount[]; providers: IcloudProvider[] };

const icloudPasswordSchema = z.string().min(1).max(512);

/** POST /icloud/accounts. CalDAV and CardDAV are both tested before anything is saved. */
export const icloudAccountCreateInputSchema = z.object({
  provider: icloudProviderSchema,
  appleId: mailAddressSchema,
  password: icloudPasswordSchema,
});
export type IcloudAccountCreateInput = z.infer<typeof icloudAccountCreateInputSchema>;

/** PATCH /icloud/accounts/:id: a new app-specific password, tested before it replaces the stored one. */
export const icloudAccountPasswordInputSchema = z.object({ password: icloudPasswordSchema });
export type IcloudAccountPasswordInput = z.infer<typeof icloudAccountPasswordInputSchema>;

export const icloudProbeSchema = z.object({ ok: z.boolean(), code: icloudFailureCodeSchema.nullable() });
export type IcloudProbe = z.infer<typeof icloudProbeSchema>;

/** POST /icloud/accounts/:id/test, and `details.test` of 400 ICLOUD_LOGIN_FAILED. */
export const icloudLoginTestSchema = z.object({ caldav: icloudProbeSchema, carddav: icloudProbeSchema });
export type IcloudLoginTest = z.infer<typeof icloudLoginTestSchema>;

// ---- failures of one part of a list ----

/** The error codes a list answer can report for one account or calendar while the others still answer. */
export const icloudPartErrorCodes = [
  "ICLOUD_ACCOUNT_AUTH_ERROR",
  "ICLOUD_AUTH_FAILED",
  "ICLOUD_PROVIDER_UNAVAILABLE",
  "ICLOUD_UNAVAILABLE",
  "ICLOUD_TIMEOUT",
  "ICLOUD_TOO_LARGE",
  "ICLOUD_NOT_FOUND",
] as const;

export const icloudPartFailureSchema = z.object({
  accountId: idSchema,
  /** Null when the whole account failed. */
  calendarId: idSchema.nullable(),
  code: z.enum(icloudPartErrorCodes),
  /** The lower-level reason, when there is one (ICLOUD_UNAVAILABLE carries it). */
  failure: icloudFailureCodeSchema.nullable(),
});
export type IcloudPartFailure = z.infer<typeof icloudPartFailureSchema>;

// ---- calendars ----

export const icloudCalendarSchema = z.object({
  id: idSchema,
  accountId: idSchema,
  name: z.string(),
  /** `#rrggbb` from iCloud's calendar colour, or null. Drawn only as a small mark, never as text or fill. */
  color: z.string().regex(/^#[0-9a-f]{6}$/).nullable(),
  /** Shared without write, or privileges unknown: shown, never written. */
  readOnly: z.boolean(),
  shown: z.boolean(),
  /** The calendar that receives new events (one in the whole installation, always writable). */
  isDefault: z.boolean(),
});
export type IcloudCalendar = z.infer<typeof icloudCalendarSchema>;

/** GET /icloud/calendars: accounts in creation order, then the server's order. */
export type IcloudCalendarList = { items: IcloudCalendar[]; failures: IcloudPartFailure[] };

/** PATCH /icloud/calendars/:id. The default can only move to another writable calendar. */
export const icloudCalendarUpdateInputSchema = z
  .object({ shown: z.boolean().optional(), isDefault: z.literal(true).optional() })
  .refine((v) => v.shown !== undefined || v.isDefault !== undefined, { message: "Nothing to change" });
export type IcloudCalendarUpdateInput = z.infer<typeof icloudCalendarUpdateInputSchema>;

// ---- events ----

/** base64url of an event's resource name (the last segment of its href, at most 255 UTF-8 bytes), like mail's folder ids. */
export const icloudResourceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,340}$/);

/** A wall time in the account time zone, to the minute. */
export const icloudLocalDateTimeSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/)
  // 02-30 and 02-29 of a common year match the pattern; Date would carry them into March, so they are refused instead.
  .refine((v) => new Date(`${v}:00Z`).toISOString().startsWith(v), { message: "Not a real date" });

export const icloudWeekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export const icloudWeekdaySchema = z.enum(icloudWeekdays);
export type IcloudWeekday = z.infer<typeof icloudWeekdaySchema>;

export const ICLOUD_EVENT_LIMITS = { title: 500, location: 500, notes: 10_000, repeatCount: 999 } as const;

/** The simple repetition the form offers. Any other rule is read and kept, but set only on another device. */
export const icloudRepeatSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  /** Weekly only; absent or empty = the start's weekday. */
  weekdays: z.array(icloudWeekdaySchema).max(7).optional(),
  ends: z.discriminatedUnion("type", [
    z.object({ type: z.literal("never") }),
    z.object({ type: z.literal("count"), count: z.number().int().min(1).max(ICLOUD_EVENT_LIMITS.repeatCount) }),
    /** Inclusive, in the account time zone. */
    z.object({ type: z.literal("until"), date: calendarDateSchema }),
  ]),
});
export type IcloudRepeat = z.infer<typeof icloudRepeatSchema>;

/** GET /icloud/events?month=YYYY-MM (the month in the account time zone). */
export const icloudEventsParamsSchema = z.object({ month: calendarMonthStringSchema });
export type IcloudEventsParams = z.infer<typeof icloudEventsParamsSchema>;

/** One instance in the month view. A recurring series gives one item per occurrence. */
export const icloudEventSchema = z.object({
  /** Unique in the answer: `<calendarId>/<resource>/<recurrenceId or "">`. */
  key: z.string(),
  calendarId: idSchema,
  resource: icloudResourceIdSchema,
  /** Empty when the event has none; the web shows "(No title)". */
  title: z.string(),
  location: z.string().nullable(),
  allDay: z.boolean(),
  /** Timed events, ISO UTC; null when all-day. A zero-length event has `end` equal to `start`. */
  start: z.iso.datetime().nullable(),
  end: z.iso.datetime().nullable(),
  /** All-day events; the end is exclusive (iCalendar's DTEND). Null when timed. */
  startDate: calendarDateSchema.nullable(),
  endDate: calendarDateSchema.nullable(),
  /** The days the instance touches in the account time zone, inclusive: the web places it on these days. */
  firstDate: calendarDateSchema,
  lastDate: calendarDateSchema,
  recurring: z.boolean(),
  /** The instance's original start (ISO instant, or a date when all-day); null when the event does not repeat. */
  recurrenceId: z.string().nullable(),
  editable: z.boolean(),
});
export type IcloudEvent = z.infer<typeof icloudEventSchema>;

export type IcloudEventList = {
  month: string;
  items: IcloudEvent[];
  /** Repeating events whose rule Philotes cannot expand (or that hit a limit): master values, `recurrenceId` null. */
  unplaced: IcloudEvent[];
  failures: IcloudPartFailure[];
};

export const icloudReadOnlyReasons = ["calendar_read_only", "invitation", "unsupported"] as const;
export const icloudReadOnlyReasonSchema = z.enum(icloudReadOnlyReasons);
export type IcloudReadOnlyReason = z.infer<typeof icloudReadOnlyReasonSchema>;

/** GET /icloud/calendars/:calendarId/events/:resource: the series as a whole, for the event dialog. */
export const icloudEventSeriesSchema = z.object({
  calendarId: idSchema,
  resource: icloudResourceIdSchema,
  /** Null only for a resource the server gave no etag (then read-only). */
  etag: z.string().nullable(),
  uid: z.string(),
  title: z.string(),
  location: z.string().nullable(),
  notes: z.string().nullable(),
  allDay: z.boolean(),
  /** The master's times as wall times in the account time zone (timed events). */
  start: icloudLocalDateTimeSchema.nullable(),
  end: icloudLocalDateTimeSchema.nullable(),
  /** All-day; end exclusive. */
  startDate: calendarDateSchema.nullable(),
  endDate: calendarDateSchema.nullable(),
  /** The rule in the simple form, or null (no rule, or a rule that does not fit: see `repeatCustom`). */
  repeat: icloudRepeatSchema.nullable(),
  /** A rule exists that the simple form cannot show; it is kept unless the owner replaces it. */
  repeatCustom: z.boolean(),
  /** Occurrences were changed, removed or added on another device: times and repetition cannot change here. */
  hasExceptions: z.boolean(),
  editable: z.boolean(),
  readOnlyReason: icloudReadOnlyReasonSchema.nullable(),
});
export type IcloudEventSeries = z.infer<typeof icloudEventSeriesSchema>;

const eventTextFields = {
  title: z.string().trim().min(1).max(ICLOUD_EVENT_LIMITS.title),
  location: z.string().trim().max(ICLOUD_EVENT_LIMITS.location).nullish(),
  notes: z.string().trim().max(ICLOUD_EVENT_LIMITS.notes).nullish(),
};

const timedFields = { allDay: z.literal(false), start: icloudLocalDateTimeSchema, end: icloudLocalDateTimeSchema };
/** All-day: `endDate` is exclusive (iCalendar's DTEND), so a one-day event ends the next day. */
const allDayFields = { allDay: z.literal(true), startDate: calendarDateSchema, endDate: calendarDateSchema };

type EventTimes = { allDay: false; start: string; end: string } | { allDay: true; startDate: string; endDate: string };

/**
 * The formats sort like time, so text comparison is enough. A timed event may end at its start (a point in
 * time, as iCloud allows); an all-day end is exclusive and must be later. A repetition cannot end before it starts.
 */
function checkEvent(value: EventTimes & { repeat?: IcloudRepeat | null }, ctx: z.RefinementCtx) {
  const firstDay = value.allDay ? value.startDate : value.start.slice(0, 10);
  if (value.allDay ? value.endDate <= value.startDate : value.end < value.start) {
    ctx.addIssue({ code: "custom", path: [value.allDay ? "endDate" : "end"], message: "The end must be after the start" });
  }
  const ends = value.repeat?.ends;
  if (ends?.type === "until" && ends.date < firstDay) {
    ctx.addIssue({ code: "custom", path: ["repeat", "ends", "date"], message: "The repetition cannot end before the start" });
  }
}

/** POST /icloud/calendars/:calendarId/events. `uid` is made by the web when the dialog opens and reused for a retry. */
const createFields = { uid: z.uuid(), ...eventTextFields, repeat: icloudRepeatSchema.nullish() };
export const icloudEventCreateInputSchema = z
  .discriminatedUnion("allDay", [z.object({ ...createFields, ...timedFields }), z.object({ ...createFields, ...allDayFields })])
  .superRefine(checkEvent);
export type IcloudEventCreateInput = z.infer<typeof icloudEventCreateInputSchema>;

/**
 * PATCH /icloud/calendars/:calendarId/events/:resource: the whole series. `etag` is the one the owner saw.
 * `repeat` absent = keep the rule exactly as it is; null = no repetition.
 */
const updateFields = { etag: z.string().min(1).max(1024), ...eventTextFields, repeat: icloudRepeatSchema.nullable().optional() };
export const icloudEventUpdateInputSchema = z
  .discriminatedUnion("allDay", [z.object({ ...updateFields, ...timedFields }), z.object({ ...updateFields, ...allDayFields })])
  .superRefine(checkEvent);
export type IcloudEventUpdateInput = z.infer<typeof icloudEventUpdateInputSchema>;

/** DELETE /icloud/calendars/:calendarId/events/:resource?etag=: the whole resource (every occurrence). */
export const icloudEventDeleteParamsSchema = z.object({ etag: z.string().min(1).max(1024) });
export type IcloudEventDeleteParams = z.infer<typeof icloudEventDeleteParamsSchema>;

/** Answer of create and edit. */
export const icloudEventRefSchema = z.object({
  calendarId: idSchema,
  resource: icloudResourceIdSchema,
  etag: z.string().nullable(),
});
export type IcloudEventRef = z.infer<typeof icloudEventRefSchema>;

// ---- contacts (import only) ----

/** The parts of a card compared to tell "changed on Apple's side"; translated by the web. */
export const icloudContactFields = ["name", "phone", "email", "address", "url", "social", "dates", "notes", "work"] as const;
export const icloudContactFieldSchema = z.enum(icloudContactFields);
export type IcloudContactField = z.infer<typeof icloudContactFieldSchema>;

const icloudPersonRefSchema = z.object({ id: idSchema, displayName: z.string() });

export const icloudContactRejectedReasons = [...transferRejectedReasons, "too_large"] as const;
export const icloudContactRejectedSchema = z.object({
  /** 1-based among the cards fetched by this preview. */
  position: z.number().int().positive(),
  reason: z.enum(icloudContactRejectedReasons),
});
export type IcloudContactRejected = z.infer<typeof icloudContactRejectedSchema>;

/** POST /icloud/accounts/:id/contacts/preview. Lists are capped at `transferPreviewLimit`; `counts` covers everything. */
export const icloudContactsPreviewSchema = z.object({
  /** Held in server memory; the import applies exactly this preview. */
  token: z.uuid(),
  expiresAt: z.iso.datetime(),
  /** Every card of every book was listed; when false, nothing is reported as removed. */
  complete: z.boolean(),
  counts: z.object({
    cards: z.number().int(),
    new: z.number().int(),
    duplicates: z.number().int(),
    unchanged: z.number().int(),
    changed: z.number().int(),
    removed: z.number().int(),
    ignored: z.number().int(),
    rejected: z.number().int(),
  }),
  /** The new cards (`position` is what `ignore` refers to); `duplicateOf` = the stored person it matches. */
  people: z.array(transferPreviewPersonSchema),
  groupsToCreate: z.array(z.string()),
  /** Linked people whose card changed in iCloud. Philotes never updates them. */
  changed: z.array(z.object({ person: icloudPersonRefSchema, fields: z.array(icloudContactFieldSchema) })),
  /** Linked people whose card is no longer in iCloud. Nothing is deleted in Philotes. */
  removed: z.array(z.object({ person: icloudPersonRefSchema })),
  warnings: z.array(transferWarningSchema),
  rejected: z.array(icloudContactRejectedSchema),
});
export type IcloudContactsPreview = z.infer<typeof icloudContactsPreviewSchema>;

/** POST /icloud/accounts/:id/contacts/import. */
export const icloudContactsImportInputSchema = z.object({
  token: z.uuid(),
  /** New cards that match a stored person: link them to it (nothing created or changed), or create them anyway. */
  duplicates: z.enum(["link", "create"]).default("link"),
  /** Positions of new cards the owner does not want: remembered, never offered again. */
  ignore: z.array(z.number().int().positive()).max(transferPreviewLimit).default([]),
});
export type IcloudContactsImportInput = z.infer<typeof icloudContactsImportInputSchema>;

export const icloudContactsResultSchema = z.object({
  created: z.object({ people: z.number().int(), groups: z.number().int(), importantDates: z.number().int() }),
  /** New cards linked to an existing person. */
  linked: z.number().int(),
  ignored: z.number().int(),
  /** Changes and removals reported by the preview, now acknowledged (not reported again). */
  changedAcknowledged: z.number().int(),
  removedAcknowledged: z.number().int(),
  rejected: z.number().int(),
  warnings: z.array(transferWarningSchema),
});
export type IcloudContactsResult = z.infer<typeof icloudContactsResultSchema>;
