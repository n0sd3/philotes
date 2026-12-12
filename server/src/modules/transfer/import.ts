// Writes a plan to the database. Runs inside the caller's transaction, so a failure leaves nothing behind.
// People go through the people service (names, primaries and the search text stay consistent); the rest uses the tables directly.
import { personCreateInputSchema, type TransferResult } from "@philotes/shared";
import { eq, sql } from "drizzle-orm";
import {
  groups,
  importantDates,
  journalEntries,
  journalEntryPeople,
  people,
  relationships,
  relationshipTypes,
  reminders,
} from "../../db/schema.js";
import { createPerson, type PeopleDb } from "../people/service.js";
import { findDuplicate, loadDuplicateIndex } from "./duplicates.js";
import { planWarnings, pruneReferences, type TransferPlan } from "./plan.js";

const CHUNK = 500;

async function inChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** Group ids by lower-cased name; the groups the plan needs and the database lacks are created. */
async function ensureGroups(tx: PeopleDb, plan: TransferPlan): Promise<{ ids: Map<string, string>; created: number }> {
  const ids = new Map((await tx.select({ id: groups.id, name: groups.name }).from(groups)).map((g) => [g.name.toLowerCase(), g.id]));
  const wanted = new Map<string, { name: string; color?: string | null; description?: string | null }>();
  for (const group of plan.groups) wanted.set(group.name.toLowerCase(), group);
  for (const { person } of plan.people) {
    for (const name of person.groups ?? []) if (!wanted.has(name.toLowerCase())) wanted.set(name.toLowerCase(), { name });
  }
  let created = 0;
  for (const [key, group] of wanted) {
    if (ids.has(key)) continue;
    const [row] = await tx
      .insert(groups)
      .values({ name: group.name, color: group.color ?? null, description: group.description || null })
      .returning({ id: groups.id });
    ids.set(key, row!.id);
    created++;
  }
  return { ids, created };
}

/** Ids of the plan's relationship types: system ones by key, custom ones by name (created when missing). */
async function ensureTypes(tx: PeopleDb, plan: TransferPlan): Promise<{ ids: Map<string, string>; created: number }> {
  const stored = await tx.select({ id: relationshipTypes.id, key: relationshipTypes.key, name: relationshipTypes.name }).from(relationshipTypes);
  const byKey = new Map(stored.flatMap((t) => (t.key ? [[t.key, t.id] as const] : [])));
  const byName = new Map(stored.flatMap((t) => (!t.key && t.name ? [[t.name.toLowerCase(), t.id] as const] : [])));
  const [last] = await tx.select({ max: sql<number>`coalesce(max(${relationshipTypes.position}), -1)`.mapWith(Number) }).from(relationshipTypes);
  let position = (last?.max ?? -1) + 1;
  const ids = new Map<string, string>();
  const added: Array<{ id: string; inverseRef: string | null }> = [];
  for (const type of plan.relationshipTypes) {
    const existing = type.key ? byKey.get(type.key) : type.name ? byName.get(type.name.toLowerCase()) : undefined;
    if (existing) ids.set(type.ref, existing);
    else if (!type.key && type.name) {
      const [row] = await tx.insert(relationshipTypes).values({ name: type.name, position: position++ }).returning({ id: relationshipTypes.id });
      ids.set(type.ref, row!.id);
      added.push({ id: row!.id, inverseRef: type.inverseRef });
    }
  }
  for (const { id, inverseRef } of added) {
    const inverse = inverseRef && ids.get(inverseRef);
    if (inverse) await tx.update(relationshipTypes).set({ inverseTypeId: inverse }).where(eq(relationshipTypes.id, id));
  }
  return { ids, created: added.length };
}

/** `createdIds`, when given, receives the id of every created person by its `ref` (the iCloud import links cards with it). */
export async function applyPlan(tx: PeopleDb, original: TransferPlan, skipDuplicates: boolean, createdIds?: Map<string, string>): Promise<TransferResult> {
  let plan = original;
  let skippedDuplicates = 0;
  if (skipDuplicates) {
    const index = await loadDuplicateIndex(tx);
    const kept = plan.people.filter((p) => !findDuplicate(index, p.person));
    skippedDuplicates = plan.people.length - kept.length;
    plan = pruneReferences({ ...plan, people: kept });
  }

  const groupIds = await ensureGroups(tx, plan);
  const personIds = new Map<string, string>();
  const dateRows: Array<typeof importantDates.$inferInsert> = [];
  for (const { person } of plan.people) {
    const { ref, lastContactAt, groups: groupNames, dates, ...fields } = person;
    const groupIdList = [...new Set((groupNames ?? []).map((name) => groupIds.ids.get(name.toLowerCase())!))];
    const created = await createPerson(tx, personCreateInputSchema.parse({ ...fields, groupIds: groupIdList }));
    if (ref) {
      personIds.set(ref, created.id);
      createdIds?.set(ref, created.id);
    }
    if (lastContactAt) await tx.update(people).set({ lastContactAt: new Date(lastContactAt) }).where(eq(people.id, created.id));
    for (const date of dates ?? []) {
      dateRows.push({
        personId: created.id,
        kind: date.kind,
        label: date.label || null,
        month: date.month,
        day: date.day,
        year: date.year ?? null,
        recurring: date.recurring,
        remindDaysBefore: date.remindDaysBefore ?? null,
        notes: date.notes || null,
      });
    }
  }
  await inChunks(dateRows, (chunk) => tx.insert(importantDates).values(chunk));

  const types = await ensureTypes(tx, plan);
  const edgeRows = plan.relationships.flatMap((r) => {
    const [fromPersonId, toPersonId, typeId] = [personIds.get(r.from), personIds.get(r.to), types.ids.get(r.type)];
    return fromPersonId && toPersonId && typeId ? [{ fromPersonId, toPersonId, typeId, notes: r.notes || null }] : [];
  });
  let createdEdges = 0;
  await inChunks(edgeRows, async (chunk) => {
    createdEdges += (await tx.insert(relationships).values(chunk).onConflictDoNothing().returning({ id: relationships.id })).length;
  });

  await inChunks(plan.reminders, (chunk) =>
    tx.insert(reminders).values(
      chunk.map((r) => ({
        personId: r.personRef ? personIds.get(r.personRef) ?? null : null,
        title: r.title,
        notes: r.notes || null,
        dueOn: r.dueOn,
        anchorDay: r.anchorDay ?? null,
        recurrence: r.recurrence,
        doneAt: r.doneAt ? new Date(r.doneAt) : null,
      })),
    ),
  );

  for (const entry of plan.journalEntries) {
    const [row] = await tx
      .insert(journalEntries)
      .values({ happenedOn: entry.happenedOn, kind: entry.kind, title: entry.title || null, body: entry.body || null })
      .returning({ id: journalEntries.id });
    const links = [...new Set(entry.personRefs.flatMap((r) => personIds.get(r) ?? []))];
    if (links.length > 0) await tx.insert(journalEntryPeople).values(links.map((personId) => ({ entryId: row!.id, personId })));
  }

  return {
    created: {
      people: plan.people.length,
      groups: groupIds.created,
      importantDates: dateRows.length,
      relationshipTypes: types.created,
      relationships: createdEdges,
      reminders: plan.reminders.length,
      journalEntries: plan.journalEntries.length,
    },
    skippedDuplicates,
    rejected: plan.rejected.length,
    warnings: planWarnings(plan, plan.relationships.length - edgeRows.length),
  };
}
