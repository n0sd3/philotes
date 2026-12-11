// The data contract: every table of the application, in one file.
// Change it, then run `tools/check.sh run npm run db:generate -w server` to produce the SQL migration.
// Allowed values of `kind`-like columns are enforced by check constraints; the zod enums in
// shared/src/<feature>.ts must list the same values.
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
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
