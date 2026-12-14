// The data contract: every table of the application, in one file.
// Change it, then run `tools/check.sh run npm run db:generate -w server` to produce the SQL migration.
// Allowed values of `kind`-like columns are enforced by check constraints; the zod enums in
// shared/src/<feature>.ts must list the same values.
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
  createdAt: timestamptz("created_at").notNull().defaultNow(),
  updatedAt: timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
/** Calendar date, read and written as `YYYY-MM-DD`. */
const calendarDate = (name: string) => date(name, { mode: "string" });

export const account = pgTable(
  "account",
  {
    id: id(),
    displayName: text("display_name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    locale: text("locale").notNull().default("pt-BR"),
    timezone: text("timezone").notNull().default("UTC"),
    theme: text("theme").notNull().default("system"),
    // Unique and always true: a second account row is impossible.
    singleton: boolean("singleton").notNull().default(true).unique(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("account_email_key").on(sql`lower(${t.email})`),
    check("account_singleton_check", sql`${t.singleton}`),
    check("account_theme_check", sql`${t.theme} in ('system', 'light', 'dark')`),
  ],
);

export const sessions = pgTable("sessions", {
  id: id(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamptz("expires_at").notNull(),
  lastSeenAt: timestamptz("last_seen_at").notNull().defaultNow(),
  userAgent: text("user_agent"),
  ...timestamps(),
});

export const people = pgTable(
  "people",
  {
    id: id(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    nickname: text("nickname"),
    displayName: text("display_name").notNull(),
    pronouns: text("pronouns"),
    howWeMet: text("how_we_met"),
    notes: text("notes"),
    favorite: boolean("favorite").notNull().default(false),
    keepInTouchDays: integer("keep_in_touch_days"),
    lastContactAt: timestamptz("last_contact_at"),
    // Unaccented lower-case names, nickname and contact values; see lib/text.ts.
    searchText: text("search_text").notNull().default(""),
    deletedAt: timestamptz("deleted_at"),
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => people.id, { onDelete: "cascade" }),
    ...timestamps(),
  },
  (t) => [
    index("people_search_text_idx").using("gin", t.searchText.op("gin_trgm_ops")),
    index("people_deleted_at_idx").on(t.deletedAt),
    check("people_keep_in_touch_days_check", sql`${t.keepInTouchDays} > 0`),
  ],
);

export const personContactPoints = pgTable(
  "person_contact_points",
  {
    id: id(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label"),
    value: text("value").notNull(),
    // Address parts and coordinates.
    details: jsonb("details"),
    isPrimary: boolean("is_primary").notNull().default(false),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    index("person_contact_points_person_id_idx").on(t.personId),
    check("person_contact_points_kind_check", sql`${t.kind} in ('phone', 'email', 'address', 'url', 'social')`),
  ],
);

export const personFields = pgTable(
  "person_fields",
  {
    id: id(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    value: text("value").notNull(),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [index("person_fields_person_id_idx").on(t.personId)],
);

export const groups = pgTable(
  "groups",
  {
    id: id(),
    name: text("name").notNull(),
    color: text("color"),
    description: text("description"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("groups_name_key").on(sql`lower(${t.name})`)],
);

export const personGroups = pgTable(
  "person_groups",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.personId, t.groupId] }), index("person_groups_group_id_idx").on(t.groupId)],
);

export const relationshipTypes = pgTable(
  "relationship_types",
  {
    id: id(),
    // System types have a key (translated in the UI); custom types have a name instead.
    key: text("key").unique(),
    name: text("name"),
    // Equals the type's own id when the relationship is symmetric.
    inverseTypeId: uuid("inverse_type_id").references((): AnyPgColumn => relationshipTypes.id, {
      onDelete: "set null",
    }),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [check("relationship_types_key_or_name_check", sql`${t.key} is not null or ${t.name} is not null`)],
);

export const relationships = pgTable(
  "relationships",
  {
    id: id(),
    fromPersonId: uuid("from_person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    toPersonId: uuid("to_person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    typeId: uuid("type_id")
      .notNull()
      .references(() => relationshipTypes.id),
    notes: text("notes"),
    ...timestamps(),
  },
  (t) => [
    unique("relationships_from_to_type_key").on(t.fromPersonId, t.toPersonId, t.typeId),
    index("relationships_to_person_id_idx").on(t.toPersonId),
    check("relationships_not_self_check", sql`${t.fromPersonId} <> ${t.toPersonId}`),
  ],
);

export const importantDates = pgTable(
  "important_dates",
  {
    id: id(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label"),
    month: integer("month").notNull(),
    day: integer("day").notNull(),
    year: integer("year"),
    recurring: boolean("recurring").notNull().default(true),
    // Null means no reminder.
    remindDaysBefore: integer("remind_days_before"),
    notes: text("notes"),
    ...timestamps(),
  },
  (t) => [
    index("important_dates_person_id_idx").on(t.personId),
    index("important_dates_month_day_idx").on(t.month, t.day),
    uniqueIndex("important_dates_one_birthday_key").on(t.personId).where(sql`${t.kind} = 'birthday'`),
    check("important_dates_kind_check", sql`${t.kind} in ('birthday', 'anniversary', 'memorial', 'custom')`),
    // Feb 29 is allowed; in non-leap years it falls on Feb 28.
    check(
      "important_dates_month_day_check",
      sql`${t.month} between 1 and 12 and ${t.day} between 1 and case when ${t.month} = 2 then 29 when ${t.month} in (4, 6, 9, 11) then 30 else 31 end`,
    ),
    check("important_dates_remind_days_before_check", sql`${t.remindDaysBefore} >= 0`),
  ],
);

export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    notes: text("notes"),
    dueOn: calendarDate("due_on").notNull(),
    recurrence: text("recurrence").notNull().default("none"),
    doneAt: timestamptz("done_at"),
    // Day of the month the owner chose; recurring reminders return to it (clamped) after a short month.
    anchorDay: integer("anchor_day"),
    ...timestamps(),
  },
  (t) => [
    index("reminders_due_on_idx").on(t.dueOn),
    index("reminders_person_id_idx").on(t.personId),
    check("reminders_recurrence_check", sql`${t.recurrence} in ('none', 'weekly', 'monthly', 'yearly')`),
    check("reminders_anchor_day_check", sql`${t.anchorDay} between 1 and 31`),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    happenedOn: calendarDate("happened_on").notNull(),
    kind: text("kind").notNull().default("note"),
    title: text("title"),
    body: text("body"),
    deletedAt: timestamptz("deleted_at"),
    ...timestamps(),
  },
  (t) => [
    index("journal_entries_happened_on_idx").on(t.happenedOn),
    check("journal_entries_kind_check", sql`${t.kind} in ('note', 'call', 'meeting', 'message', 'other')`),
  ],
);

export const journalEntryPeople = pgTable(
  "journal_entry_people",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.personId] }), index("journal_entry_people_person_id_idx").on(t.personId)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
    dueOn: calendarDate("due_on").notNull(),
    // Makes the scheduler idempotent, e.g. `date:<id>:2027-03-14`.
    occurrenceKey: text("occurrence_key").notNull().unique(),
    readAt: timestamptz("read_at"),
    ...timestamps(),
  },
  (t) => [
    index("notifications_due_on_idx").on(t.dueOn),
    check("notifications_kind_check", sql`${t.kind} in ('date', 'reminder', 'keep_in_touch')`),
  ],
);

