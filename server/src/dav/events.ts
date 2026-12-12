// From an iCloud resource (one VCALENDAR) to what the screens see, and back: the instances of a month, the series
// view, the resource of a new event and the edit merged line by line onto the copy just read.
import type { IcloudEventCreateInput, IcloudEventSeries, IcloudEventUpdateInput, IcloudReadOnlyReason, IcloudRepeat } from "@philotes/shared";
import { AppError } from "../lib/errors.js";
import { type ICalComponent, type ICalProperty, componentsOf, makeProperty, paramOf, parseICal, parseICalLenient, propertiesOf, propertyOf, serializeICal, setProperty, textOf, textProperty, isComponent } from "./ical.js";
import { ICLOUD_LIMITS } from "./providers.js";
import { DAY_MS, type Rule, dateText, dayOfDateText, expandDays, parseRule, parseUntil, ruleOf, simpleRepeatOf } from "./recurrence.js";
import { UTC_ZONE, type Zone, buildVtimezone, dayOfInstant, ianaZone, instantToWall, isUtcZone, utcText, wallMinuteText, wallText, wallToInstant, zoneOfVtimezone } from "./zones.js";

export type TimeValue = { kind: "date"; day: number } | { kind: "utc"; ms: number } | { kind: "local"; wall: number; tzid: string | null };

/** Every value of a DATE / DATE-TIME property (EXDATE and RDATE may list several); PERIOD values are left out. */
export function timeValues(property: ICalProperty): TimeValue[] {
  const tzid = paramOf(property, "TZID") ?? null;
  const out: TimeValue[] = [];
  for (const text of property.raw.split(",")) {
    if (text.includes("/")) continue;
    const parsed = parseUntil(text.trim());
    if (!parsed) continue;
    if (parsed.kind === "date") out.push(parsed);
    else if (parsed.kind === "utc") out.push(parsed);
    else out.push({ kind: "local", wall: parsed.wallMs, tzid });
  }
  return out;
}

const firstTime = (property: ICalProperty | undefined) => (property ? (timeValues(property)[0] ?? null) : null);

// A hostile DURATION must not reach `Date`: more than a century is not an event length.
const MAX_DURATION_MS = 36_600 * DAY_MS;

/** `[+-]P[nW][nD][T[nH][nM][nS]]` in milliseconds, or null (also when it is longer than a century). */
export function parseDuration(text: string): number | null {
  const m = /^([+-])?P(?:(\d{1,6})W)?(?:(\d{1,6})D)?(?:T(?:(\d{1,8})H)?(?:(\d{1,9})M)?(?:(\d{1,10})S)?)?$/.exec(text.trim());
  if (!m || text.trim() === "P" || /T$/.test(text.trim())) return null;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map((v) => Number(v ?? 0)) as [number, number, number, number, number];
  const ms = (w * 7 + d) * DAY_MS + ((h * 60 + mi) * 60 + s) * 1000;
  return ms > MAX_DURATION_MS ? null : (m[1] === "-" ? -1 : 1) * ms;
}

// ---- reading ----

export type ParsedResource = {
  name: string;
  etag: string | null;
  size: number;
  /** Null when the text is not a readable VCALENDAR. */
  root: ICalComponent | null;
  /** Something follows the first VCALENDAR: it would be lost by a write, so the resource is never written. */
  trailing: boolean;
};

export function readResource(name: string, etag: string | null, text: string): ParsedResource {
  let root: ICalComponent | null;
  let trailing = false;
  try {
    ({ root, trailing } = parseICalLenient(text));
  } catch {
    root = null;
  }
  return { name, etag, size: Buffer.byteLength(text), root, trailing };
}

const veventsOf = (res: ParsedResource) => (res.root ? componentsOf(res.root, "VEVENT") : []);
const uidOf = (vevent: ICalComponent) => textOf(propertyOf(vevent, "UID"))?.trim() ?? "";

type Resolve = (tzid: string | null) => Zone;

