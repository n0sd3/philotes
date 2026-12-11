// Batch loaders shared by the people list, the person detail and other features (no N+1 queries).
import type { PersonGroup, PersonSummary } from "@philotes/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type * as schema from "../../db/schema.js";
import { groups, people, personContactPoints, personGroups } from "../../db/schema.js";

/** The database or a transaction: other features can call the people service inside their own transaction. */
export type PeopleDb = PgDatabase<NodePgQueryResultHKT, typeof schema>;

/** Groups of each person, by name. */
export async function loadPersonGroups(db: PeopleDb, ids: readonly string[]): Promise<Map<string, PersonGroup[]>> {
  const rows = await db
    .select({ personId: personGroups.personId, id: groups.id, name: groups.name, color: groups.color })
    .from(personGroups)
    .innerJoin(groups, eq(groups.id, personGroups.groupId))
    .where(inArray(personGroups.personId, [...ids]))
    .orderBy(sql`lower(${groups.name})`, asc(groups.id));
  const byPerson = new Map<string, PersonGroup[]>();
  for (const { personId, ...group } of rows) byPerson.set(personId, [...(byPerson.get(personId) ?? []), group]);
  return byPerson;
}

/**
 * Summaries of the given people, in the order of `ids`; unknown ids are skipped.
 * People in the trash are included (the trash lists them): callers filter `deleted_at` themselves.
 */
export async function getPersonSummaries(db: PeopleDb, ids: readonly string[]): Promise<PersonSummary[]> {
  if (ids.length === 0) return [];
  const [rows, points, groupsByPerson] = await Promise.all([
    db
      .select({
        id: people.id,
        displayName: people.displayName,
        nickname: people.nickname,
        favorite: people.favorite,
        lastContactAt: people.lastContactAt,
        keepInTouchDays: people.keepInTouchDays,
      })
      .from(people)
      .where(inArray(people.id, [...ids])),
    db
      .select({ personId: personContactPoints.personId, kind: personContactPoints.kind, value: personContactPoints.value })
      .from(personContactPoints)
      .where(and(inArray(personContactPoints.personId, [...ids]), inArray(personContactPoints.kind, ["phone", "email"])))
      .orderBy(desc(personContactPoints.isPrimary), asc(personContactPoints.position), asc(personContactPoints.id)),
    loadPersonGroups(db, ids),
  ]);

  // Rows come primary first, then by position: the first one seen per person and kind wins.
  const firstContact = new Map<string, string>();
  for (const point of points) {
    const key = `${point.personId}:${point.kind}`;
    if (!firstContact.has(key)) firstContact.set(key, point.value);
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        ...row,
        primaryPhone: firstContact.get(`${id}:phone`) ?? null,
        primaryEmail: firstContact.get(`${id}:email`) ?? null,
        groups: groupsByPerson.get(id) ?? [],
        lastContactAt: row.lastContactAt?.toISOString() ?? null,
      },
    ];
  });
}
