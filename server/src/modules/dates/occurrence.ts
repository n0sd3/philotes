// Pure calendar arithmetic of the dates module. Calendar dates are `YYYY-MM-DD` strings,
// computed in UTC so that no server timezone leaks in; "today" comes from the account timezone.
import type { ReminderRecurrence } from "@philotes/shared";

const DAY_MS = 86_400_000;

type Ymd = { year: number; month: number; day: number };

export function parseDate(date: string): Ymd {
  const [year, month, day] = date.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

export function formatDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function toUtcMs(date: string): number {
  const { year, month, day } = parseDate(date);
  return Date.UTC(year, month - 1, day);
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  return formatDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The calendar date of `now` in `timeZone` (IANA), e.g. the account's "today". */
export function todayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now)
    .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return formatDate(Number(parts.year), Number(parts.month), Number(parts.day));
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The date `month`/`day` falls on in `year`: Feb 29 becomes Feb 28 in non-leap years. */
export function occurrenceInYear(year: number, month: number, day: number): string {
  return formatDate(year, month, Math.min(day, daysInMonth(year, month)));
}

/**
 * Adds `months` to the date, landing on `day` (the date's own day by default); a day missing from
 * the target month clamps to its last day (Jan 31 + 1 → Feb 28/29).
 */
export function addMonthsClamped(date: string, months: number, day = parseDate(date).day): string {
  const { year, month } = parseDate(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  return occurrenceInYear(targetYear, targetMonth, day);
}

export type DateRule = { month: number; day: number; year: number | null; recurring: boolean };

/** Next occurrence on or after `today`, or null when a one-off date is past. A recurring date never occurs before its year. */
export function nextOccurrence(rule: DateRule, today: string): string | null {
  if (!rule.recurring) {
    const once = formatDate(rule.year!, rule.month, rule.day);
    return once >= today ? once : null;
  }
  const todayYear = parseDate(today).year;
  const year = Math.max(todayYear, rule.year ?? todayYear);
  const occurrence = occurrenceInYear(year, rule.month, rule.day);
  return occurrence < today ? occurrenceInYear(year + 1, rule.month, rule.day) : occurrence;
}

/** Occurrence of the rule in the given month (`month` 1-12), if any. */
export function occurrenceInMonth(rule: DateRule, year: number, month: number): string | null {
  if (rule.month !== month) return null;
  if (!rule.recurring) return rule.year === year ? formatDate(year, month, rule.day) : null;
  if (rule.year != null && year < rule.year) return null;
  return occurrenceInYear(year, month, rule.day);
}

/** Age or number of years an occurrence marks; null when unknown or for one-off dates. */
export function yearsAt(rule: DateRule, occurrence: string): number | null {
  return rule.recurring && rule.year != null ? parseDate(occurrence).year - rule.year : null;
}

type Recurring = Exclude<ReminderRecurrence, "none">;

/**
 * The k-th occurrence of a recurring reminder after `dueOn`: weekly every 7 days; monthly and yearly
 * (same month) on `anchorDay`, the day the owner chose, clamped to the month's length. Counting from
 * the anchor, not from `dueOn`'s day, brings a reminder on the 31st back to the 31st after February.
 */
export function reminderStep(dueOn: string, recurrence: Recurring, anchorDay: number, k: number): string {
  return recurrence === "weekly"
    ? addDays(dueOn, 7 * k)
    : addMonthsClamped(dueOn, recurrence === "monthly" ? k : 12 * k, anchorDay);
}

/** Due date of a recurring reminder once it is marked done: its first step after today. */
export function nextReminderDue(dueOn: string, recurrence: Recurring, today: string, anchorDay = parseDate(dueOn).day): string {
  let k = 1;
  while (reminderStep(dueOn, recurrence, anchorDay, k) <= today) k++;
  return reminderStep(dueOn, recurrence, anchorDay, k);
}

/** Later occurrences of a recurring reminder (strictly after `dueOn`) inside a month; at most 5 (weekly). */
export function reminderStepsInMonth(
  dueOn: string,
  recurrence: Recurring,
  anchorDay: number,
  bounds: { year: number; month: number; first: string; last: string },
): string[] {
  if (recurrence === "weekly") {
    const steps: string[] = [];
    for (let k = Math.max(1, Math.ceil(daysBetween(dueOn, bounds.first) / 7)); ; k++) {
      const date = addDays(dueOn, 7 * k);
      if (date > bounds.last) return steps;
      steps.push(date);
    }
  }
  const due = parseDate(dueOn);
  const months = bounds.year * 12 + bounds.month - (due.year * 12 + due.month);
  if (months < 1) return [];
  if (recurrence === "monthly") return [reminderStep(dueOn, recurrence, anchorDay, months)];
  return months % 12 === 0 ? [reminderStep(dueOn, recurrence, anchorDay, months / 12)] : [];
}

/** First and last day of a `YYYY-MM` month. */
export function monthBounds(month: string): { year: number; month: number; first: string; last: string } {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return { year, month: m, first: formatDate(year, m, 1), last: formatDate(year, m, daysInMonth(year, m)) };
}
