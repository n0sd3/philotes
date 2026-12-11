// People service. Other features (import, merge, today, trash) call these functions; every one accepts
// the database or a transaction. People in the trash (deleted_at set) are "not found" here.
import type {
  ListResult,
  PeopleListParams,
  Person,
  PersonContactedInput,
  PersonCreateInput,
  PersonSummary,
  PersonUpdateInput,
} from "@philotes/shared";
import { personDisplayNameFrom } from "@philotes/shared";
import { and, asc, desc, eq, inArray, isNull, like, type SQL, sql } from "drizzle-orm";
import { groups, people, personContactPoints, personFields, personGroups } from "../../db/schema.js";
import { type AppError, notFound, validationError } from "../../lib/errors.js";
import { paginate } from "../../lib/pagination.js";
import { escapeLike, normalizeForSearch } from "../../lib/text.js";
import { getPersonSummaries, loadPersonGroups, type PeopleDb } from "./summaries.js";

export { getPersonSummaries, type PeopleDb } from "./summaries.js";

const nameRequired = (): AppError => validationError("displayName", "A person needs a name");

const live = (id: string) => and(eq(people.id, id), isNull(people.deletedAt));

/** 404 unless the person exists and is not in the trash. Used by every feature that links to a person. */
export async function assertPersonActive(db: PeopleDb, id: string): Promise<void> {
  if ((await db.$count(people, live(id))) === 0) throw notFound("Person");
}

/** A contact on a calendar day is stored at 12:00 UTC, so it reads as the same day from UTC-11 to UTC+11. */
export const contactDayAt = (day: string): Date => new Date(`${day}T12:00:00Z`);

/** On PATCH: absent keeps the stored value, "" or null clears it. */
const patched = (value: string | null | undefined, stored: string | null) => (value === undefined ? stored : value || null);

type Children = Pick<PersonUpdateInput, "contactPoints" | "fields" | "groupIds">;

/** Replaces each array that is present. */
async function replaceChildren(tx: PeopleDb, personId: string, input: Children): Promise<void> {
  if (input.contactPoints) {
    await tx.delete(personContactPoints).where(eq(personContactPoints.personId, personId));
    if (input.contactPoints.length > 0) {
      await tx.insert(personContactPoints).values(
        input.contactPoints.map((point, index) => ({
          personId,
          kind: point.kind,
          label: point.label || null,
          value: point.value,
          details: point.details ?? null,
          isPrimary: point.isPrimary ?? false,
          position: point.position ?? index,
        })),
      );
    }
  }
  if (input.fields) {
    await tx.delete(personFields).where(eq(personFields.personId, personId));
    if (input.fields.length > 0) {
      await tx
        .insert(personFields)
        .values(input.fields.map((field, index) => ({ personId, ...field, position: field.position ?? index })));
    }
  }
  if (input.groupIds) {
    const groupIds = [...new Set(input.groupIds)];
    await tx.delete(personGroups).where(eq(personGroups.personId, personId));
    if (groupIds.length > 0) {
      const found = await tx.select({ id: groups.id }).from(groups).where(inArray(groups.id, groupIds));
      if (found.length !== groupIds.length) throw notFound("Group");
      await tx.insert(personGroups).values(groupIds.map((groupId) => ({ personId, groupId })));
    }
  }
}

/** Recomputes `people.search_text` from names, nickname and contact values (phones also as bare digits). */
export async function refreshPersonSearchText(db: PeopleDb, personId: string): Promise<void> {
  const [person] = await db
    .select({ displayName: people.displayName, firstName: people.firstName, lastName: people.lastName, nickname: people.nickname })
    .from(people)
    .where(eq(people.id, personId));
  if (!person) throw notFound("Person");
  const points = await db
    .select({ kind: personContactPoints.kind, value: personContactPoints.value })
    .from(personContactPoints)
    .where(eq(personContactPoints.personId, personId))
    .orderBy(asc(personContactPoints.position));
  const values = points.flatMap((p) => (p.kind === "phone" ? [p.value, p.value.replace(/\D/g, "")] : [p.value]));
  const searchText = normalizeForSearch(person.displayName, person.firstName, person.lastName, person.nickname, ...values);
  await db.update(people).set({ searchText }).where(eq(people.id, personId));
}

export async function getPerson(db: PeopleDb, id: string): Promise<Person> {
  const [row] = await db.select().from(people).where(live(id));
  if (!row) throw notFound("Person");
  const [points, fields, groupsByPerson] = await Promise.all([
    db
      .select()
      .from(personContactPoints)
      .where(eq(personContactPoints.personId, id))
      .orderBy(asc(personContactPoints.position), asc(personContactPoints.id)),
    db.select().from(personFields).where(eq(personFields.personId, id)).orderBy(asc(personFields.position), asc(personFields.id)),
    loadPersonGroups(db, [id]),
  ]);
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    nickname: row.nickname,
    displayName: row.displayName,
    pronouns: row.pronouns,
    howWeMet: row.howWeMet,
    notes: row.notes,
    favorite: row.favorite,
    keepInTouchDays: row.keepInTouchDays,
    lastContactAt: row.lastContactAt?.toISOString() ?? null,
    contactPoints: points.map((p) => ({
      id: p.id,
      kind: p.kind as Person["contactPoints"][number]["kind"], // the check constraint allows only these kinds
      label: p.label,
      value: p.value,
      details: (p.details as Record<string, unknown> | null) ?? null, // only objects are ever written
      isPrimary: p.isPrimary,
      position: p.position,
    })),
    fields: fields.map((f) => ({ id: f.id, label: f.label, value: f.value, position: f.position })),
    groups: groupsByPerson.get(id) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createPerson(db: PeopleDb, input: PersonCreateInput): Promise<Person> {
  const names = { firstName: input.firstName || null, lastName: input.lastName || null, nickname: input.nickname || null };
  const displayName = input.displayName || personDisplayNameFrom(names);
  if (!displayName) throw nameRequired();
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(people)
      .values({
        ...names,
        displayName,
        pronouns: input.pronouns || null,
        howWeMet: input.howWeMet || null,
        notes: input.notes || null,
        favorite: input.favorite ?? false,
        keepInTouchDays: input.keepInTouchDays ?? null,
      })
      .returning({ id: people.id });
    await replaceChildren(tx, row!.id, input);
    await refreshPersonSearchText(tx, row!.id);
    return row!.id;
  });
  return getPerson(db, id);
}

