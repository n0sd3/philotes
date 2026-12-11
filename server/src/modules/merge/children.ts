// What a merge moves from the "other" person to the survivor. Every function runs inside the merge
// transaction. Rows that would duplicate something the survivor already has are left on the other person
// (who goes to the trash and is purged later); nothing is deleted except links that were copied.
import { asc, eq, inArray, like, or } from "drizzle-orm";
import {
  importantDates,
  journalEntryPeople,
  notifications,
  personContactPoints,
  personFields,
  personGroups,
  relationshipTypes,
  relationships,
  reminders,
} from "../../db/schema.js";
import type { PeopleDb } from "../people/service.js";

const squash = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, " ");

/** Phones are equal by digits; everything else by trimmed, lower-cased text. */
const contactKey = (kind: string, value: string): string =>
  `${kind}:${kind === "phone" ? value.replace(/\D/g, "") || squash(value) : squash(value)}`;

/** Contact points: skips exact duplicates (kind + normalized value); only one primary per kind survives. */
export async function moveContactPoints(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  const rows = await tx
    .select()
    .from(personContactPoints)
    .where(inArray(personContactPoints.personId, [winnerId, otherId]))
    .orderBy(asc(personContactPoints.position), asc(personContactPoints.id));
  const mine = rows.filter((r) => r.personId === winnerId);
  const seen = new Map(mine.map((r) => [contactKey(r.kind, r.value), r.id]));
  const primaryKinds = new Set(mine.filter((r) => r.isPrimary).map((r) => r.kind));
  let position = Math.max(-1, ...mine.map((r) => r.position)) + 1;
  for (const point of rows.filter((r) => r.personId === otherId)) {
    const key = contactKey(point.kind, point.value);
    const same = seen.get(key);
    const takesPrimary = point.isPrimary && !primaryKinds.has(point.kind);
    if (takesPrimary) primaryKinds.add(point.kind);
    if (same) {
      // The duplicate was the other person's primary and the survivor has none of that kind: keep the choice.
      if (takesPrimary) await tx.update(personContactPoints).set({ isPrimary: true }).where(eq(personContactPoints.id, same));
      continue;
    }
    await tx
      .update(personContactPoints)
      .set({ personId: winnerId, isPrimary: takesPrimary, position: position++ })
      .where(eq(personContactPoints.id, point.id));
    seen.set(key, point.id);
  }
}

/** Custom fields: skips an exact label + value duplicate. */
export async function moveFields(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  const rows = await tx
    .select()
    .from(personFields)
    .where(inArray(personFields.personId, [winnerId, otherId]))
    .orderBy(asc(personFields.position), asc(personFields.id));
  const mine = rows.filter((r) => r.personId === winnerId);
  const seen = new Set(mine.map((r) => `${squash(r.label)}=${squash(r.value)}`));
  let position = Math.max(-1, ...mine.map((r) => r.position)) + 1;
  for (const field of rows.filter((r) => r.personId === otherId)) {
    const key = `${squash(field.label)}=${squash(field.value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await tx.update(personFields).set({ personId: winnerId, position: position++ }).where(eq(personFields.id, field.id));
  }
}

/** Groups and journal entries are links: copy the ones the survivor lacks, then drop the other's. */
export async function moveLinks(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  const groupIds = await tx.select({ groupId: personGroups.groupId }).from(personGroups).where(eq(personGroups.personId, otherId));
  if (groupIds.length > 0) {
    await tx
      .insert(personGroups)
      .values(groupIds.map(({ groupId }) => ({ personId: winnerId, groupId })))
      .onConflictDoNothing();
  }
  await tx.delete(personGroups).where(eq(personGroups.personId, otherId));

  const entryIds = await tx
    .select({ entryId: journalEntryPeople.entryId })
    .from(journalEntryPeople)
    .where(eq(journalEntryPeople.personId, otherId));
  if (entryIds.length > 0) {
    await tx
      .insert(journalEntryPeople)
      .values(entryIds.map(({ entryId }) => ({ entryId, personId: winnerId })))
      .onConflictDoNothing();
  }
  await tx.delete(journalEntryPeople).where(eq(journalEntryPeople.personId, otherId));
}

/**
 * Re-points the other person's edges at the survivor. An edge is dropped when it would become a
 * self-relationship, a duplicate, or the mirror of an existing edge through the inverse type.
 */
export async function moveRelationships(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  const [edges, types] = await Promise.all([
    tx
      .select()
      .from(relationships)
      .where(or(inArray(relationships.fromPersonId, [winnerId, otherId]), inArray(relationships.toPersonId, [winnerId, otherId])))
      .orderBy(asc(relationships.id)),
    tx.select({ id: relationshipTypes.id, inverseTypeId: relationshipTypes.inverseTypeId }).from(relationshipTypes),
  ]);
  const inverse = new Map(types.map((t) => [t.id, t.inverseTypeId ?? t.id]));
  const edgeKey = (from: string, to: string, typeId: string) => `${from}>${to}:${typeId}`;
  const touchesOther = (e: (typeof edges)[number]) => e.fromPersonId === otherId || e.toPersonId === otherId;
  const keys = new Set(edges.filter((e) => !touchesOther(e)).map((e) => edgeKey(e.fromPersonId, e.toPersonId, e.typeId)));
  for (const edge of edges.filter(touchesOther)) {
    const from = edge.fromPersonId === otherId ? winnerId : edge.fromPersonId;
    const to = edge.toPersonId === otherId ? winnerId : edge.toPersonId;
    const key = edgeKey(from, to, edge.typeId);
    if (from === to || keys.has(key) || keys.has(edgeKey(to, from, inverse.get(edge.typeId) ?? edge.typeId))) continue;
    keys.add(key);
    await tx.update(relationships).set({ fromPersonId: from, toPersonId: to }).where(eq(relationships.id, edge.id));
  }
}

/**
 * Important dates: the survivor's birthday wins over the other's; exact duplicates are dropped; the rest move.
 * Notifications already created for a dropped date go with it (they would announce the same day twice).
 */
export async function moveDates(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  const rows = await tx.select().from(importantDates).where(inArray(importantDates.personId, [winnerId, otherId]));
  const mine = rows.filter((r) => r.personId === winnerId);
  const key = (d: (typeof rows)[number]) => [d.kind, squash(d.label ?? ""), d.month, d.day, d.year ?? ""].join("|");
  const seen = new Set(mine.map(key));
  const hasBirthday = mine.some((d) => d.kind === "birthday");
  const dropped: string[] = [];
  for (const date of rows.filter((r) => r.personId === otherId)) {
    if ((date.kind === "birthday" && hasBirthday) || seen.has(key(date))) {
      dropped.push(date.id);
      continue;
    }
    seen.add(key(date));
    await tx.update(importantDates).set({ personId: winnerId }).where(eq(importantDates.id, date.id));
  }
  if (dropped.length > 0) {
    await tx.delete(notifications).where(or(...dropped.map((id) => like(notifications.occurrenceKey, `date:${id}:%`))));
  }
}

/** Reminders and notifications follow the person. */
export async function moveReminders(tx: PeopleDb, winnerId: string, otherId: string): Promise<void> {
  await tx.update(reminders).set({ personId: winnerId }).where(eq(reminders.personId, otherId));
  await tx.update(notifications).set({ personId: winnerId }).where(eq(notifications.personId, otherId));
}
