// Merges one person ("other") into another ("winner") in a single transaction.
import { type MergeInput, type MergeScalarField, type MergeSide, type Person, PERSON_LIMITS } from "@philotes/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { icloudContactLinks, identities, people, personContactPoints, personFields, personGroups } from "../../db/schema.js";
import { notFound, validationError } from "../../lib/errors.js";
import { getPerson, refreshPersonSearchText, type PeopleDb } from "../people/service.js";
import { moveContactPoints, moveDates, moveFields, moveLinks, moveReminders, moveRelationships } from "./children.js";

type PersonRow = typeof people.$inferSelect;

/** Both notes, the winner's first; one copy when they are the same text. */
const joinNotes = (a: string | null, b: string | null): string | null => {
  const parts = [a, b].filter((n): n is string => !!n);
  return (parts.length === 2 && parts[0] === parts[1] ? parts.slice(0, 1) : parts).join("\n\n") || null;
};

function scalars(winner: PersonRow, other: PersonRow, keep: Partial<Record<MergeScalarField, MergeSide>>) {
  // The winner's value, filled from the other when empty; `keep: other` prefers the other's when it has one.
  const pick = <K extends MergeScalarField>(field: K): PersonRow[K] => {
    const [first, second] = keep[field] === "other" ? [other, winner] : [winner, other];
    return first[field] ?? second[field];
  };
  const latest = [winner.lastContactAt, other.lastContactAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    firstName: pick("firstName"),
    lastName: pick("lastName"),
    nickname: pick("nickname"),
    displayName: pick("displayName"),
    pronouns: pick("pronouns"),
    howWeMet: pick("howWeMet"),
    keepInTouchDays: pick("keepInTouchDays"),
    notes: joinNotes(winner.notes, other.notes),
    favorite: winner.favorite || other.favorite,
    lastContactAt: latest ?? null,
  };
}

async function lockBoth(tx: PeopleDb, winnerId: string, otherId: string): Promise<[PersonRow, PersonRow]> {
  // Locked in id order, so two merges touching the same people never deadlock.
  const rows = await tx
    .select()
    .from(people)
    .where(and(inArray(people.id, [winnerId, otherId]), isNull(people.deletedAt)))
    .orderBy(people.id)
    .for("update");
  const winner = rows.find((r) => r.id === winnerId);
  const other = rows.find((r) => r.id === otherId);
  if (!winner || !other) throw notFound("Person");
  return [winner, other];
}

/**
 * The merged person must still fit the limits of the person form and of the backup file; otherwise the
 * survivor could no longer be edited and would be rejected when a backup is restored. Nothing is truncated:
 * the merge is refused (and rolled back) and the owner trims one side first.
 */
async function assertWithinLimits(tx: PeopleDb, winnerId: string): Promise<void> {
  const [row] = await tx.select({ notes: people.notes }).from(people).where(eq(people.id, winnerId));
  if ((row?.notes?.length ?? 0) > PERSON_LIMITS.notes) throw validationError("notes", "The notes of both people together are too long");
  const counts = [
    ["contactPoints", personContactPoints, personContactPoints.personId],
    ["fields", personFields, personFields.personId],
    ["groupIds", personGroups, personGroups.personId],
  ] as const;
  for (const [path, table, column] of counts) {
    if ((await tx.$count(table, eq(column, winnerId))) > PERSON_LIMITS.items) {
      throw validationError(path, "The two people together have too many of these");
    }
  }
}

/** Merges `input.otherId` into `winnerId`; the other person goes to the trash with `merged_into_id` set. Returns the survivor. */
export async function mergePeople(db: Db, winnerId: string, input: MergeInput): Promise<Person> {
  const { otherId } = input;
  if (winnerId === otherId) throw validationError("otherId", "A person cannot be merged with themself");
  await db.transaction(async (tx) => {
    const [winner, other] = await lockBoth(tx, winnerId, otherId);
    await tx.update(people).set(scalars(winner, other, input.keep ?? {})).where(eq(people.id, winnerId));
    await moveContactPoints(tx, winnerId, otherId);
    await moveFields(tx, winnerId, otherId);
    await moveLinks(tx, winnerId, otherId);
    await moveRelationships(tx, winnerId, otherId);
    await moveDates(tx, winnerId, otherId);
    await moveReminders(tx, winnerId, otherId);
    // Conversations follow their identities: the survivor gets them.
    await tx.update(identities).set({ personId: winnerId }).where(eq(identities.personId, otherId));
    // iCloud cards follow the survivor, so later imports report on it.
    await tx.update(icloudContactLinks).set({ personId: winnerId }).where(eq(icloudContactLinks.personId, otherId));
    await assertWithinLimits(tx, winnerId);
    await tx.update(people).set({ mergedIntoId: winnerId, deletedAt: new Date() }).where(eq(people.id, otherId));
    await refreshPersonSearchText(tx, winnerId);
  });
  return getPerson(db, winnerId);
}