/** TZID → an IANA zone, else the resource's own VTIMEZONE of that TZID, else the account zone; no TZID = floating = the account zone. */
function resolverOf(res: ParsedResource, account: Zone): Resolve {
  const own = new Map((res.root ? componentsOf(res.root, "VTIMEZONE") : []).map((c) => [textOf(propertyOf(c, "TZID")) ?? "", c]));
  const cache = new Map<string, Zone>();
  return (tzid) => {
    if (!tzid) return account;
    const iana = ianaZone(tzid);
    if (iana) return iana;
    let zone = cache.get(tzid);
    if (!zone) {
      const vtimezone = own.get(tzid);
      zone = (vtimezone && zoneOfVtimezone(vtimezone)) || account;
      cache.set(tzid, zone);
    }
    return zone;
  };
}

type Times = { allDay: true; startDay: number; endDay: number } | { allDay: false; start: number; end: number; zone: Zone };

function instantOf(value: TimeValue, resolve: Resolve): number | null {
  if (value.kind === "utc") return value.ms;
  if (value.kind === "local") return wallToInstant(value.wall, resolve(value.tzid));
  return null;
}

/** The times of one VEVENT, or null when they cannot be read (then the VEVENT is skipped). */
function timesOf(vevent: ICalComponent, resolve: Resolve): Times | null {
  const start = firstTime(propertyOf(vevent, "DTSTART"));
  if (!start) return null;
  const endValue = firstTime(propertyOf(vevent, "DTEND"));
  const durationProp = propertyOf(vevent, "DURATION");
  const duration = durationProp ? parseDuration(durationProp.raw) : null;
  // A DURATION that cannot be read is an event that cannot be read, never one without a length.
  if (durationProp && duration === null) return null;
  if (start.kind === "date") {
    let endDay = start.day + 1;
    if (endValue?.kind === "date" && endValue.day > start.day) endDay = endValue.day;
    else if (!endValue && duration !== null && duration >= DAY_MS) endDay = start.day + Math.round(duration / DAY_MS);
    return { allDay: true, startDay: start.day, endDay };
  }
  const zone = start.kind === "utc" ? UTC_ZONE : resolve(start.tzid);
  const startMs = instantOf(start, resolve)!;
  let end = startMs;
  if (endValue) {
    const endMs = instantOf(endValue, resolve);
    if (endMs !== null && endMs >= startMs) end = endMs;
  } else if (duration !== null && duration >= 0) end = startMs + duration;
  return { allDay: false, start: startMs, end, zone };
}

/** An instance's identity in its series: its original start (an instant, or a day when all-day). */
function keyOf(value: TimeValue, allDay: boolean, resolve: Resolve): string | null {
  if (allDay) return value.kind === "date" ? `d${value.day}` : null;
  const ms = instantOf(value, resolve);
  return ms === null ? null : `t${ms}`;
}

const recurrenceIdText = (key: string) => (key.startsWith("d") ? dateText(Number(key.slice(1))) : new Date(Number(key.slice(1))).toISOString());

export type Window = { start: number; end: number; startDay: number; endDay: number };

export type Instance = { source: ICalComponent; times: Times; recurrenceId: string | null; recurring: boolean };

function overlaps(times: Times, w: Window): boolean {
  if (times.allDay) return times.startDay < w.endDay && times.endDay > w.startDay;
  return times.end > times.start ? times.start < w.end && times.end > w.start : times.start >= w.start && times.start < w.end;
}

const cancelled = (vevent: ICalComponent) => textOf(propertyOf(vevent, "STATUS"))?.trim().toUpperCase() === "CANCELLED";

type SeriesResult = { instances: Instance[]; unplaced: Instance | null; skipped: number };

function untilDayOf(rule: Rule, zone: Zone, tod: number): number | null {
  const until = rule.until;
  if (!until) return null;
  if (until.kind === "date") return until.day;
  // A UTC UNTIL is compared in the wall time of the series' zone.
  const wall = until.kind === "utc" ? instantToWall(until.ms, zone) : until.wallMs;
  return Math.floor((wall - tod) / DAY_MS);
}

