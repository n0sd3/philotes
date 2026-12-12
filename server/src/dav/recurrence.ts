// The RRULE subset Philotes expands (RFC 5545 §3.3.10): FREQ DAILY to YEARLY with INTERVAL, COUNT, UNTIL, BYDAY,
// BYMONTHDAY, BYMONTH, BYSETPOS and WKST. That covers every rule Apple's own editor makes. Expansion works on wall
// DAYS (days since 1970-01-01, no zone): the caller adds the time of day and turns the wall time into an instant
// in the event's zone, so "every Monday at 09:00" stays at 09:00 across a DST change.
import type { IcloudRepeat, IcloudWeekday } from "@philotes/shared";
import { icloudWeekdays } from "@philotes/shared";

export const DAY_MS = 86_400_000;

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
/** RRULE UNTIL: a date, a UTC instant (compared in the zone's wall time), or a floating wall time. */
export type Until = { kind: "date"; day: number } | { kind: "utc"; ms: number } | { kind: "floating"; wallMs: number };

export type Rule = {
  freq: Frequency;
  interval: number;
  count: number | null;
  until: Until | null;
  /** `ord` 0 = every such weekday of the period. Weekdays: Monday = 0 ... Sunday = 6. */
  byDay: Array<{ ord: number; wd: number }> | null;
  byMonthDay: number[] | null;
  byMonth: number[] | null;
  bySetPos: number[] | null;
  wkst: number;
};

const WEEKDAYS = icloudWeekdays as readonly string[];

// ---- day arithmetic ----

export const dayOf = (year: number, month: number, day: number) => Math.round(Date.UTC(year, month - 1, day) / DAY_MS);
export function ymdOf(day: number): { year: number; month: number; day: number } {
  const d = new Date(day * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
/** Monday = 0. */
export const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const dateText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
export const dayOfDateText = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return dayOf(y, m, d);
};

// ---- parsing ----

const UNSUPPORTED_PARTS = new Set(["BYWEEKNO", "BYYEARDAY", "BYHOUR", "BYMINUTE", "BYSECOND"]);

const intList = (value: string, min: number, max: number, signed: boolean): number[] | null => {
  const list = value.split(",").map((v) => (/^[+-]?\d{1,3}$/.test(v) ? Number(v) : Number.NaN));
  return list.every((n) => Number.isInteger(n) && Math.abs(n) >= min && Math.abs(n) <= max && (signed || n > 0)) ? list : null;
};

/** UNTIL and RECURRENCE-like values: `YYYYMMDD`, `YYYYMMDDTHHMMSS` or with `Z`. */
export function parseUntil(value: string): Until | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (m[4] === undefined) return { kind: "date", day: dayOf(y, mo, d) };
  // Rejected, never carried over to the next day by Date.UTC.
  if (Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59) return null;
  const wallMs = Date.UTC(y, mo - 1, d, Number(m[4]), Number(m[5]), Number(m[6]));
  return m[7] ? { kind: "utc", ms: wallMs } : { kind: "floating", wallMs };
}

/** The rule, or null when it is invalid or outside the subset (then the series is not expanded). */
export function parseRule(text: string): Rule | null {
  const parts = new Map<string, string>();
  for (const part of text.trim().replace(/^RRULE:/i, "").split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return null;
    const key = part.slice(0, eq).toUpperCase();
    if (parts.has(key) || UNSUPPORTED_PARTS.has(key)) return null;
    parts.set(key, part.slice(eq + 1).toUpperCase());
  }
  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  const rule: Rule = { freq, interval: 1, count: null, until: null, byDay: null, byMonthDay: null, byMonth: null, bySetPos: null, wkst: 0 };
  for (const [key, value] of parts) {
    switch (key) {
      case "FREQ":
        break;
      case "INTERVAL":
        if (!/^\d{1,4}$/.test(value) || Number(value) < 1) return null;
        rule.interval = Number(value);
        break;
      case "COUNT":
        if (!/^\d{1,6}$/.test(value) || Number(value) < 1) return null;
        rule.count = Number(value);
        break;
      case "UNTIL":
        rule.until = parseUntil(value);
        if (!rule.until) return null;
        break;
      case "WKST":
        if (!WEEKDAYS.includes(value)) return null;
        rule.wkst = WEEKDAYS.indexOf(value);
        break;
      case "BYDAY": {
        const maxOrd = freq === "YEARLY" ? 53 : 5;
        const days: Array<{ ord: number; wd: number }> = [];
        for (const item of value.split(",")) {
          const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(item);
          if (!m) return null;
          const ord = m[1] ? Number(m[1]) : 0;
          if (ord !== 0 && (freq === "DAILY" || freq === "WEEKLY" || Math.abs(ord) > maxOrd)) return null;
          days.push({ ord, wd: WEEKDAYS.indexOf(m[2]!) });
        }
        rule.byDay = days;
        break;
      }
      case "BYMONTHDAY":
        if (freq === "WEEKLY") return null;
        rule.byMonthDay = intList(value, 1, 31, true);
        if (!rule.byMonthDay) return null;
        break;
      case "BYMONTH":
        rule.byMonth = intList(value, 1, 12, false);
        if (!rule.byMonth) return null;
        break;
      case "BYSETPOS":
        rule.bySetPos = intList(value, 1, 366, true);
        if (!rule.bySetPos) return null;
        break;
      default:
        return null;
    }
  }
  if (rule.count !== null && rule.until !== null) return null;
  return rule;
}