/** Installation settings edited on screen (key/value). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamptz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

// ---- v0.2: connections and conversations ----

/** One account on a messaging channel. `secret` is sealed by lib/secretBox.ts and never leaves the server. */
export const connections = pgTable(
  "connections",
  {
    id: id(),
    channel: text("channel").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("disconnected"),
    statusDetail: text("status_detail"),
    enabled: boolean("enabled").notNull().default(true),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    secret: text("secret"),
    syncCursor: text("sync_cursor"),
    selfExternalId: text("self_external_id"),
    ...timestamps(),
  },
  (t) => [
    check("connections_status_check", sql`${t.status} in ('disconnected', 'pairing', 'connecting', 'connected', 'error')`),
  ],
);

/** The other side of a conversation as the channel knows it. */
export const identities = pgTable(
  "identities",
  {
    id: id(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    displayName: text("display_name"),
    // Bare digits.
    phone: text("phone"),
    avatarMediaId: uuid("avatar_media_id").references((): AnyPgColumn => mediaFiles.id, { onDelete: "set null" }),
    isGroup: boolean("is_group").notNull().default(false),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ...timestamps(),
  },
  (t) => [
    unique("identities_connection_external_key").on(t.connectionId, t.externalId),
    index("identities_person_id_idx").on(t.personId),
  ],
);

/** Exactly one per identity; it simply exists (never opened, closed or assigned). */
export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    identityId: uuid("identity_id")
      .notNull()
      .references(() => identities.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    archivedAt: timestamptz("archived_at"),
    blockedAt: timestamptz("blocked_at"),
    mutedUntil: timestamptz("muted_until"),
    clearedAt: timestamptz("cleared_at"),
    viewedAt: timestamptz("viewed_at"),
    // Moves only forward; reactions never move it.
    lastMessageAt: timestamptz("last_message_at"),
    ...timestamps(),
  },
  (t) => [
    unique("conversations_identity_id_key").on(t.identityId),
    index("conversations_connection_id_idx").on(t.connectionId),
    index("conversations_recent_idx").on(sql`coalesce(${t.lastMessageAt}, ${t.createdAt}) desc`, sql`${t.id} desc`),
  ],
);