function expandSeries(master: ICalComponent, overrides: ICalComponent[], w: Window, resolve: Resolve, account: Zone): SeriesResult {
  const times = timesOf(master, resolve);
  if (!times) return { instances: [], unplaced: null, skipped: 1 + overrides.length };
  if (cancelled(master)) return { instances: [], unplaced: null, skipped: 0 };
  const rrules = propertiesOf(master, "RRULE");
  const rdates = propertiesOf(master, "RDATE");
  if (!rrules.length && !rdates.length) {
    return { instances: overlaps(times, w) ? [{ source: master, times, recurrenceId: null, recurring: false }] : [], unplaced: null, skipped: 0 };
  }
  const unplaced: Instance = { source: master, times, recurrenceId: null, recurring: true };
  const rule = rrules.length === 1 ? parseRule(rrules[0]!.raw) : null;
  if (rrules.length > 1 || (rrules.length === 1 && !rule) || propertiesOf(master, "EXRULE").length) return { instances: [], unplaced, skipped: 0 };

  const excluded = new Set(propertiesOf(master, "EXDATE").flatMap((p) => timeValues(p).flatMap((v) => keyOf(v, times.allDay, resolve) ?? [])));
  const moved = new Map<string, ICalComponent>();
  for (const override of overrides) {
    const id = firstTime(propertyOf(override, "RECURRENCE-ID"));
    const key = id && keyOf(id, times.allDay, resolve);
    if (key) moved.set(key, override);
  }

  // Generated instances: [key, times].
  const generated: Array<[string, Times]> = [];
  if (times.allDay) {
    const length = times.endDay - times.startDay;
    if (rule) {
      const { days, cut } = expandDays(rule, times.startDay, {
        untilDay: untilDayOf(rule, account, 0),
        horizonDay: w.endDay + 1,
        skipToDay: w.startDay - length - 1,
        maxSteps: ICLOUD_LIMITS.seriesIterationsMax,
      });
      if (cut) return { instances: [], unplaced, skipped: 0 };
      for (const d of days) generated.push([`d${d}`, { allDay: true, startDay: d, endDay: d + length }]);
    } else {
      generated.push([`d${times.startDay}`, times]);
    }
    for (const value of rdates.flatMap(timeValues)) {
      if (value.kind === "date") generated.push([`d${value.day}`, { allDay: true, startDay: value.day, endDay: value.day + length }]);
    }
  } else {
    const duration = times.end - times.start;
    const startWall = instantToWall(times.start, times.zone);
    const tod = ((startWall % DAY_MS) + DAY_MS) % DAY_MS;
    if (rule) {
      const { days, cut } = expandDays(rule, Math.floor(startWall / DAY_MS), {
        untilDay: untilDayOf(rule, times.zone, tod),
        horizonDay: Math.floor(instantToWall(w.end, times.zone) / DAY_MS) + 1,
        skipToDay: Math.floor(instantToWall(w.start - duration, times.zone) / DAY_MS) - 1,
        maxSteps: ICLOUD_LIMITS.seriesIterationsMax,
      });
      if (cut) return { instances: [], unplaced, skipped: 0 };
      for (const d of days) {
        const start = wallToInstant(d * DAY_MS + tod, times.zone);
        generated.push([`t${start}`, { allDay: false, start, end: start + duration, zone: times.zone }]);
      }
    } else {
      generated.push([`t${times.start}`, times]);
    }
    for (const value of rdates.flatMap(timeValues)) {
      const start = instantOf(value, resolve);
      if (start !== null) generated.push([`t${start}`, { allDay: false, start, end: start + duration, zone: times.zone }]);
    }
  }

  const instances: Instance[] = [];
  const seen = new Set<string>();
  for (const [key, t] of generated) {
    if (seen.has(key) || excluded.has(key) || moved.has(key)) continue;
    seen.add(key);
    if (overlaps(t, w)) instances.push({ source: master, times: t, recurrenceId: recurrenceIdText(key), recurring: true });
  }
  let skipped = 0;
  // An override is shown where it now lies, even when its original start is outside the window.
  for (const [key, override] of moved) {
    if (cancelled(override)) continue;
    const t = timesOf(override, resolve);
    if (!t) skipped++;
    else if (overlaps(t, w)) instances.push({ source: override, times: t, recurrenceId: recurrenceIdText(key), recurring: true });
  }
  if (instances.length > ICLOUD_LIMITS.seriesInstancesMax) return { instances: [], unplaced, skipped };
  return { instances, unplaced: null, skipped };
}

