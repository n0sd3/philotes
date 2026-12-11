// Calendar-date helpers for display. Dates are `YYYY-MM-DD` strings formatted in UTC, so the
// browser's timezone never shifts a day. Instants (timestamps) and "today" follow the account
// timezone (`useAccountTimeZone()`), never the browser's.
import type { CalendarItem, ImportantDateKind } from "@philotes/shared";
import type { TFunction } from "i18next";

const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y!, m!, d!];
}

/** "March 14, 2027" by default; pass other Intl options for other shapes. */
export function formatDay(date: string, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: "long" }): string {
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(utc(...parts(date)));
}

/** Today's calendar date in `timeZone` (the account's), as `YYYY-MM-DD`. */
export function todayIn(timeZone: string | undefined, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A timestamp in the account timezone; a medium date by default. */
export function formatInstant(
  iso: string,
  locale: string,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  return new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(new Date(iso));
}

/** Month and day of an important date, with the year when known. 2000 is a leap year, so Feb 29 works. */
export function formatMonthDay(month: number, day: number, year: number | null, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: "long", ...(year && { year: "numeric" }) }).format(
    utc(year ?? 2000, month, day),
  );
}

/** "March 2027" for `2027-03` ("Março de 2027": only the first letter is raised). */
export function formatMonth(month: string, locale: string): string {
  const [y, m] = parts(`${month}-01`);
  const text = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(utc(y, m, 1));
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** Names of the twelve months, January first. */
export function monthNames(locale: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long" });
  return Array.from({ length: 12 }, (_, i) => format.format(utc(2000, i + 1, 1)));
}

/** Short weekday names, Sunday first. */
export function weekdayNames(locale: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short" });
  return Array.from({ length: 7 }, (_, i) => format.format(utc(2023, 1, 1 + i))); // 2023-01-01 is a Sunday
}

/** `YYYY-MM` moved by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = parts(`${month}-01`);
  const date = utc(y, m + delta, 1);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Weeks of the month (Sunday first) as dates, with null for the days of the neighbouring months. */
export function calendarWeeks(month: string): (string | null)[][] {
  const [y, m] = parts(`${month}-01`);
  const lead = utc(y, m, 1).getUTCDay();
  const length = utc(y, m + 1, 0).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= length; day++) cells.push(`${month}-${String(day).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** "Birthday", or the label of a custom date. */
export function importantDateTitle(t: TFunction, date: { kind: ImportantDateKind; label: string | null }): string {
  return date.kind === "custom" && date.label ? date.label : t(`dates.kinds.${date.kind}`);
}

/** "Turns 37" / "37 years", or null when unknown. */
export function yearsText(t: TFunction, kind: ImportantDateKind, years: number | null): string | null {
  if (years === null || years <= 0) return null;
  return t(kind === "birthday" ? "dates.years.birthday" : "dates.years.other", { count: years });
}

/** "Today", "Tomorrow", "In 5 days"; null when the date will not occur again. */
export function whenText(t: TFunction, daysUntil: number | null): string | null {
  if (daysUntil === null) return null;
  if (daysUntil === 0) return t("dates.when.today");
  if (daysUntil === 1) return t("dates.when.tomorrow");
  return t("dates.when.inDays", { count: daysUntil });
}

/** Where a calendar item leads: the person, or the reminders page for a reminder without one. */
export function calendarItemHref(item: CalendarItem): string {
  return item.person ? `/people/${item.person.id}` : "/reminders";
}

/** One-line text of a calendar item, e.g. "Ana Example · Birthday · Turns 37" or "Call the bank". */
export function calendarItemText(t: TFunction, item: CalendarItem): string {
  const parts =
    item.type === "date"
      ? [item.person.displayName, importantDateTitle(t, item), yearsText(t, item.kind, item.years)]
      : [item.title, item.person?.displayName, item.done && t("dates.calendar.done")];
  return parts.filter(Boolean).join(" · ");
}
