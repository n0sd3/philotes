// Creates the owner's notifications. Runs on every scheduler tick: each occurrence has a unique
// `occurrence_key` and is inserted with "on conflict do nothing", so a second run creates nothing.
import type { NotificationKind, NotificationMessage, NotificationParams } from "@philotes/shared";
import { and, eq, isNotNull, isNull, lte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { importantDates, notifications, people, reminders } from "../db/schema.js";
import { addDays, daysBetween, nextOccurrence, todayIn, yearsAt } from "../modules/dates/occurrence.js";
import { reminderVisible } from "../modules/dates/reminders.js";
import { accountTimeZone } from "../modules/dates/service.js";
import type { Job } from "./jobs.js";

type NewNotification = {
  kind: NotificationKind;
  message: NotificationMessage;
  params: NotificationParams;
  personId: string | null;
  dueOn: string;
  occurrenceKey: string;
};

/** (a) Important dates with a reminder, from `remindDaysBefore` days before the occurrence up to the day itself. */
async function dateNotifications(db: Db, today: string): Promise<NewNotification[]> {
  const rows = await db
    .select({ date: importantDates })
    .from(importantDates)
    .innerJoin(people, eq(people.id, importantDates.personId))
    .where(and(isNotNull(importantDates.remindDaysBefore), isNull(people.deletedAt)));
  return rows.flatMap(({ date }) => {
    const next = nextOccurrence(date, today);
    if (next === null || daysBetween(today, next) > date.remindDaysBefore!) return [];
    const years = yearsAt(date, next);
    return [
      {
        kind: "date",
        message: `date_${date.kind}` as NotificationMessage,
        params: { ...(date.label && { label: date.label }), ...(years !== null && { years }) },
        personId: date.personId,
        dueOn: next,
        occurrenceKey: `date:${date.id}:${next}`,
      },
    ];
  });
}

/** (b) Open reminders due today or earlier. */
async function reminderNotifications(db: Db, today: string): Promise<NewNotification[]> {
  const rows = await db
    .select({ id: reminders.id, title: reminders.title, dueOn: reminders.dueOn, personId: reminders.personId })
    .from(reminders)
    .leftJoin(people, eq(people.id, reminders.personId))
    .where(and(isNull(reminders.doneAt), lte(reminders.dueOn, today), reminderVisible));
  return rows.map((r) => ({
    kind: "reminder",
    message: "reminder",
    params: { title: r.title },
    personId: r.personId,
    dueOn: r.dueOn,
    occurrenceKey: `reminder:${r.id}:${r.dueOn}`,
  }));
}

/** (c) People to keep in touch with: last contact (or creation) plus `keep_in_touch_days` is today or earlier. */
async function keepInTouchNotifications(db: Db, timeZone: string, today: string): Promise<NewNotification[]> {
  const rows = await db
    .select({ id: people.id, days: people.keepInTouchDays, lastContactAt: people.lastContactAt, createdAt: people.createdAt })
    .from(people)
    .where(and(isNotNull(people.keepInTouchDays), isNull(people.deletedAt)));
  return rows.flatMap((p) => {
    const due = addDays(todayIn(timeZone, p.lastContactAt ?? p.createdAt), p.days!);
    if (due > today) return [];
    return [
      {
        kind: "keep_in_touch",
        message: "keep_in_touch",
        params: { days: p.days! },
        personId: p.id,
        dueOn: due,
        occurrenceKey: `keep_in_touch:${p.id}:${due}`,
      },
    ];
  });
}

export const reminderNotificationsJob: Job = {
  name: "reminderNotifications",
  async run({ db, now }) {
    const timeZone = await accountTimeZone(db);
    const today = todayIn(timeZone, now);
    const pending = [
      ...(await dateNotifications(db, today)),
      ...(await reminderNotifications(db, today)),
      ...(await keepInTouchNotifications(db, timeZone, today)),
    ];
    if (pending.length === 0) return;
    await db
      .insert(notifications)
      .values(
        pending.map(({ message, params, ...rest }) => ({
          ...rest,
          title: message,
          body: JSON.stringify(params),
        })),
      )
      .onConflictDoNothing({ target: notifications.occurrenceKey });
  },
};
