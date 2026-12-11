// Free reminders. A reminder linked to a person in the trash is hidden (it comes back on restore).
import type { ListResult, Reminder, ReminderCreateInput, ReminderListParams, ReminderUpdateInput } from "@philotes/shared";
import { and, asc, desc, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { people, reminders } from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";
import { paginate } from "../../lib/pagination.js";
import { nextReminderDue, parseDate } from "./occurrence.js";
import { assertPersonActive } from "../people/service.js";
import { accountToday } from "./service.js";

/** Reminders without a person, or whose person is not in the trash (needs the left join on people). */
export const reminderVisible = or(isNull(reminders.personId), isNull(people.deletedAt));

const columns = {
  reminder: reminders,
  personId: people.id,
  personName: people.displayName,
};

type Row = { reminder: typeof reminders.$inferSelect; personId: string | null; personName: string | null };

function toReminder({ reminder, personId, personName }: Row, today: string): Reminder {
  return {
    id: reminder.id,
    title: reminder.title,
    notes: reminder.notes,
    dueOn: reminder.dueOn,
    recurrence: reminder.recurrence as Reminder["recurrence"],
    doneAt: reminder.doneAt?.toISOString() ?? null,
    person: personId && personName !== null ? { id: personId, displayName: personName } : null,
    overdue: reminder.doneAt === null && reminder.dueOn < today,
    createdAt: reminder.createdAt.toISOString(),
    updatedAt: reminder.updatedAt.toISOString(),
  };
}

function selectReminders(db: Db, where: SQL | undefined) {
  return db.select(columns).from(reminders).leftJoin(people, eq(people.id, reminders.personId)).where(where);
}

export async function listReminders(db: Db, params: ReminderListParams, now: Date): Promise<ListResult<Reminder>> {
  const today = await accountToday(db, now);
  const where = and(
    reminderVisible,
    params.status === "open" ? isNull(reminders.doneAt) : params.status === "done" ? isNotNull(reminders.doneAt) : undefined,
    params.personId ? eq(reminders.personId, params.personId) : undefined,
  );
  const order =
    params.status === "done" ? [desc(reminders.doneAt), asc(reminders.id)] : [asc(reminders.dueOn), asc(reminders.id)];
  return paginate(
    params,
    async ({ limit, offset }) =>
      (
        await selectReminders(db, where)
          .orderBy(...order)
          .limit(limit)
          .offset(offset)
      ).map((row) => toReminder(row, today)),
    async () => {
      const [row] = await db
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(reminders)
        .leftJoin(people, eq(people.id, reminders.personId))
        .where(where);
      return row?.n ?? 0;
    },
  );
}

async function getReminder(db: Db, id: string, now: Date): Promise<Reminder> {
  const [row] = await selectReminders(db, and(eq(reminders.id, id), reminderVisible));
  if (!row) throw notFound("Reminder");
  return toReminder(row, await accountToday(db, now));
}

export async function createReminder(db: Db, input: ReminderCreateInput, now: Date): Promise<Reminder> {
  if (input.personId) await assertPersonActive(db, input.personId);
  const [row] = await db
    .insert(reminders)
    .values({
      title: input.title,
      notes: input.notes || null,
      dueOn: input.dueOn,
      anchorDay: parseDate(input.dueOn).day,
      recurrence: input.recurrence,
      personId: input.personId ?? null,
    })
    .returning({ id: reminders.id });
  return getReminder(db, row!.id, now);
}

export async function updateReminder(db: Db, id: string, input: ReminderUpdateInput, now: Date): Promise<Reminder> {
  const current = await getReminder(db, id, now);
  if (input.personId) await assertPersonActive(db, input.personId);
  const changes = {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.notes !== undefined && { notes: input.notes || null }),
    // The edit form resends the whole reminder: only a new date moves the anchor.
    ...(input.dueOn !== undefined && input.dueOn !== current.dueOn && { dueOn: input.dueOn, anchorDay: parseDate(input.dueOn).day }),
    ...(input.recurrence !== undefined && { recurrence: input.recurrence }),
    ...(input.personId !== undefined && { personId: input.personId }),
  };
  if (Object.keys(changes).length > 0) await db.update(reminders).set(changes).where(eq(reminders.id, id));
  return getReminder(db, id, now);
}

export async function deleteReminder(db: Db, id: string, now: Date): Promise<void> {
  await getReminder(db, id, now);
  await db.delete(reminders).where(eq(reminders.id, id));
}

/**
 * One-off: sets done_at. Recurring: moves due_on to the next occurrence after today and stays open;
 * anchor_day is left alone so the next step returns to the chosen day.
 */
export async function completeReminder(db: Db, id: string, now: Date): Promise<Reminder> {
  const reminder = await getReminder(db, id, now);
  // Reminders imported from a backup have no anchor: their due day is the anchor.
  const [stored] = await db.select({ anchorDay: reminders.anchorDay }).from(reminders).where(eq(reminders.id, id));
  const changes =
    reminder.recurrence === "none"
      ? { doneAt: reminder.doneAt ? new Date(reminder.doneAt) : now }
      : { dueOn: nextReminderDue(reminder.dueOn, reminder.recurrence, await accountToday(db, now), stored?.anchorDay ?? undefined) };
  await db.update(reminders).set(changes).where(eq(reminders.id, id));
  return getReminder(db, id, now);
}

export async function reopenReminder(db: Db, id: string, now: Date): Promise<Reminder> {
  await getReminder(db, id, now);
  await db.update(reminders).set({ doneAt: null }).where(eq(reminders.id, id));
  return getReminder(db, id, now);
}
