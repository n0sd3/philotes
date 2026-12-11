import {
  hasJournalContent,
  type CreateJournalEntryInput,
  type JournalEntry,
  type JournalListParams,
  type ListParams,
  type ListResult,
  type UpdateJournalEntryInput,
} from "@philotes/shared";
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { journalEntries, journalEntryPeople, people } from "../../db/schema.js";
import { AppError, notFound, validationError } from "../../lib/errors.js";
import { paginate } from "../../lib/pagination.js";
import { escapeLike, normalizeForSearch } from "../../lib/text.js";
import { contactDayAt, type PeopleDb } from "../people/service.js";

const DAY_MS = 24 * 60 * 60 * 1000;


type Row = typeof journalEntries.$inferSelect;

function toEntry(row: Row, linked: JournalEntry["people"]): JournalEntry {
  return {
    id: row.id,
    happenedOn: row.happenedOn,
    kind: row.kind as JournalEntry["kind"],
    title: row.title,
    body: row.body,
    people: linked,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Linked people of the given entries, trash excluded, by name. */
async function loadPeople(db: Db, rows: Row[]): Promise<Map<string, JournalEntry["people"]>> {
  const byEntry = new Map<string, JournalEntry["people"]>();
  if (rows.length === 0) return byEntry;
  const links = await db
    .select({ entryId: journalEntryPeople.entryId, id: people.id, displayName: people.displayName })
    .from(journalEntryPeople)
    .innerJoin(people, eq(people.id, journalEntryPeople.personId))
    .where(and(inArray(journalEntryPeople.entryId, rows.map((r) => r.id)), isNull(people.deletedAt)))
    .orderBy(sql`lower(${people.displayName})`, asc(people.id));
  for (const { entryId, ...person } of links) byEntry.set(entryId, [...(byEntry.get(entryId) ?? []), person]);
  return byEntry;
}

function filters(params: JournalListParams): SQL | undefined {
  const search = params.q && escapeLike(normalizeForSearch(params.q));
  return and(
    isNull(journalEntries.deletedAt),
    params.kind ? eq(journalEntries.kind, params.kind) : undefined,
    params.from ? gte(journalEntries.happenedOn, params.from) : undefined,
    params.to ? lte(journalEntries.happenedOn, params.to) : undefined,
    params.personId
      ? sql`exists (select 1 from journal_entry_people jep where jep.entry_id = ${journalEntries.id} and jep.person_id = ${params.personId})`
      : undefined,
    search
      ? sql`unaccent(lower(coalesce(${journalEntries.title}, '') || ' ' || coalesce(${journalEntries.body}, ''))) like ${`%${search}%`}`
      : undefined,
  );
}

/** Newest first. Entries of trashed people stay; only the person is omitted from `people`. */
export async function listEntries(db: Db, params: JournalListParams): Promise<ListResult<JournalEntry>> {
  const where = filters(params);
  return paginate(
    params,
    async ({ limit, offset }) => {
      const rows = await db
        .select()
        .from(journalEntries)
        .where(where)
        .orderBy(desc(journalEntries.happenedOn), desc(journalEntries.createdAt), desc(journalEntries.id))
        .limit(limit)
        .offset(offset);
      const linked = await loadPeople(db, rows);
      return rows.map((row) => toEntry(row, linked.get(row.id) ?? []));
    },
    () => db.$count(journalEntries, where),
  );
}

/** Most recent entries, for the "today" feature. */
export async function listRecentEntries(db: Db, limit: number): Promise<JournalEntry[]> {
  return (await listEntries(db, { limit, offset: 0 })).items;
}

/** Entries linked to a person, newest first, for the person page. */
export function listEntriesOfPerson(db: Db, personId: string, params: ListParams): Promise<ListResult<JournalEntry>> {
  return listEntries(db, { ...params, personId });
}

export async function getEntry(db: Db, id: string): Promise<JournalEntry> {
  const [row] = await db.select().from(journalEntries).where(and(eq(journalEntries.id, id), isNull(journalEntries.deletedAt)));
  if (!row) throw notFound("Journal entry");
  return toEntry(row, (await loadPeople(db, [row])).get(id) ?? []);
}

/** Calendar days ahead are allowed up to tomorrow (UTC), which covers every timezone. */
function assertNotFuture(happenedOn: string): void {
  const limit = new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);
  if (happenedOn > limit) {
    throw new AppError(400, "JOURNAL_DATE_IN_FUTURE", "An entry cannot be dated in the future", { max: limit });
  }
}

function assertContent(entry: { title?: string | null; body?: string | null }): void {
  if (!hasJournalContent(entry)) {
    throw validationError("title", "An entry needs a title or a body");
  }
}

async function assertPeopleExist(db: PeopleDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  if ((await db.$count(people, and(inArray(people.id, ids), isNull(people.deletedAt)))) !== ids.length) {
    throw notFound("Person");
  }
}

/**
 * Moves people.last_contact_at forward to the entry's date for its linked people, unless the entry is a note.
 * It never moves backwards, and editing or deleting an entry does not rewind it: the value is a high-water
 * mark of "last time we were in touch", not a derived column.
 */
async function touchLastContact(db: PeopleDb, entryId: string, happenedOn: string, kind: string): Promise<void> {
  if (kind === "note") return;
  const at = contactDayAt(happenedOn);
  await db
    .update(people)
    .set({ lastContactAt: at })
    .where(
      and(
        inArray(people.id, db.select({ id: journalEntryPeople.personId }).from(journalEntryPeople).where(eq(journalEntryPeople.entryId, entryId))),
        isNull(people.deletedAt),
        sql`(${people.lastContactAt} is null or ${people.lastContactAt} < ${at})`,
      ),
    );
}

export async function createEntry(db: Db, input: CreateJournalEntryInput): Promise<JournalEntry> {
  assertNotFuture(input.happenedOn);
  const personIds = [...new Set(input.personIds)];
  const id = await db.transaction(async (tx) => {
    await assertPeopleExist(tx, personIds);
    const [row] = await tx
      .insert(journalEntries)
      .values({ happenedOn: input.happenedOn, kind: input.kind, title: input.title || null, body: input.body || null })
      .returning({ id: journalEntries.id });
    const entryId = row!.id;
    if (personIds.length > 0) await tx.insert(journalEntryPeople).values(personIds.map((personId) => ({ entryId, personId })));
    await touchLastContact(tx, entryId, input.happenedOn, input.kind);
    return entryId;
  });
  return getEntry(db, id);
}

export async function updateEntry(db: Db, id: string, input: UpdateJournalEntryInput): Promise<JournalEntry> {
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.id, id), isNull(journalEntries.deletedAt)))
      .for("update");
    if (!current) throw notFound("Journal entry");
    const next = {
      happenedOn: input.happenedOn ?? current.happenedOn,
      kind: input.kind ?? current.kind,
      title: input.title === undefined ? current.title : input.title || null,
      body: input.body === undefined ? current.body : input.body || null,
    };
    if (input.happenedOn !== undefined) assertNotFuture(next.happenedOn);
    assertContent(next);
    const personIds = input.personIds && [...new Set(input.personIds)];
    if (personIds) await assertPeopleExist(tx, personIds);
    await tx.update(journalEntries).set(next).where(eq(journalEntries.id, id));
    if (personIds) {
      // Only links to live people are replaced: the form never sees people in the trash, and their
      // links must still be there if they are restored.
      const livePeople = tx.select({ id: people.id }).from(people).where(isNull(people.deletedAt));
      await tx
        .delete(journalEntryPeople)
        .where(and(eq(journalEntryPeople.entryId, id), inArray(journalEntryPeople.personId, livePeople)));
      if (personIds.length > 0) {
        await tx
          .insert(journalEntryPeople)
          .values(personIds.map((personId) => ({ entryId: id, personId })))
          .onConflictDoNothing();
      }
    }
    await touchLastContact(tx, id, next.happenedOn, next.kind);
  });
  return getEntry(db, id);
}

/** Soft delete: the entry goes to the trash. */
export async function deleteEntry(db: Db, id: string): Promise<void> {
  const deleted = await db
    .update(journalEntries)
    .set({ deletedAt: new Date() })
    .where(and(eq(journalEntries.id, id), isNull(journalEntries.deletedAt)))
    .returning({ id: journalEntries.id });
  if (deleted.length === 0) throw notFound("Journal entry");
}