/** Bytes live on disk under DATA_DIR/media/<path>, never in the database. */
export const mediaFiles = pgTable(
  "media_files",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references((): AnyPgColumn => conversations.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    name: text("name"),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    thumbPath: text("thumb_path"),
    state: text("state").notNull().default("ready"),
    /** The transcription (audio) or description (image) made by local AI (v0.9). */
    aiText: text("ai_text"),
    ...timestamps(),
  },
  (t) => [
    index("media_files_conversation_id_idx").on(t.conversationId),
    check("media_files_state_check", sql`${t.state} in ('ready', 'pending', 'unavailable')`),
  ],
);

/** `id` is the channel's message id and repeats across conversations: every lookup is scoped by conversation. */
export const messages = pgTable(
  "messages",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    clientId: text("client_id"),
    fromMe: boolean("from_me").notNull(),
    authorIdentityId: uuid("author_identity_id").references(() => identities.id, { onDelete: "set null" }),
    kind: text("kind").notNull().default("text"),
    body: text("body"),
    ack: smallint("ack").notNull().default(0),
    // Reactions: the message reacted to.
    quotedId: text("quoted_id"),
    mediaId: uuid("media_id").references(() => mediaFiles.id, { onDelete: "set null" }),
    isEdited: boolean("is_edited").notNull().default(false),
    isDeleted: boolean("is_deleted").notNull().default(false),
    isForwarded: boolean("is_forwarded").notNull().default(false),
    isStarred: boolean("is_starred").notNull().default(false),
    sentAt: timestamptz("sent_at").notNull(),
    // Channel time cut to whole seconds (channels like WhatsApp give seconds, our own sends carry milliseconds):
    // messages sort by it, then by arrival (`seq`), then by id.
    sortAt: timestamp("sort_at")
      .notNull()
      .generatedAlwaysAs(sql`date_trunc('second', sent_at at time zone 'UTC')`),
    // Arrival order of live messages; history sync rows get 0, so they never count as arrived (unread, our last send).
    seq: bigint("seq", { mode: "number" }).notNull().generatedByDefaultAsIdentity(),
    raw: jsonb("raw"),
    error: jsonb("error").$type<{ message: string; uncertain?: boolean }>(),
    searchText: text("search_text").notNull().default(""),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.id] }),
    unique("messages_client_id_key").on(t.clientId),
    index("messages_conversation_order_idx").on(t.conversationId, t.sortAt.desc().nullsFirst(), t.seq.desc().nullsFirst(), t.id.desc().nullsFirst()),
    // Unread: our last message and the messages that arrived after it.
    index("messages_conversation_seq_idx").on(t.conversationId, t.seq),
    index("messages_search_text_idx").using("gin", t.searchText.op("gin_trgm_ops")),
    // One reaction per author and target: the same author reacting again replaces the row.
    uniqueIndex("messages_reaction_author_key")
      .on(t.conversationId, t.quotedId, t.fromMe, sql`coalesce(${t.authorIdentityId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.kind} = 'reaction'`),
    check(
      "messages_kind_check",
      sql`${t.kind} in ('text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contact', 'reaction', 'system', 'unsupported')`,
    ),
    check("messages_ack_check", sql`${t.ack} between -1 and 5`),
  ],
);

/** Previous texts of an edited message. */
export const messageEdits = pgTable(
  "message_edits",
  {
    id: id(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: text("message_id").notNull(),
    body: text("body"),
    editedAt: timestamptz("edited_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.conversationId, t.messageId], foreignColumns: [messages.conversationId, messages.id] })
      .onDelete("cascade")
      .onUpdate("cascade"),
    index("message_edits_message_idx").on(t.conversationId, t.messageId),
  ],
);

/** Key store of the WhatsApp connector. */
export const waKeys = pgTable(
  "wa_keys",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.type, t.key] })],
);

/** Alternate id (LID) to phone id of the WhatsApp connector. */
export const waLidMap = pgTable(
  "wa_lid_map",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    lid: text("lid").notNull(),
    phoneJid: text("phone_jid").notNull(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.lid] })],
);

