// Time on `Intl` (the IANA data of the Node runtime; there is no Temporal yet). An instant is epoch milliseconds;
// a wall time is the same number read as if it were UTC, and means something only together with a zone.
//
// DST, decided once:
//  - a wall time that does not exist (the spring gap) moves forward by the gap (02:30 → 03:30);
//  - a wall time that happens twice takes the FIRST occurrence.
import { type ICalComponent, componentsOf, propertiesOf, propertyOf, textOf } from "./ical.js";
import { DAY_MS, expandDays, parseRule, parseUntil } from "./recurrence.js";

export type Zone = { id: string; offsetAt(ms: number): number };

const MINUTE_MS = 60_000;

export const UTC_ZONE: Zone = { id: "UTC", offsetAt: () => 0 };

const formatters = new Map<string, Intl.DateTimeFormat>();
const zones = new Map<string, Zone>();

function formatter(id: string): Intl.DateTimeFormat {
  let f = formatters.get(id);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: id,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      era: "short",
    });
    formatters.set(id, f);
  }
  return f;
}

/** An IANA name `Intl` accepts. */
export function isZone(id: string): boolean {
  if (!id || id.length > 64) return false;
  if (zones.has(id)) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: id });
    return true;
  } catch {
    return false;
  }
}

/** Offset (minutes east of UTC) of an IANA zone at an instant. */
function ianaOffset(id: string, ms: number): number {
  const at = Math.floor(ms / 1000) * 1000;
  const parts: Record<string, string> = {};
  for (const p of formatter(id).formatToParts(at)) parts[p.type] = p.value;
  const year = parts.era === "BC" ? 1 - Number(parts.year) : Number(parts.year);
  const wall = Date.UTC(year, Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return (wall - at) / MINUTE_MS;
}

const UTC_IDS = new Set(["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Etc/Universal", "Etc/Zulu"]);
/** Times in these zones are written in the `Z` form, without a TZID. */
export const isUtcZone = (id: string) => UTC_IDS.has(id);

/** The zone of an IANA name (cached), or null. UTC and its aliases are the fixed zero offset. */
export function ianaZone(id: string): Zone | null {
  const known = zones.get(id);
  if (known) return known;
  if (!isZone(id)) return null;
  const zone: Zone = isUtcZone(id) ? { ...UTC_ZONE, id } : { id, offsetAt: (ms) => ianaOffset(id, ms) };
  zones.set(id, zone);
  return zone;
}

export const instantToWall = (ms: number, zone: Zone) => ms + zone.offsetAt(ms) * MINUTE_MS;

/** The instant of a wall time in a zone: a gap moves forward, a repeated hour takes the first occurrence. */
export function wallToInstant(wall: number, zone: Zone): number {
  const before = zone.offsetAt(wall - DAY_MS);
  const after = zone.offsetAt(wall + DAY_MS);
  const matches = [before, after].map((o) => wall - o * MINUTE_MS).filter((ms) => zone.offsetAt(ms) * MINUTE_MS === wall - ms);
  return matches.length ? Math.min(...matches) : wall - before * MINUTE_MS;
}

export const dayOfInstant = (ms: number, zone: Zone) => Math.floor(instantToWall(ms, zone) / DAY_MS);

/** `YYYYMMDDTHHMMSS` of a wall time (no zone mark). */
export const wallText = (wall: number) => new Date(wall).toISOString().replace(/[-:]/g, "").slice(0, 15);
/** `YYYY-MM-DDTHH:mm` of a wall time, the dialog's form. */
export const wallMinuteText = (wall: number) => new Date(wall).toISOString().slice(0, 16);
export const utcText = (ms: number) => `${wallText(ms)}Z`;

// ---- VTIMEZONE written by Philotes ----

type Transition = { at: number; from: number; to: number; dst: boolean };

const offsetText = (minutes: number) => {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.round(Math.abs(minutes));
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}${String(abs % 60).padStart(2, "0")}`;
};

/** Standard time is the smaller offset of January and July; anything above it is daylight time. */
function isDaylight(zone: Zone, ms: number, offset: number): boolean {
  const year = new Date(ms).getUTCFullYear();
  return offset > Math.min(zone.offsetAt(Date.UTC(year, 0, 1)), zone.offsetAt(Date.UTC(year, 6, 1)));
}

/** Offset changes between the years, to the minute (a daily scan, then bisection inside the day). */
function transitions(zone: Zone, fromYear: number, toYear: number): { initial: number; list: Transition[] } {
  const start = Date.UTC(fromYear, 0, 1);
  const end = Date.UTC(toYear + 1, 0, 1);
  const initial = zone.offsetAt(start);
  const list: Transition[] = [];
  let previous = initial;
  for (let day = start; day < end; day += DAY_MS) {
    const offset = zone.offsetAt(day + DAY_MS);
    if (offset === previous) continue;
    let [lo, hi] = [day, day + DAY_MS];
    while (hi - lo > MINUTE_MS) {
      const mid = lo + Math.floor((hi - lo) / 2 / MINUTE_MS) * MINUTE_MS;
      if (zone.offsetAt(mid) === previous) lo = mid;
      else hi = mid;
    }
    list.push({ at: hi, from: previous, to: offset, dst: isDaylight(zone, hi, offset) });
    previous = offset;
  }
  return { initial, list };
}

const RRULE_DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** "The 2nd Sunday of March" or "the last Sunday of October" when every change of the group agrees; else null. */
function yearlyRule(group: Transition[]): string | null {
  if (group.length < 2) return null;
  const keys = group.map((t) => {
    const d = new Date(t.at + t.from * MINUTE_MS);
    const day = d.getUTCDate();
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return { month: d.getUTCMonth() + 1, weekday: (d.getUTCDay() + 6) % 7, time: d.getUTCHours() * 60 + d.getUTCMinutes(), ordinal: Math.ceil(day / 7), last: day + 7 > dim };
  });
  const first = keys[0]!;
  if (!keys.every((k) => k.month === first.month && k.weekday === first.weekday && k.time === first.time)) return null;
  const byDay = keys.every((k) => k.ordinal === first.ordinal) ? `${first.ordinal}` : keys.every((k) => k.last) ? "-1" : null;
  return byDay ? `FREQ=YEARLY;BYMONTH=${first.month};BYDAY=${byDay}${RRULE_DAYS[first.weekday]}` : null;
}

// Years past the last needed one whose changes are checked for a stable yearly rule.
const RULE_YEARS = 3;

function zoneAbbreviation(id: string, at: number): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: id, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? null;
  } catch {
    return null;
  }
}

/**
 * The VTIMEZONE of an IANA zone with its real offset changes. Without it, other clients do not know the TZID's
 * offsets and a series slides (RFC 5545 §3.6.5). Changes up to `toYear` are listed; when the following years show
 * a stable yearly pattern it becomes an RRULE on the observance, so the VTIMEZONE covers any later occurrence. An
 * irregular zone is listed through the checked window.
 */
export function buildVtimezone(id: string, fromYear: number, toYear: number): string[] {
  const zone = ianaZone(id);
  if (!zone) throw new Error("Unknown time zone");
  const observance = (t: Transition, rrule?: string) => {
    const tzname = zoneAbbreviation(id, t.at);
    return [
      `BEGIN:${t.dst ? "DAYLIGHT" : "STANDARD"}`,
      `DTSTART:${wallText(t.at + t.from * MINUTE_MS)}`,
      ...(rrule ? [`RRULE:${rrule}`] : []),
      `TZOFFSETFROM:${offsetText(t.from)}`,
      `TZOFFSETTO:${offsetText(t.to)}`,
      ...(tzname ? [`TZNAME:${tzname}`] : []),
      `END:${t.dst ? "DAYLIGHT" : "STANDARD"}`,
    ];
  };
  const { initial, list } = transitions(zone, fromYear, toYear + RULE_YEARS);
  const start = Date.UTC(fromYear, 0, 1);
  const lines = ["BEGIN:VTIMEZONE", `TZID:${id}`, ...observance({ at: start, from: initial, to: initial, dst: isDaylight(zone, start, initial) })];
  const windowStart = Date.UTC(toYear + 1, 0, 1);
  const window = list.filter((t) => t.at >= windowStart);
  const summer = window.filter((t) => t.dst);
  const winter = window.filter((t) => !t.dst);
  const summerRule = yearlyRule(summer);
  const winterRule = yearlyRule(winter);
  if (summerRule && winterRule) {
    for (const t of list.filter((t) => t.at < windowStart)) lines.push(...observance(t));
    lines.push(...observance(summer[0]!, summerRule), ...observance(winter[0]!, winterRule));
  } else {
    for (const t of list) lines.push(...observance(t));
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

// ---- VTIMEZONE read from a resource (a TZID that is not an IANA name, e.g. Outlook's) ----

const parseOffset = (text: string | null): number | null => {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec((text ?? "").trim());
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]) + Number(m[4] ?? 0) / 60) : null;
};

const LAST_YEAR = 2200;

/** The zone a VTIMEZONE describes: every onset of its observances (RRULE and RDATE expanded to 2200), then a lookup. */
export function zoneOfVtimezone(vtimezone: ICalComponent): Zone | null {
  const id = textOf(propertyOf(vtimezone, "TZID")) ?? "";
  const onsets: Array<{ at: number; to: number }> = [];
  let earliest: { at: number; from: number } | null = null;
  for (const observance of componentsOf(vtimezone).filter((c) => c.name === "STANDARD" || c.name === "DAYLIGHT")) {
    const from = parseOffset(textOf(propertyOf(observance, "TZOFFSETFROM")));
    const to = parseOffset(textOf(propertyOf(observance, "TZOFFSETTO")));
    const start = parseUntil(textOf(propertyOf(observance, "DTSTART")) ?? "");
    if (from === null || to === null || !start || start.kind === "date") return null;
    const startWall = start.kind === "floating" ? start.wallMs : start.ms + from * MINUTE_MS;
    const walls = [startWall];
    const rrule = propertyOf(observance, "RRULE");
    if (rrule) {
      const rule = parseRule(rrule.raw);
      if (!rule) return null;
      const tod = ((startWall % DAY_MS) + DAY_MS) % DAY_MS;
      const startDay = Math.floor(startWall / DAY_MS);
      const until = rule.until?.kind === "utc" ? rule.until.ms + from * MINUTE_MS : rule.until?.kind === "floating" ? rule.until.wallMs : rule.until ? rule.until.day * DAY_MS + DAY_MS - 1 : null;
      const { days } = expandDays(rule, startDay, {
        untilDay: until === null ? null : Math.floor((until - tod) / DAY_MS),
        horizonDay: Math.floor(Date.UTC(LAST_YEAR, 0, 1) / DAY_MS),
        maxSteps: 5000,
      });
      walls.push(...days.slice(1).map((d) => d * DAY_MS + tod));
    }
    for (const rdate of propertiesOf(observance, "RDATE")) {
      for (const value of rdate.raw.split(",")) {
        const parsed = parseUntil(value.trim());
        if (parsed?.kind === "floating") walls.push(parsed.wallMs);
      }
    }
    for (const wall of walls) onsets.push({ at: wall - from * MINUTE_MS, to });
    if (!earliest || startWall - from * MINUTE_MS < earliest.at) earliest = { at: startWall - from * MINUTE_MS, from };
  }
  if (!onsets.length || !earliest) return null;
  onsets.sort((a, b) => a.at - b.at);
  const before = earliest.from;
  return {
    id,
    offsetAt(ms) {
      let lo = 0;
      let hi = onsets.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (onsets[mid]!.at <= ms) {
          found = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      return found === -1 ? before : onsets[found]!.to;
    },
  };
}