type Grouped = Map<string, { master: ICalComponent | null; overrides: ICalComponent[] }>;

function groupByUid(res: ParsedResource): Grouped {
  const groups: Grouped = new Map();
  let loose = 0;
  for (const vevent of veventsOf(res)) {
    const uid = uidOf(vevent);
    const override = !!propertyOf(vevent, "RECURRENCE-ID");
    // No UID, or a second master of the same UID: each is its own event (shown, never written), not merged into one.
    const key = !uid || (!override && groups.get(uid)?.master) ? `\0${loose++}` : uid;
    const group = groups.get(key) ?? { master: null, overrides: [] };
    groups.set(key, group);
    if (override) group.overrides.push(vevent);
    else group.master = vevent;
  }
  return groups;
}

/** Every instance of the resource that touches the window; series Philotes cannot place go to `unplaced`. */
export function resourceInstances(res: ParsedResource, w: Window, account: Zone): { instances: Instance[]; unplaced: Instance[]; skipped: number } {
  const resolve = resolverOf(res, account);
  const out = { instances: [] as Instance[], unplaced: [] as Instance[], skipped: 0 };
  for (const { master, overrides } of groupByUid(res).values()) {
    if (!master) {
      // Occurrences without their series: shown where they lie, never editable.
      for (const override of overrides) {
        const t = timesOf(override, resolve);
        const id = firstTime(propertyOf(override, "RECURRENCE-ID"));
        const key = id && keyOf(id, t?.allDay ?? false, resolve);
        if (!t) out.skipped++;
        else if (!cancelled(override) && overlaps(t, w)) out.instances.push({ source: override, times: t, recurrenceId: key ? recurrenceIdText(key) : null, recurring: true });
      }
      continue;
    }
    const result = expandSeries(master, overrides, w, resolve, account);
    out.instances.push(...result.instances);
    if (result.unplaced) out.unplaced.push(result.unplaced);
    out.skipped += result.skipped;
  }
  return out;
}

/** The inclusive days an instance touches in the account zone; a timed event ending at 00:00 does not touch that day. */
export function daysOf(times: Times, account: Zone): { firstDate: string; lastDate: string } {
  if (times.allDay) return { firstDate: dateText(times.startDay), lastDate: dateText(times.endDay - 1) };
  const first = dayOfInstant(times.start, account);
  return { firstDate: dateText(first), lastDate: dateText(times.end > times.start ? dayOfInstant(times.end - 1, account) : first) };
}

export function instanceFields(instance: Instance, account: Zone) {
  const t = instance.times;
  const location = textOf(propertyOf(instance.source, "LOCATION"))?.trim();
  return {
    title: textOf(propertyOf(instance.source, "SUMMARY"))?.trim() ?? "",
    location: location || null,
    allDay: t.allDay,
    start: t.allDay ? null : new Date(t.start).toISOString(),
    end: t.allDay ? null : new Date(t.end).toISOString(),
    startDate: t.allDay ? dateText(t.startDay) : null,
    endDate: t.allDay ? dateText(t.endDay) : null,
    ...daysOf(t, account),
    recurring: instance.recurring,
    recurrenceId: instance.recurrenceId,
  };
}