/** Matrix events that failed while handled by the sync loop (docs/ARCHITECTURE.md, "Dead letter"); the event itself is not stored. */
export const matrixDeadLetters = pgTable(
  "matrix_dead_letters",
  {
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => connections.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    roomId: text("room_id").notNull(),
    attempts: integer("attempts").notNull(),
    firstFailedAt: timestamptz("first_failed_at").notNull(),
    lastFailedAt: timestamptz("last_failed_at").notNull(),
    quarantined: boolean("quarantined").notNull().default(false),
    /** Our own error text, at most 500 characters. */
    lastError: text("last_error"),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.eventId] })],
);

// ---- v0.4: e-mail (live mode: nothing of a mailbox is stored, only the accounts and the send keys) ----

/** One of the owner's mailboxes. `secret` is the app password sealed by lib/secretBox.ts; it never leaves the server. */
export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: id(),
    provider: text("provider").notNull(),
    // Lower case.
    address: text("address").notNull(),
    // The IMAP user that logged in (iCloud: the local part or the full address), so later logins do not guess.
    imapUser: text("imap_user").notNull(),
    secret: text("secret").notNull(),
    status: text("status").notNull().default("active"),
    lastErrorCode: text("last_error_code"),
    ...timestamps(),
  },
  (t) => [
    unique("mail_accounts_address_key").on(t.address),
    check("mail_accounts_provider_check", sql`${t.provider} in ('icloud', 'gmail', 'dev')`),
    check("mail_accounts_status_check", sql`${t.status} in ('active', 'auth_error')`),
  ],
);

/** Idempotency key of a send: the same clientId never sends twice, and never sends other content. */
export const mailSends = pgTable(
  "mail_sends",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    // SHA-256 hex of the canonical content.
    fingerprint: text("fingerprint").notNull(),
    state: text("state").notNull(),
    result: jsonb("result").$type<{ messageId: string; rejected: string[]; sentCopy: "provider" | "appended" | "skipped" | "failed" }>(),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.clientId] }),
    index("mail_sends_created_at_idx").on(t.createdAt),
    check("mail_sends_state_check", sql`${t.state} in ('pending', 'sent', 'uncertain')`),
  ],
);

// ---- v0.5: iCloud calendar and contacts (CalDAV, CardDAV) ----

/** One Apple Account for calendar and contacts. Not a mail account: an Apple Account may have no iCloud mailbox. */
export const icloudAccounts = pgTable(
  "icloud_accounts",
  {
    id: id(),
    provider: text("provider").notNull(),
    // Lower case.
    appleId: text("apple_id").notNull(),
    // secretBox of the app-specific password.
    secret: text("secret").notNull(),
    status: text("status").notNull().default("active"),
    lastErrorCode: text("last_error_code"),
    // Discovered once (iCloud's partition hosts), so later requests skip discovery.
    calendarHomeUrl: text("calendar_home_url").notNull(),
    contactsHomeUrl: text("contacts_home_url").notNull(),
    ...timestamps(),
  },
  (t) => [
    unique("icloud_accounts_apple_id_key").on(t.appleId),
    check("icloud_accounts_provider_check", sql`${t.provider} in ('icloud', 'dev')`),
    check("icloud_accounts_status_check", sql`${t.status} in ('active', 'auth_error')`),
  ],
);

/** The owner's choices about his calendars (shown, default); the events themselves are never stored. */
export const icloudCalendars = pgTable(
  "icloud_calendars",
  {
    id: id(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => icloudAccounts.id, { onDelete: "cascade" }),
    // Canonical absolute URL of the collection, with a trailing slash.
    url: text("url").notNull(),
    name: text("name").notNull(),
    color: text("color"),
    readOnly: boolean("read_only").notNull(),
    shown: boolean("shown").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    position: integer("position").notNull(),
    ...timestamps(),
  },
  (t) => [
    unique("icloud_calendars_account_url_key").on(t.accountId, t.url),
    // One calendar receives new events, in the whole installation.
    uniqueIndex("icloud_calendars_default_key").on(t.isDefault).where(sql`${t.isDefault}`),
    check("icloud_calendars_default_writable_check", sql`not (${t.isDefault} and ${t.readOnly})`),
  ],
);

/** Which iCloud card became which person. Only hashes of the card's fields, never its contents. */
export const icloudContactLinks = pgTable(
  "icloud_contact_links",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => icloudAccounts.id, { onDelete: "cascade" }),
    // Canonical path of the card resource.
    cardPath: text("card_path").notNull(),
    // Null once the person is deleted for good: the card is then never offered again.
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    state: text("state").notNull(),
    etag: text("etag"),
    fingerprints: jsonb("fingerprints").$type<Record<string, string>>().notNull(),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.cardPath] }),
    index("icloud_contact_links_person_id_idx").on(t.personId),
    check("icloud_contact_links_state_check", sql`${t.state} in ('linked', 'ignored')`),
  ],
);