export async function updatePerson(db: PeopleDb, id: string, patch: PersonUpdateInput): Promise<Person> {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(people).where(live(id)).for("update");
    if (!current) throw notFound("Person");
    const names = {
      firstName: patched(patch.firstName, current.firstName),
      lastName: patched(patch.lastName, current.lastName),
      nickname: patched(patch.nickname, current.nickname),
    };
    // A display name that was derived from the names follows them; one typed by the owner stays.
    const wasDerived = current.displayName === personDisplayNameFrom(current);
    const given = patch.displayName === undefined ? (wasDerived ? null : current.displayName) : patch.displayName || null;
    const displayName = given || personDisplayNameFrom(names);
    if (!displayName) throw nameRequired();
    await tx
      .update(people)
      .set({
        ...names,
        displayName,
        pronouns: patched(patch.pronouns, current.pronouns),
        howWeMet: patched(patch.howWeMet, current.howWeMet),
        notes: patched(patch.notes, current.notes),
        favorite: patch.favorite ?? current.favorite,
        keepInTouchDays: patch.keepInTouchDays === undefined ? current.keepInTouchDays : patch.keepInTouchDays,
      })
      .where(eq(people.id, id));
    await replaceChildren(tx, id, patch);
    await refreshPersonSearchText(tx, id);
  });
  return getPerson(db, id);
}

/** Soft delete: the person goes to the trash. */
export async function deletePerson(db: PeopleDb, id: string): Promise<void> {
  const deleted = await db.update(people).set({ deletedAt: new Date() }).where(live(id)).returning({ id: people.id });
  if (deleted.length === 0) throw notFound("Person");
}

/**
 * Records a contact. A bare date is stored with `contactDayAt`; without a date, now.
 * `last_contact_at` never moves backwards.
 */
export async function markPersonContacted(db: PeopleDb, id: string, input: PersonContactedInput): Promise<Person> {
  const at = input.date ? contactDayAt(input.date) : new Date();
  // Two days of slack: "today" in UTC+14 is a later UTC date, stored at its noon.
  if (at.getTime() > Date.now() + 48 * 60 * 60 * 1000) {
    throw validationError("date", "The contact date cannot be in the future");
  }
  const updated = await db
    .update(people)
    .set({ lastContactAt: sql`greatest(${people.lastContactAt}, ${at.toISOString()}::timestamptz)` })
    .where(live(id))
    .returning({ id: people.id });
  if (updated.length === 0) throw notFound("Person");
  return getPerson(db, id);
}

/** `search_text` contains the term; a phone typed with any punctuation ("(555) 0100") also matches its bare digits. */
export function personMatchesTerm(term: string): SQL {
  const contains = like(people.searchText, `%${escapeLike(term)}%`);
  const digits = term.replace(/\D/g, "");
  const isPhone = digits.length >= 4 && /^[\d\s()+.-]+$/.test(term);
  return isPhone ? sql`(${contains} or ${like(people.searchText, `%${digits}%`)})` : contains;
}

function listOrder(sort: PeopleListParams["sort"]): SQL[] {
  const byName = sql`lower(${people.displayName})`;
  if (sort === "recent") return [desc(people.createdAt), desc(people.id)];
  if (sort === "lastContact") return [sql`${people.lastContactAt} desc nulls last`, byName, asc(people.id)];
  return [byName, asc(people.id)];
}

/** People not in the trash, filtered and sorted. `q` is a substring of the normalized search text. */
export async function listPeople(db: PeopleDb, params: PeopleListParams): Promise<ListResult<PersonSummary>> {
  const conditions: SQL[] = [isNull(people.deletedAt)];
  const term = normalizeForSearch(params.q);
  if (term) conditions.push(personMatchesTerm(term));
  if (params.groupId) {
    const members = db.select({ id: personGroups.personId }).from(personGroups).where(eq(personGroups.groupId, params.groupId));
    conditions.push(inArray(people.id, members));
  }
  if (params.favorite !== undefined) conditions.push(eq(people.favorite, params.favorite));
  const where = and(...conditions);
  return paginate(
    params,
    async ({ limit, offset }) => {
      const page = await db
        .select({ id: people.id })
        .from(people)
        .where(where)
        .orderBy(...listOrder(params.sort))
        .limit(limit)
        .offset(offset);
      return getPersonSummaries(
        db,
        page.map((row) => row.id),
      );
    },
    () => db.$count(people, where),
  );
}