// ---- guards ----

/** Why Philotes will not write this resource, or null. */
export function readOnlyReason(res: ParsedResource, calendarReadOnly: boolean): IcloudReadOnlyReason | null {
  if (calendarReadOnly) return "calendar_read_only";
  const vevents = veventsOf(res);
  // iCloud schedules on the server: a write to an event with attendees would notify other people.
  if (vevents.some((v) => propertyOf(v, "ORGANIZER") || propertyOf(v, "ATTENDEE"))) return "invitation";
  if (!res.root || res.trailing || !res.etag || res.size > ICLOUD_LIMITS.eventMaxBytes || vevents.length === 0) return "unsupported";
  if (!singleUid(res)) return "unsupported";
  if ([...groupByUid(res).values()].some((g) => !g.master)) return "unsupported";
  const resolve = resolverOf(res, UTC_ZONE);
  if (vevents.some((v) => !timesOf(v, resolve))) return "unsupported";
  return null;
}

/** The resource is one event (DELETE takes the whole file): one VCALENDAR, one UID that every VEVENT has, one master. */
export const singleUid = (res: ParsedResource) => !res.trailing && veventsOf(res).every((v) => uidOf(v)) && groupByUid(res).size === 1;

export const isInvitation = (res: ParsedResource) => veventsOf(res).some((v) => propertyOf(v, "ORGANIZER") || propertyOf(v, "ATTENDEE"));

// ---- the series view ----

type SeriesBody = Omit<IcloudEventSeries, "calendarId" | "resource" | "editable" | "readOnlyReason">;

function masterOf(res: ParsedResource): { master: ICalComponent; overrides: ICalComponent[] } | null {
  const first = groupByUid(res).values().next().value;
  if (!first) return null;
  return { master: first.master ?? first.overrides[0]!, overrides: first.master ? first.overrides : [] };
}

/** The master's times as the dialog shows them: wall times (or dates) in the account zone. */
function wallTimesOf(times: Times, account: Zone): Pick<SeriesBody, "allDay" | "start" | "end" | "startDate" | "endDate"> {
  if (times.allDay) return { allDay: true, start: null, end: null, startDate: dateText(times.startDay), endDate: dateText(times.endDay) };
  return {
    allDay: false,
    start: wallMinuteText(instantToWall(times.start, account)),
    end: wallMinuteText(instantToWall(times.end, account)),
    startDate: null,
    endDate: null,
  };
}

function repeatOf(master: ICalComponent, times: Times, account: Zone): { repeat: IcloudRepeat | null; repeatCustom: boolean } {
  const rrules = propertiesOf(master, "RRULE");
  if (!rrules.length) return { repeat: null, repeatCustom: false };
  const rule = rrules.length === 1 && !propertiesOf(master, "EXRULE").length ? parseRule(rrules[0]!.raw) : null;
  if (!rule) return { repeat: null, repeatCustom: true };
  const startDay = times.allDay ? times.startDay : dayOfInstant(times.start, account);
  const repeat = simpleRepeatOf(rule, startDay, (until) =>
    dateText(until.kind === "date" ? until.day : until.kind === "utc" ? dayOfInstant(until.ms, account) : Math.floor(until.wallMs / DAY_MS)),
  );
  return { repeat, repeatCustom: repeat === null };
}

export function seriesView(res: ParsedResource, account: Zone): SeriesBody | null {
  const found = masterOf(res);
  if (!found) return null;
  const { master, overrides } = found;
  const resolve = resolverOf(res, account);
  const times = timesOf(master, resolve);
  if (!times) return null;
  const location = textOf(propertyOf(master, "LOCATION"))?.trim();
  const notes = textOf(propertyOf(master, "DESCRIPTION"))?.trim();
  return {
    etag: res.etag,
    uid: uidOf(master),
    title: textOf(propertyOf(master, "SUMMARY"))?.trim() ?? "",
    location: location || null,
    notes: notes || null,
    ...wallTimesOf(times, account),
    ...repeatOf(master, times, account),
    hasExceptions: overrides.length > 0 || propertiesOf(master, "EXDATE").length > 0 || propertiesOf(master, "RDATE").length > 0,
  };
}

