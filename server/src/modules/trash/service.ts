// The trash holds people and journal entries with `deleted_at` set. Deleting for good is a plain
// DELETE: the foreign keys in db/schema.ts cascade contact points, fields, group links, relationships,
// dates, journal links and notifications; reminders lose their person (set null); journal entries stay.
import { TRASH_RETENTION_DAYS, type ListResult, type TrashItem } from "@philotes/shared";
import { and, eq, isNotNull, lt } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "../../db/client.js";
import { journalEntries, people } from "../../db/schema.js";
import { AppError, notFound } from "../../lib/errors.js";

const DAY_MS = 86_400_000;
const EXCERPT_LENGTH = 80;

const purgeAt = (deletedAt: Date) => new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * DAY_MS).toISOString();

const excerpt = (text: string | null) => {
  const flat = text?.replace(/\s+/g, " ").trim();
  return flat ? (flat.length > EXCERPT_LENGTH ? `${flat.slice(0, EXCERPT_LENGTH)}…` : flat) : null;
};

/** Everything in the trash, most recently deleted first. */
export async function listTrash(db: Db): Promise<ListResult<TrashItem>> {
  const [trashedPeople, trashedEntries] = await Promise.all([
    db
      .select({ id: people.id, title: people.displayName, mergedIntoId: people.mergedIntoId, deletedAt: people.deletedAt })
      .from(people)
      .where(isNotNull(people.deletedAt)),
    db
      .select({
        id: journalEntries.id,
        title: journalEntries.title,
        body: journalEntries.body,
        happenedOn: journalEntries.happenedOn,
        deletedAt: journalEntries.deletedAt,
      })
      .from(journalEntries)
      .where(isNotNull(journalEntries.deletedAt)),
  ]);
  const items: TrashItem[] = [
    ...trashedPeople.map((p) => ({
      kind: "person" as const,
      id: p.id,
      title: p.title,
      happenedOn: null,
      merged: p.mergedIntoId !== null,
      deletedAt: p.deletedAt!.toISOString(),
      purgeAt: purgeAt(p.deletedAt!),
    })),
    ...trashedEntries.map((e) => ({
      kind: "journal" as const,
      id: e.id,
      title: excerpt(e.title) ?? excerpt(e.body),
      happenedOn: e.happenedOn,
      merged: false,
      deletedAt: e.deletedAt!.toISOString(),
      purgeAt: purgeAt(e.deletedAt!),
    })),
  ];
  items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.id.localeCompare(b.id));
  return { items, total: items.length };
}

export async function restorePerson(db: Db, id: string): Promise<void> {
  const [row] = await db
    .select({ mergedIntoId: people.mergedIntoId })
    .from(people)
    .where(and(eq(people.id, id), isNotNull(people.deletedAt)));
  if (!row) throw notFound("Person");
  if (row.mergedIntoId) {
    throw new AppError(409, "PERSON_MERGED", "A person merged into another one cannot be restored", {
      mergedIntoId: row.mergedIntoId,
    });
  }
  // The deleted_at condition repeats here so a concurrent purge or restore cannot be overwritten.
  const restored = await db
    .update(people)
    .set({ deletedAt: null })
    .where(and(eq(people.id, id), isNotNull(people.deletedAt)))
    .returning({ id: people.id });
  if (restored.length === 0) throw notFound("Person");
}

export async function restoreJournalEntry(db: Db, id: string): Promise<void> {
  const restored = await db
    .update(journalEntries)
    .set({ deletedAt: null })
    .where(and(eq(journalEntries.id, id), isNotNull(journalEntries.deletedAt)))
    .returning({ id: journalEntries.id });
  if (restored.length === 0) throw notFound("Journal entry");
}

export async function purgePerson(db: Db, id: string): Promise<void> {
  const removed = await db
    .delete(people)
    .where(and(eq(people.id, id), isNotNull(people.deletedAt)))
    .returning({ id: people.id });
  if (removed.length === 0) throw notFound("Person");
}

export async function purgeJournalEntry(db: Db, id: string): Promise<void> {
  const removed = await db
    .delete(journalEntries)
    .where(and(eq(journalEntries.id, id), isNotNull(journalEntries.deletedAt)))
    .returning({ id: journalEntries.id });
  if (removed.length === 0) throw notFound("Journal entry");
}

/**
 * Deletes for good everything in the trash, or only what was deleted before `deletedBefore`.
 * Returns how many people and journal entries were removed.
 */
export async function purgeTrash(db: Db, deletedBefore?: Date): Promise<{ people: number; journal: number }> {
  const cutoff = (column: AnyPgColumn) => (deletedBefore ? lt(column, deletedBefore) : isNotNull(column));
  return db.transaction(async (tx) => {
    const removedPeople = await tx.delete(people).where(cutoff(people.deletedAt)).returning({ id: people.id });
    const removedEntries = await tx
      .delete(journalEntries)
      .where(cutoff(journalEntries.deletedAt))
      .returning({ id: journalEntries.id });
    return { people: removedPeople.length, journal: removedEntries.length };
  });
}

/** Cutoff of the scheduled purge: what was deleted before it has been in the trash for more than 30 days. */
export const retentionCutoff = (now: Date) => new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY_MS);
