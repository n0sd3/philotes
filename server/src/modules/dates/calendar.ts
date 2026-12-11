// Month view: every important-date occurrence and every reminder due in a month, as one flat list.
// Open recurring reminders are also projected onto their later occurrences (`projected: true`).
import type { CalendarItem, CalendarMonth, CalendarParams, ImportantDateKind, ReminderRecurrence } from "@philotes/shared";
import { and, between, eq, isNull, lt, ne, or } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { importantDates, people, reminders } from "../../db/schema.js";
import { monthBounds, occurrenceInMonth, parseDate, reminderStepsInMonth, yearsAt } from "./occurrence.js";
import { reminderVisible } from "./reminders.js";
import { accountToday } from "./service.js";

export async function getCalendarMonth(db: Db, params: CalendarParams, now: Date): Promise<CalendarMonth> {
  const today = await accountToday(db, now);
  const month = params.month ?? today.slice(0, 7);
  const bounds = monthBounds(month);
  const person = { id: people.id, displayName: people.displayName };

  const dateRows = await db
    .select({ date: importantDates, person })
    .from(importantDates)
    .innerJoin(people, eq(people.id, importantDates.personId))
    .where(and(eq(importantDates.month, bounds.month), isNull(people.deletedAt)));

  // Due in the month, or open, recurring and due before it (then it may recur inside the month).
  const reminderRows = await db
    .select({ reminder: reminders, personId: people.id, personName: people.displayName })
    .from(reminders)
    .leftJoin(people, eq(people.id, reminders.personId))
    .where(
      and(
        or(
          between(reminders.dueOn, bounds.first, bounds.last),
          and(lt(reminders.dueOn, bounds.first), isNull(reminders.doneAt), ne(reminders.recurrence, "none")),
        ),
        reminderVisible,
      ),
    );

  const items: CalendarItem[] = [];
  for (const { date, person } of dateRows) {
    const occurrence = occurrenceInMonth(date, bounds.year, bounds.month);
    if (occurrence === null) continue;
    items.push({
      type: "date",
      date: occurrence,
      importantDateId: date.id,
      kind: date.kind as ImportantDateKind,
      label: date.label,
      years: yearsAt(date, occurrence),
      person,
    });
  }
  for (const { reminder, personId, personName } of reminderRows) {
    const recurrence = reminder.recurrence as ReminderRecurrence;
    const projections =
      recurrence === "none" || reminder.doneAt !== null
        ? []
        : reminderStepsInMonth(reminder.dueOn, recurrence, reminder.anchorDay ?? parseDate(reminder.dueOn).day, bounds);
    const dates = reminder.dueOn >= bounds.first ? [reminder.dueOn, ...projections] : projections;
    for (const date of dates) {
      items.push({
        type: "reminder",
        date,
        reminderId: reminder.id,
        title: reminder.title,
        done: reminder.doneAt !== null,
        projected: date !== reminder.dueOn,
        person: personId && personName !== null ? { id: personId, displayName: personName } : null,
      });
    }
  }
  // Within a day: important dates first, then reminders.
  items.sort((a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? 0 : a.type === "date" ? -1 : 1));
  return { month, today, items };
}