// ---- writing ----

type InputTimes = { allDay: false; start: string; end: string } | { allDay: true; startDate: string; endDate: string };

const wallOfInput = (text: string) => Date.parse(`${text}:00Z`);
const compactDate = (date: string) => date.replace(/-/g, "");

/** DTSTART/DTEND as a create writes them: dates; `Z` in a UTC account; else the account's TZID (with a VTIMEZONE). */
function timeProperties(times: InputTimes, zoneId: string): { start: ICalProperty; end: ICalProperty; tzid: string | null } {
  if (times.allDay) {
    return {
      start: makeProperty("DTSTART", compactDate(times.startDate), [["VALUE", "DATE"]]),
      end: makeProperty("DTEND", compactDate(times.endDate), [["VALUE", "DATE"]]),
      tzid: null,
    };
  }
  if (isUtcZone(zoneId)) {
    return { start: makeProperty("DTSTART", utcText(wallOfInput(times.start))), end: makeProperty("DTEND", utcText(wallOfInput(times.end))), tzid: null };
  }
  return {
    start: makeProperty("DTSTART", wallText(wallOfInput(times.start)), [["TZID", zoneId]]),
    end: makeProperty("DTEND", wallText(wallOfInput(times.end)), [["TZID", zoneId]]),
    tzid: zoneId,
  };
}

const startDayOf = (times: InputTimes) => dayOfDateText(times.allDay ? times.startDate : times.start.slice(0, 10));

/** UNTIL for the simple form: a date for all-day events, else 23:59:59 of that day in the account zone, in UTC. */
function ruleText(repeat: IcloudRepeat, times: InputTimes, zone: Zone): string {
  let until: string | null = null;
  if (repeat.ends.type === "until") {
    until = times.allDay ? compactDate(repeat.ends.date) : utcText(wallToInstant(dayOfDateText(repeat.ends.date) * DAY_MS + DAY_MS - 1000, zone));
  }
  return ruleOf(repeat, startDayOf(times), until);
}

const yearOf = (times: InputTimes, which: "start" | "end") => Number((times.allDay ? (which === "start" ? times.startDate : times.endDate) : times[which]).slice(0, 4));

function vtimezoneFor(zoneId: string, times: InputTimes, now: number): ICalComponent {
  const lines = buildVtimezone(zoneId, yearOf(times, "start") - 1, Math.max(new Date(now).getUTCFullYear(), yearOf(times, "end")));
  return parseICal(["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n")).items.find(isComponent)!;
}

const zoneOrUtc = (zoneId: string) => ianaZone(zoneId) ?? UTC_ZONE;

/** The resource of a new event. */
export function buildEvent(input: IcloudEventCreateInput, zoneId: string, now: number): string {
  const stamp = utcText(now);
  const { start, end, tzid } = timeProperties(input, zoneId);
  const vevent: ICalComponent = {
    name: "VEVENT",
    items: [
      textProperty("UID", input.uid),
      makeProperty("DTSTAMP", stamp),
      makeProperty("CREATED", stamp),
      makeProperty("LAST-MODIFIED", stamp),
      makeProperty("SEQUENCE", "0"),
      textProperty("SUMMARY", input.title),
      ...(input.location ? [textProperty("LOCATION", input.location)] : []),
      ...(input.notes ? [textProperty("DESCRIPTION", input.notes)] : []),
      start,
      end,
      ...(input.repeat ? [makeProperty("RRULE", ruleText(input.repeat, input, zoneOrUtc(zoneId)))] : []),
    ],
  };
  const root: ICalComponent = {
    name: "VCALENDAR",
    items: [makeProperty("VERSION", "2.0"), makeProperty("PRODID", "-//Philotes//Philotes//EN"), makeProperty("CALSCALE", "GREGORIAN"), ...(tzid ? [vtimezoneFor(tzid, input, now)] : []), vevent],
  };
  return serializeICal(root);
}

