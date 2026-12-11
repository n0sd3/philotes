// Home screen read model. Composes the services of dates, journal and people; their rules (trash, timezone) are not repeated.
import {
  type Today,
  TODAY_DATES_DAYS,
  TODAY_JOURNAL_LIMIT,
  TODAY_KEEP_IN_TOUCH_LIMIT,
  TODAY_REMINDER_DAYS,
  type TodayKeepInTouch,
} from "@philotes/shared";
import { and, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { people } from "../../db/schema.js";
import { addDays, daysBetween, todayIn } from "../dates/occurrence.js";
import { listReminders } from "../dates/reminders.js";
import { accountTimeZone, listUpcoming } from "../dates/service.js";
import { listRecentEntries } from "../journal/service.js";
import { getPersonSummaries } from "../people/service.js";

/** Same rule as the keep-in-touch notification: last contact (or creation) plus the interval is today or earlier. */
async function keepInTouch(db: Db, timeZone: string, today: string): Promise<TodayKeepInTouch[]> {
  const rows = await db
    .select({ id: people.id, days: people.keepInTouchDays, lastContactAt: people.lastContactAt, createdAt: people.createdAt })
    .from(people)
    .where(and(isNotNull(people.keepInTouchDays), isNull(people.deletedAt)));
  // shortcut: computed in memory over every person with an interval; fine for one owner's address book.
  const overdue = rows
    .map((row) => ({ id: row.id, daysOverdue: daysBetween(addDays(todayIn(timeZone, row.lastContactAt ?? row.createdAt), row.days!), today) }))
    .filter((row) => row.daysOverdue >= 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue || a.id.localeCompare(b.id))
    .slice(0, TODAY_KEEP_IN_TOUCH_LIMIT);
  const summaries = await getPersonSummaries(db, overdue.map((row) => row.id));
  const daysById = new Map(overdue.map((row) => [row.id, row.daysOverdue]));
  return summaries.map((person) => ({ ...person, daysOverdue: daysById.get(person.id)! }));
}

export async function getToday(db: Db, now: Date): Promise<Today> {
  const timeZone = await accountTimeZone(db);
  const today = todayIn(timeZone, now);
  const cutoff = addDays(today, TODAY_REMINDER_DAYS);
  const [upcoming, openReminders, keep, recentJournal, peopleTotal] = await Promise.all([
    listUpcoming(db, { days: TODAY_DATES_DAYS }, now),
    // shortcut: the 200 earliest open reminders (overdue first) are filtered here; no date filter exists in listReminders.
    listReminders(db, { status: "open", limit: 200, offset: 0 }, now),
    keepInTouch(db, timeZone, today),
    listRecentEntries(db, TODAY_JOURNAL_LIMIT),
    db.$count(people, isNull(people.deletedAt)),
  ]);
  return {
    today,
    peopleTotal,
    upcomingDates: upcoming.items,
    reminders: openReminders.items.filter((reminder) => reminder.dueOn <= cutoff),
    keepInTouch: keep,
    recentJournal,
  };
}