// ---- expansion ----

/** Days of one month that match the BYDAY parts (ordinals counted within the month). */
function weekdaysInRange(first: number, last: number, byDay: Array<{ ord: number; wd: number }>): number[] {
  const out: number[] = [];
  for (const { ord, wd } of byDay) {
    const start = first + ((wd - weekdayOf(first) + 7) % 7);
    const all: number[] = [];
    for (let d = start; d <= last; d += 7) all.push(d);
    if (ord === 0) out.push(...all);
    else {
      const picked = ord > 0 ? all[ord - 1] : all[all.length + ord];
      if (picked !== undefined) out.push(picked);
    }
  }
  return out;
}

function monthDays(year: number, month: number, rule: Rule, startDom: number): number[] {
  const dim = daysInMonth(year, month);
  const first = dayOf(year, month, 1);
  let set: number[] | null = null;
  if (rule.byMonthDay) set = rule.byMonthDay.map((n) => (n > 0 ? n : dim + n + 1)).filter((n) => n >= 1 && n <= dim).map((n) => first + n - 1);
  if (rule.byDay) {
    const days = weekdaysInRange(first, first + dim - 1, rule.byDay);
    set = set ? set.filter((d) => days.includes(d)) : days;
  }
  return set ?? (startDom <= dim ? [first + startDom - 1] : []);
}

function candidates(rule: Rule, k: number, start: number): number[] {
  const s = ymdOf(start);
  let days: number[];
  switch (rule.freq) {
    case "DAILY": {
      const d = start + rule.interval * k;
      const { month, day } = ymdOf(d);
      const dim = daysInMonth(ymdOf(d).year, month);
      const ok =
        (!rule.byMonth || rule.byMonth.includes(month)) &&
        (!rule.byMonthDay || rule.byMonthDay.some((n) => (n > 0 ? n : dim + n + 1) === day)) &&
        (!rule.byDay || rule.byDay.some((b) => b.wd === weekdayOf(d)));
      days = ok ? [d] : [];
      break;
    }
    case "WEEKLY": {
      const weekStart = start - ((weekdayOf(start) - rule.wkst + 7) % 7) + 7 * rule.interval * k;
      days = rule.byDay
        ? [0, 1, 2, 3, 4, 5, 6].map((i) => weekStart + i).filter((d) => rule.byDay!.some((b) => b.wd === weekdayOf(d)))
        : [weekStart + ((weekdayOf(start) - rule.wkst + 7) % 7)];
      if (rule.byMonth) days = days.filter((d) => rule.byMonth!.includes(ymdOf(d).month));
      break;
    }
    case "MONTHLY": {
      const index = s.year * 12 + (s.month - 1) + rule.interval * k;
      const [year, month] = [Math.floor(index / 12), (index % 12) + 1];
      days = rule.byMonth && !rule.byMonth.includes(month) ? [] : monthDays(year, month, rule, s.day);
      break;
    }
    case "YEARLY": {
      const year = s.year + rule.interval * k;
      if (rule.byMonth) {
        days = rule.byMonth.flatMap((month) => monthDays(year, month, rule, s.day));
      } else if (rule.byDay) {
        // Without BYMONTH, BYDAY ordinals count within the year.
        days = weekdaysInRange(dayOf(year, 1, 1), dayOf(year, 12, 31), rule.byDay);
        if (rule.byMonthDay) {
          const allowed = new Set(Array.from({ length: 12 }, (_, i) => monthDays(year, i + 1, { ...rule, byDay: null }, s.day)).flat());
          days = days.filter((d) => allowed.has(d));
        }
      } else if (rule.byMonthDay) {
        days = Array.from({ length: 12 }, (_, i) => monthDays(year, i + 1, rule, s.day)).flat();
      } else {
        days = s.day <= daysInMonth(year, s.month) ? [dayOf(year, s.month, s.day)] : [];
      }
      break;
    }
  }
  days = [...new Set(days)].sort((a, b) => a - b);
  if (rule.bySetPos) {
    const all = days;
    days = [...new Set(rule.bySetPos.map((p) => (p > 0 ? all[p - 1] : all[all.length + p])).filter((d): d is number => d !== undefined))].sort((a, b) => a - b);
  }
  return days;
}