export const seriesHasExceptions = () =>
  new AppError(409, "ICLOUD_SERIES_HAS_EXCEPTIONS", "Some occurrences were changed on another device: change the time or repetition there");

const sameTimes = (a: InputTimes, b: Pick<SeriesBody, "allDay" | "start" | "end" | "startDate" | "endDate">) =>
  a.allDay ? b.allDay && a.startDate === b.startDate && a.endDate === b.endDate : !b.allDay && a.start === b.start && a.end === b.end;

/**
 * The edit, merged onto the resource just read: only SUMMARY, LOCATION, DESCRIPTION, the times (when changed), RRULE
 * (when given), SEQUENCE, DTSTAMP and LAST-MODIFIED change. Every other line stays as its own logical line.
 */
export function mergeEdit(res: ParsedResource, input: IcloudEventUpdateInput, account: Zone, now: number): string {
  const view = seriesView(res, account);
  const found = masterOf(res);
  if (!view || !found || !res.root) throw new Error("mergeEdit needs a readable series");
  const { master } = found;
  const timesChanged = !sameTimes(input, view);
  const repeatChanged = input.repeat !== undefined;
  if (view.hasExceptions && (timesChanged || repeatChanged)) throw seriesHasExceptions();

  // The form sends what the owner saw (trimmed, one kind of line break): the same text is no edit at all.
  const plain = (text: string | null | undefined) => (text ?? "").replace(/\r\n?/g, "\n").trim();
  const setText = (name: string, value: string | null | undefined, companion?: string) => {
    // Absent = keep; null or empty = remove.
    if (value === undefined) return;
    const current = plain(textOf(propertyOf(master, name)));
    const next = plain(value);
    if (current === next) return;
    setProperty(master, name, next ? textProperty(name, next) : null);
    // They would contradict the new text.
    if (companion) setProperty(master, companion, null);
  };
  setText("SUMMARY", input.title);
  setText("LOCATION", input.location, "X-APPLE-STRUCTURED-LOCATION");
  setText("DESCRIPTION", input.notes, "X-ALT-DESC");

  if (timesChanged) {
    const { start, end, tzid } = timeProperties(input, account.id);
    setProperty(master, "DTSTART", start);
    setProperty(master, "DTEND", end);
    setProperty(master, "DURATION", null);
    const zones = componentsOf(res.root, "VTIMEZONE").map((c) => textOf(propertyOf(c, "TZID")));
    if (tzid && !zones.includes(tzid)) {
      const firstEvent = res.root.items.findIndex((i) => isComponent(i) && i.name === "VEVENT");
      res.root.items.splice(firstEvent === -1 ? res.root.items.length : firstEvent, 0, vtimezoneFor(tzid, input, now));
    }
  }
  if (repeatChanged) {
    setProperty(master, "RRULE", input.repeat ? makeProperty("RRULE", ruleText(input.repeat, input, account)) : null);
  } else if (timesChanged && input.allDay !== view.allDay && view.repeat) {
    // UNTIL must have DTSTART's value type: a simple rule is written again for the new type.
    setProperty(master, "RRULE", makeProperty("RRULE", ruleText(view.repeat, input, account)));
  }

  const sequence = Number.parseInt(propertyOf(master, "SEQUENCE")?.raw ?? "0", 10);
  setProperty(master, "SEQUENCE", makeProperty("SEQUENCE", String((Number.isFinite(sequence) && sequence > 0 ? sequence : 0) + 1)));
  setProperty(master, "DTSTAMP", makeProperty("DTSTAMP", utcText(now)));
  setProperty(master, "LAST-MODIFIED", makeProperty("LAST-MODIFIED", utcText(now)));
  return serializeICal(res.root);
}
