// Pure helpers of the calendar page for iCloud events. Dates are `YYYY-MM-DD` strings, compared as text and moved in UTC,
// so the browser's time zone never shifts a day; instants are shown in the account's zone, never the browser's.
import type { IcloudEvent } from "@philotes/shared";
import { formatDay, formatInstant } from "../dates/format";

/** `date` moved by `delta` days. */
export function addDays(date: string, delta: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date; // a half-typed field: the form's validation reports it
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + delta)).toISOString().slice(0, 10);
}

/** The form shows the last day of an all-day event; the API's end date is exclusive. */
export const lastDayOf = (endDate: string) => addDays(endDate, -1);
export const exclusiveEnd = (lastDay: string) => addDays(lastDay, 1);

/** `2027-03-14T09:30` from the two fields of the form, and back. */
export const joinDateTime = (date: string, time: string) => `${date}T${time}`;
export const splitDateTime = (value: string | null, fallbackTime = "09:00"): { date: string; time: string } => {
  const [date = "", time = fallbackTime] = (value ?? "").split("T");
  return { date, time };
};

/** First and last day of `YYYY-MM`. */
export function monthBounds(month: string): [string, string] {
  const [y, m] = month.split("-").map(Number);
  return [`${month}-01`, new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10)];
}

/** All-day events first, then by start, then by title: the order of a day. */
export function compareEvents(a: IcloudEvent, b: IcloudEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title);
}

/** The events that touch `day` (an instance placed on every day from `firstDate` to `lastDate`), in the order of a day. */
export function eventsOnDay(events: IcloudEvent[], day: string): IcloudEvent[] {
  return events.filter((e) => e.firstDate <= day && day <= e.lastDate).sort(compareEvents);
}

/** Every day of `month` that has an event on it, ascending. */
export function eventDays(events: IcloudEvent[], month: string): string[] {
  const [first, last] = monthBounds(month);
  const days = new Set<string>();
  for (const e of events) {
    for (let day = e.firstDate < first ? first : e.firstDate; day <= e.lastDate && day <= last; day = addDays(day, 1)) days.add(day);
  }
  return [...days].sort();
}

/** The clock time of a timed event on the day it starts; null for all-day events and for the days that follow. */
export function startTimeText(event: IcloudEvent, day: string, locale: string, timeZone: string | undefined): string | null {
  if (event.allDay || !event.start || day !== event.firstDate) return null;
  return formatInstant(event.start, locale, timeZone, { timeStyle: "short" });
}

/** "9:00 AM – 10:00 AM", "All day", or a range of days, as one line. */
export function eventTimeText(event: IcloudEvent, locale: string, timeZone: string | undefined, allDayLabel: string): string {
  const short = { month: "short", day: "numeric" } as const;
  if (event.allDay) {
    if (event.firstDate === event.lastDate) return allDayLabel;
    return `${allDayLabel} · ${formatDay(event.firstDate, locale, short)} – ${formatDay(event.lastDate, locale, short)}`;
  }
  if (!event.start) return "";
  const sameDay = event.firstDate === event.lastDate;
  const options: Intl.DateTimeFormatOptions = sameDay ? { timeStyle: "short" } : { ...short, hour: "numeric", minute: "2-digit" };
  const start = formatInstant(event.start, locale, timeZone, options);
  if (!event.end || event.end === event.start) return start;
  return `${start} – ${formatInstant(event.end, locale, timeZone, options)}`;
}
