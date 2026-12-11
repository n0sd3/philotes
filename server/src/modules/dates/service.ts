// Important dates of a person and the upcoming list. People in the trash are invisible to this module.
import {
  type ImportantDate,
  type ImportantDateCreateInput,
  importantDateCreateInputSchema,
  type ImportantDateUpdateInput,
  type ListResult,
  type UpcomingDate,
  type UpcomingParams,
} from "@philotes/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { account, importantDates, people } from "../../db/schema.js";
import { AppError, isUniqueViolation, notFound } from "../../lib/errors.js";
import { assertPersonActive } from "../people/service.js";
import { daysBetween, nextOccurrence, todayIn, yearsAt } from "./occurrence.js";

/** The account's IANA timezone (UTC before setup). */
export async function accountTimeZone(db: Db): Promise<string> {
  const [row] = await db.select({ timezone: account.timezone }).from(account);
  return row?.timezone ?? "UTC";
}

/** Today's calendar date in the account timezone. */
export async function accountToday(db: Db, now: Date): Promise<string> {
  return todayIn(await accountTimeZone(db), now);
}


type ImportantDateRow = typeof importantDates.$inferSelect;

/** Compares nullable calendar dates, nulls last. */
function byDateNullsLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function toImportantDate(row: ImportantDateRow, today: string): ImportantDate {
  const next = nextOccurrence(row, today);
  return {
    id: row.id,
    personId: row.personId,
    kind: row.kind as ImportantDate["kind"],
    label: row.label,
    month: row.month,
    day: row.day,
    year: row.year,
    recurring: row.recurring,
    remindDaysBefore: row.remindDaysBefore,
    notes: row.notes,
    nextOccurrence: next,
    daysUntil: next === null ? null : daysBetween(today, next),
    years: next === null ? null : yearsAt(row, next),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function birthdayTaken(error: unknown): unknown {
  return isUniqueViolation(error, "important_dates_one_birthday_key")
    ? new AppError(409, "BIRTHDAY_EXISTS", "This person already has a birthday")
    : error;
}

function toColumns(input: ImportantDateCreateInput) {
  return {
    kind: input.kind,
    label: input.label || null,
    month: input.month,
    day: input.day,
    year: input.year ?? null,
    recurring: input.recurring,
    remindDaysBefore: input.remindDaysBefore ?? null,
    notes: input.notes || null,
  };
}

/** Dates of a person, soonest next occurrence first (past one-off dates last). */
export async function listPersonDates(db: Db, personId: string, now: Date): Promise<ListResult<ImportantDate>> {
  await assertPersonActive(db, personId);
  const today = await accountToday(db, now);
  const rows = await db.select().from(importantDates).where(eq(importantDates.personId, personId));
  const items = rows
    .map((row) => toImportantDate(row, today))
    .sort((a, b) => byDateNullsLast(a.nextOccurrence, b.nextOccurrence) || a.id.localeCompare(b.id));
  return { items, total: items.length };
}

export async function createDate(db: Db, personId: string, input: ImportantDateCreateInput, now: Date): Promise<ImportantDate> {
  await assertPersonActive(db, personId);
  try {
    const [row] = await db
      .insert(importantDates)
      .values({ personId, ...toColumns(input) })
      .returning();
    return toImportantDate(row!, await accountToday(db, now));
  } catch (error) {
    throw birthdayTaken(error);
  }
}

/** A date whose person is in the trash does not exist as far as the owner can see. */
async function findActiveDate(db: Db, id: string): Promise<ImportantDateRow> {
  const [found] = await db
    .select({ row: importantDates })
    .from(importantDates)
    .innerJoin(people, eq(people.id, importantDates.personId))
    .where(and(eq(importantDates.id, id), isNull(people.deletedAt)));
  if (!found) throw notFound("Important date");
  return found.row;
}

/** Merges the change into the stored date and validates the result as a whole (400 VALIDATION_ERROR). */
export async function updateDate(db: Db, id: string, input: ImportantDateUpdateInput, now: Date): Promise<ImportantDate> {
  const current = await findActiveDate(db, id);
  const merged = importantDateCreateInputSchema.parse({ ...current, ...input });
  try {
    const [row] = await db.update(importantDates).set(toColumns(merged)).where(eq(importantDates.id, id)).returning();
    return toImportantDate(row!, await accountToday(db, now));
  } catch (error) {
    throw birthdayTaken(error);
  }
}

export async function deleteDate(db: Db, id: string): Promise<void> {
  await findActiveDate(db, id);
  await db.delete(importantDates).where(eq(importantDates.id, id));
}

/** Next occurrence of every important date within `days` days from today, soonest first. */
export async function listUpcoming(db: Db, params: UpcomingParams, now: Date): Promise<ListResult<UpcomingDate>> {
  const today = await accountToday(db, now);
  // shortcut: computes every date in memory; fine for a personal CRM, filter by (month, day) in SQL if it grows large.
  const rows = await db
    .select({ date: importantDates, person: { id: people.id, displayName: people.displayName } })
    .from(importantDates)
    .innerJoin(people, eq(people.id, importantDates.personId))
    .where(isNull(people.deletedAt));
  const items: UpcomingDate[] = [];
  for (const { date, person } of rows) {
    const next = nextOccurrence(date, today);
    if (next === null || daysBetween(today, next) > params.days) continue;
    items.push({
      importantDateId: date.id,
      kind: date.kind as UpcomingDate["kind"],
      label: date.label,
      person,
      date: next,
      daysUntil: daysBetween(today, next),
      years: yearsAt(date, next),
    });
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.person.displayName.localeCompare(b.person.displayName));
  return { items, total: items.length };
}
