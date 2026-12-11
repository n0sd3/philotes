// Likely duplicates of people already stored: same normalized e-mail, phone number or name.
import { personDisplayNameFrom, type TransferPerson } from "@philotes/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { people, personContactPoints } from "../../db/schema.js";
import { normalizeForSearch } from "../../lib/text.js";
import type { PeopleDb } from "../people/service.js";

export type ExistingPerson = { id: string; displayName: string };
export type DuplicateIndex = { byEmail: Map<string, ExistingPerson>; byPhone: Map<string, ExistingPerson>; byName: Map<string, ExistingPerson> };

/** Shorter digit strings are extensions or junk, too weak to call two people the same. */
const MIN_PHONE_DIGITS = 7;

const emailKey = (value: string) => value.trim().toLowerCase();
const phoneKey = (value: string): string | null => {
  const digits = value.replace(/\D/g, "");
  return digits.length >= MIN_PHONE_DIGITS ? digits : null;
};
const nameKey = (displayName: string) => normalizeForSearch(displayName);

/** Everything stored (outside the trash) that could be matched, in three lookups. */
export async function loadDuplicateIndex(db: PeopleDb): Promise<DuplicateIndex> {
  const index: DuplicateIndex = { byEmail: new Map(), byPhone: new Map(), byName: new Map() };
  const stored = await db.select({ id: people.id, displayName: people.displayName }).from(people).where(isNull(people.deletedAt));
  for (const person of stored) if (nameKey(person.displayName)) index.byName.set(nameKey(person.displayName), person);
  const points = await db
    .select({ id: people.id, displayName: people.displayName, kind: personContactPoints.kind, value: personContactPoints.value })
    .from(personContactPoints)
    .innerJoin(people, and(eq(people.id, personContactPoints.personId), isNull(people.deletedAt)))
    .where(inArray(personContactPoints.kind, ["phone", "email"]));
  for (const { kind, value, ...owner } of points) {
    if (kind === "email") index.byEmail.set(emailKey(value), owner);
    else {
      const key = phoneKey(value);
      if (key) index.byPhone.set(key, owner);
    }
  }
  return index;
}

/** The stored person this one probably is, if any. */
export function findDuplicate(index: DuplicateIndex, person: TransferPerson): ExistingPerson | null {
  for (const point of person.contactPoints ?? []) {
    const found =
      point.kind === "email" ? index.byEmail.get(emailKey(point.value)) : point.kind === "phone" ? index.byPhone.get(phoneKey(point.value) ?? "") : undefined;
    if (found) return found;
  }
  return index.byName.get(nameKey(person.displayName || personDisplayNameFrom(person))) ?? null;
}