function firstPeriodOf(rule: Rule, start: number, day: number): number {
  const s = ymdOf(start);
  const t = ymdOf(day);
  const span =
    rule.freq === "DAILY"
      ? day - start
      : rule.freq === "WEEKLY"
        ? Math.floor((day - start) / 7)
        : rule.freq === "MONTHLY"
          ? (t.year - s.year) * 12 + (t.month - s.month)
          : t.year - s.year;
  return Math.max(0, Math.floor(span / rule.interval) - 1);
}

export type Expansion = { days: number[]; cut: boolean };

/**
 * Wall days of the series, in order: DTSTART's day first (it is always the first instance and counts for COUNT),
 * then the rule's. Stops at COUNT, at `untilDay` (inclusive), past `horizonDay`, or after `maxSteps` (then `cut`).
 * Without COUNT, the periods before `skipToDay` are jumped over.
 */
export function expandDays(rule: Rule, start: number, options: { untilDay: number | null; horizonDay: number; skipToDay?: number; maxSteps: number }): Expansion {
  const days: number[] = [];
  let emitted = 0;
  let steps = 0;
  const firstK = rule.count === null && options.skipToDay !== undefined && options.skipToDay > start ? firstPeriodOf(rule, start, options.skipToDay) : 0;
  const within = (d: number) => d <= options.horizonDay && (options.untilDay === null || d <= options.untilDay);
  if (firstK === 0) {
    if (!within(start)) return { days, cut: false };
    days.push(start);
    emitted = 1;
  }
  for (let k = firstK; ; k++) {
    if (rule.count !== null && emitted >= rule.count) return { days, cut: false };
    const list = candidates(rule, k, start);
    steps += 1 + list.length;
    if (steps > options.maxSteps) return { days, cut: true };
    for (const d of list) {
      if (d <= start) continue;
      if (!within(d)) return { days, cut: false };
      days.push(d);
      emitted++;
      if (rule.count !== null && emitted >= rule.count) return { days, cut: false };
    }
    // The period's start is past every limit: nothing later can match.
    const periodStart = list[0] ?? periodStartOf(rule, start, k);
    if (!within(periodStart) && periodStart > start) return { days, cut: false };
  }
}

function periodStartOf(rule: Rule, start: number, k: number): number {
  const s = ymdOf(start);
  if (rule.freq === "DAILY") return start + rule.interval * k;
  if (rule.freq === "WEEKLY") return start - ((weekdayOf(start) - rule.wkst + 7) % 7) + 7 * rule.interval * k;
  if (rule.freq === "MONTHLY") {
    const index = s.year * 12 + (s.month - 1) + rule.interval * k;
    return dayOf(Math.floor(index / 12), (index % 12) + 1, 1);
  }
  return dayOf(s.year + rule.interval * k, 1, 1);
}

// ---- the simple form of the event dialog ----

const FREQUENCIES = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" } as const;

/** The rule in the dialog's form, or null when it does not fit (then it is "set on another device" and kept). */
export function simpleRepeatOf(rule: Rule, start: number, untilDate: (until: Until) => string): IcloudRepeat | null {
  if (rule.interval !== 1 || rule.byMonthDay || rule.byMonth || rule.bySetPos) return null;
  if (rule.byDay && (rule.freq !== "WEEKLY" || rule.byDay.some((b) => b.ord !== 0))) return null;
  const weekdays =
    rule.freq === "WEEKLY"
      ? [...new Set((rule.byDay ?? [{ ord: 0, wd: weekdayOf(start) }]).map((b) => b.wd))].sort((a, b) => a - b).map((wd) => WEEKDAYS[wd] as IcloudWeekday)
      : undefined;
  const ends: IcloudRepeat["ends"] = rule.count !== null ? { type: "count", count: rule.count } : rule.until ? { type: "until", date: untilDate(rule.until) } : { type: "never" };
  if (ends.type === "count" && ends.count > 999) return null;
  return { frequency: FREQUENCIES[rule.freq], ...(weekdays ? { weekdays } : {}), ends };
}

/** The RRULE value of the dialog's form; `untilValue` is the UNTIL already written for the event's value type. */
export function ruleOf(repeat: IcloudRepeat, start: number, untilValue: string | null): string {
  const parts = [`FREQ=${repeat.frequency.toUpperCase()}`];
  if (repeat.frequency === "weekly") {
    const chosen = repeat.weekdays?.length ? repeat.weekdays : [WEEKDAYS[weekdayOf(start)] as IcloudWeekday];
    parts.push(`BYDAY=${icloudWeekdays.filter((d) => chosen.includes(d)).join(",")}`);
  }
  if (repeat.ends.type === "count") parts.push(`COUNT=${repeat.ends.count}`);
  if (repeat.ends.type === "until" && untilValue) parts.push(`UNTIL=${untilValue}`);
  return parts.join(";");
}
