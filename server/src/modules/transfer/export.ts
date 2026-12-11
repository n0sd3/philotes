// The complete backup: everything the owner entered, minus the trash, the account, sessions and notifications.
// Records point to each other by short refs (p1, t1...) instead of database ids, so a backup can be compared and restored anywhere.
import type { PersonContactPointKind, TransferExport } from "@philotes/shared";
import { asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  groups,
  importantDates,
  journalEntries,
  journalEntryPeople,
  people,
  personContactPoints,
  personFields,
  personGroups,
  relationships,
  relationshipTypes,
  reminders,
} from "../../db/schema.js";
import type { PeopleDb } from "../people/service.js";

type ExportedPerson = TransferExport["people"][number];

function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const byKey = new Map<K, T[]>();
  for (const row of rows) byKey.set(key(row), [...(byKey.get(key(row)) ?? []), row]);
  return byKey;
}

const live = isNull(people.deletedAt);

async function loadPeople(db: PeopleDb): Promise<{ exported: ExportedPerson[]; refOf: Map<string, string> }> {
  const rows = await db.select().from(people).where(live).orderBy(sql`lower(${people.displayName})`, asc(people.id));
  const [points, fields, memberships, dates] = await Promise.all([
    db
      .select({ row: personContactPoints })
      .from(personContactPoints)
      .innerJoin(people, eq(people.id, personContactPoints.personId))
      .where(live)
      .orderBy(asc(personContactPoints.position), asc(personContactPoints.id)),
    db
      .select({ row: personFields })
      .from(personFields)
      .innerJoin(people, eq(people.id, personFields.personId))
      .where(live)
      .orderBy(asc(personFields.position), asc(personFields.id)),
    db
      .select({ personId: personGroups.personId, name: groups.name })
      .from(personGroups)
      .innerJoin(groups, eq(groups.id, personGroups.groupId))
      .innerJoin(people, eq(people.id, personGroups.personId))
      .where(live)
      .orderBy(sql`lower(${groups.name})`),
    db
      .select({ row: importantDates })
      .from(importantDates)
      .innerJoin(people, eq(people.id, importantDates.personId))
      .where(live)
      .orderBy(asc(importantDates.month), asc(importantDates.day), asc(importantDates.kind), sql`coalesce(${importantDates.label}, '')`, asc(importantDates.id)),
  ]);
  const pointsOf = groupBy(points, (p) => p.row.personId);
  const fieldsOf = groupBy(fields, (f) => f.row.personId);
  const groupsOf = groupBy(memberships, (m) => m.personId);
  const datesOf = groupBy(dates, (d) => d.row.personId);
  const refOf = new Map(rows.map((row, i) => [row.id, `p${i + 1}`]));
  const exported = rows.map((row): ExportedPerson => ({
    ref: refOf.get(row.id)!,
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
    contactPoints: (pointsOf.get(row.id) ?? []).map(({ row: p }) => ({
      kind: p.kind as PersonContactPointKind, // the check constraint allows only these kinds
      label: p.label,
      value: p.value,
      details: (p.details as Record<string, unknown> | null) ?? null, // only objects are ever written
      isPrimary: p.isPrimary,
      position: p.position,
    })),
    fields: (fieldsOf.get(row.id) ?? []).map(({ row: f }) => ({ label: f.label, value: f.value, position: f.position })),
    groups: (groupsOf.get(row.id) ?? []).map((m) => m.name),
    dates: (datesOf.get(row.id) ?? []).map(({ row: d }) => ({
      kind: d.kind as "birthday" | "anniversary" | "memorial" | "custom", // the check constraint allows only these kinds
      label: d.label,
      month: d.month,
      day: d.day,
      year: d.year,
      recurring: d.recurring,
      remindDaysBefore: d.remindDaysBefore,
      notes: d.notes,
    })),
  }));
  return { exported, refOf };
}

/** Builds the JSON backup of the instance (trash excluded). */
export async function buildExport(db: PeopleDb, now: Date): Promise<TransferExport> {
  const { exported, refOf } = await loadPeople(db);
  const [allGroups, types, edges, reminderRows, entries, links] = await Promise.all([
    db.select().from(groups).orderBy(sql`lower(${groups.name})`, asc(groups.id)),
    db.select().from(relationshipTypes).orderBy(asc(relationshipTypes.position), asc(relationshipTypes.id)),
    db.select().from(relationships),
    db
      .select({ row: reminders })
      .from(reminders)
      .leftJoin(people, eq(people.id, reminders.personId))
      .where(or(isNull(reminders.personId), isNull(people.deletedAt)))
      .orderBy(asc(reminders.dueOn), asc(reminders.title), asc(reminders.id)),
    db
      .select()
      .from(journalEntries)
      .where(isNull(journalEntries.deletedAt))
      .orderBy(asc(journalEntries.happenedOn), sql`coalesce(${journalEntries.title}, '')`, sql`coalesce(${journalEntries.body}, '')`, asc(journalEntries.id)),
    db.select().from(journalEntryPeople),
  ]);
  const typeRef = new Map(types.map((t, i) => [t.id, `t${i + 1}`]));
  const number = (ref: string) => Number(ref.slice(1));
  const linksOf = groupBy(links, (l) => l.entryId);
  return {
    format: "philotes-export",
    version: 1,
    exportedAt: now.toISOString(),
    groups: allGroups.map((g) => ({ name: g.name, color: g.color, description: g.description })),
    relationshipTypes: types.map((t) => ({
      ref: typeRef.get(t.id)!,
      key: t.key,
      name: t.name,
      inverseRef: (t.inverseTypeId && typeRef.get(t.inverseTypeId)) || null,
    })),
    people: exported,
    relationships: edges
      .filter((e) => refOf.has(e.fromPersonId) && refOf.has(e.toPersonId))
      .map((e) => ({ from: refOf.get(e.fromPersonId)!, to: refOf.get(e.toPersonId)!, type: typeRef.get(e.typeId)!, notes: e.notes }))
      .sort((a, b) => number(a.from) - number(b.from) || number(a.to) - number(b.to) || number(a.type) - number(b.type)),
    reminders: reminderRows.map(({ row }) => ({
      personRef: (row.personId && refOf.get(row.personId)) || null,
      title: row.title,
      notes: row.notes,
      dueOn: row.dueOn,
      anchorDay: row.anchorDay,
      recurrence: row.recurrence as "none" | "weekly" | "monthly" | "yearly", // the check constraint allows only these values
      doneAt: row.doneAt?.toISOString() ?? null,
    })),
    journalEntries: entries.map((e) => ({
      happenedOn: e.happenedOn,
      kind: e.kind as "note" | "call" | "meeting" | "message" | "other", // the check constraint allows only these values
      title: e.title,
      body: e.body,
      personRefs: (linksOf.get(e.id) ?? [])
        .flatMap((l) => refOf.get(l.personId) ?? [])
        .sort((a, b) => number(a) - number(b)),
    })),
  };
}
