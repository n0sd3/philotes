// iCloud events, live: the month view, the series of one event, and create, edit and delete guarded by etags.
// No event is stored; a short memo per calendar and month spares repeated reads.
import type {
  IcloudEvent,
  IcloudEventCreateInput,
  IcloudEventDeleteParams,
  IcloudEventList,
  IcloudEventRef,
  IcloudEventSeries,
  IcloudEventUpdateInput,
  IcloudPartFailure,
  IcloudReadOnlyReason,
} from "@philotes/shared";
import { asc, eq } from "drizzle-orm";
import { icloudAccounts, icloudCalendars } from "../../db/schema.js";
import { getResource, putResource, deleteResource, queryEvents } from "../../dav/caldav.js";
import { type Instance, type ParsedResource, instanceFields, isInvitation, mergeEdit, readOnlyReason, readResource, resourceInstances, seriesView, singleUid, buildEvent, type Window } from "../../dav/events.js";
import { DavError, type DavContext } from "../../dav/http.js";
import { parseICal, propertiesOf, componentsOf, textOf } from "../../dav/ical.js";
import { insideCollection, resourceIdOf, resourceNameOf, resourceUrl } from "../../dav/paths.js";
import { ICLOUD_LIMITS } from "../../dav/providers.js";
import { DAY_MS, dayOf } from "../../dav/recurrence.js";
import { type DavRuntime, type OpenedAccount, type RequestOutcome, accountAuthError, newOutcome, icloudNotFound, providerUnavailable, toAppError } from "../../dav/runtime.js";
import { UTC_ZONE, type Zone, ianaZone, wallToInstant } from "../../dav/zones.js";
import { AppError, notFound } from "../../lib/errors.js";
import { accountTimeZone } from "../dates/service.js";
import { calendarReadOnly, calendarRow, partFailure } from "./calendars.js";

const accountZone = async (dav: DavRuntime): Promise<Zone> => ianaZone(await accountTimeZone(dav.db)) ?? UTC_ZONE;

/** The month in the account zone: [first day 00:00, first day of the next month 00:00). */
export function monthWindow(month: string, zone: Zone): Window {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const startDay = dayOf(year, m, 1);
  const endDay = dayOf(m === 12 ? year + 1 : year, m === 12 ? 1 : m + 1, 1);
  return { start: wallToInstant(startDay * DAY_MS, zone), end: wallToInstant(endDay * DAY_MS, zone), startDay, endDay };
}

async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  }));
}

// So floating and all-day events are never missed by the server's filter; the exact cut is made here.
const MARGIN_MS = 2 * DAY_MS;

type CalendarRow = typeof icloudCalendars.$inferSelect;

async function readMonth(dav: DavRuntime, opened: OpenedAccount, calendar: CalendarRow, month: string, w: Window, outcome: RequestOutcome): Promise<ParsedResource[]> {
  const memo = dav.memoEvents(calendar.url, month);
  if (memo) return memo;
  const query = async (ctx: DavContext) => {
    try {
      return await queryEvents(ctx, calendar.url, w.start - MARGIN_MS, w.end + MARGIN_MS);
    } catch (error) {
      if (error instanceof DavError && error.status === 404) {
        dav.calendarsListedAt.delete(opened.row.id);
        throw icloudNotFound("calendar");
      }
      throw error;
    }
  };
  const resources = await dav.run(opened, query, outcome);
  const parsed = resources.map((r) => readResource(r.name, r.etag, r.data));
  dav.rememberEvents(opened.row.id, calendar.url, month, parsed);
  return parsed;
}

function toEvent(calendar: CalendarRow, res: ParsedResource, instance: Instance, editable: boolean, zone: Zone): IcloudEvent {
  const resource = resourceIdOf(res.name);
  const fields = instanceFields(instance, zone);
  return { key: `${calendar.id}/${resource}/${fields.recurrenceId ?? ""}`, calendarId: calendar.id, resource, editable, ...fields };
}

const byDay = (a: IcloudEvent, b: IcloudEvent) =>
  a.firstDate.localeCompare(b.firstDate) || Number(b.allDay) - Number(a.allDay) || (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title);

export async function monthEvents(dav: DavRuntime, month: string): Promise<IcloudEventList> {
  const rows = await dav.db
    .select({ calendar: icloudCalendars, account: icloudAccounts })
    .from(icloudCalendars)
    .innerJoin(icloudAccounts, eq(icloudAccounts.id, icloudCalendars.accountId))
    .where(eq(icloudCalendars.shown, true))
    .orderBy(asc(icloudAccounts.createdAt), asc(icloudCalendars.position));
  const result: IcloudEventList = { month, items: [], unplaced: [], failures: [] };
  if (!rows.length) return result;
  const zone = await accountZone(dav);
  const w = monthWindow(month, zone);

  const accounts = new Map<string, { account: (typeof rows)[number]["account"]; calendars: CalendarRow[] }>();
  for (const { calendar, account } of rows) {
    const entry = accounts.get(account.id) ?? { account, calendars: [] };
    accounts.set(account.id, entry);
    entry.calendars.push(calendar);
  }
  const jobs: Array<{ opened: OpenedAccount; calendar: CalendarRow }> = [];
  for (const { account, calendars } of accounts.values()) {
    try {
      const opened = await dav.open(account);
      jobs.push(...calendars.map((calendar) => ({ opened, calendar })));
    } catch (error) {
      result.failures.push(partFailure(error, account.id, null));
    }
  }

  const failures: IcloudPartFailure[] = [];
  // The calendars of one account are read in parallel: their 401s count once toward the gate, after all have ended.
  const outcome = newOutcome();
  await pool(jobs, ICLOUD_LIMITS.parallelCalendars, async ({ opened, calendar }) => {
    try {
      const resources = await readMonth(dav, opened, calendar, month, w, outcome);
      const items: IcloudEvent[] = [];
      const unplaced: IcloudEvent[] = [];
      for (const res of resources) {
        const editable = readOnlyReason(res, calendar.readOnly) === null;
        const found = resourceInstances(res, w, zone);
        items.push(...found.instances.map((i) => toEvent(calendar, res, i, editable, zone)));
        unplaced.push(...found.unplaced.map((i) => toEvent(calendar, res, i, editable, zone)));
        if (found.skipped) dav.log.info({ calendarId: calendar.id, skipped: found.skipped }, "icloud: events skipped");
      }
      if (items.length > ICLOUD_LIMITS.instancesMax) throw new AppError(413, "ICLOUD_TOO_LARGE", "Too many events");
      result.items.push(...items);
      result.unplaced.push(...unplaced);
    } catch (error) {
      failures.push(partFailure(error, opened.row.id, calendar.id));
    }
  });
  const marked = await dav.settle(outcome, [...new Map(jobs.map((j) => [j.opened.row.id, j.opened])).values()]);
  result.failures.push(...failures.map((f) => (marked.has(f.accountId) ? { ...f, code: "ICLOUD_AUTH_FAILED" as const, failure: null } : f)));
  // Keys stay unique even when one resource holds two events of the same moment.
  const seen = new Map<string, number>();
  for (const item of [...result.items, ...result.unplaced]) {
    const n = seen.get(item.key) ?? 0;
    seen.set(item.key, n + 1);
    if (n) item.key = `${item.key}#${n}`;
  }
  result.items.sort(byDay);
  result.unplaced.sort(byDay);
  return result;
}

// ---- one event ----

type Target = { calendar: CalendarRow; name: string; url: string; opened: OpenedAccount };

async function target(dav: DavRuntime, calendarId: string, resource: string, write: boolean): Promise<Target> {
  const name = resourceNameOf(resource);
  if (!name) throw notFound("Event");
  const calendar = await calendarRow(dav, calendarId);
  if (write && calendar.readOnly) throw calendarReadOnly();
  const url = resourceUrl(calendar.url, name);
  if (!insideCollection(calendar.url, url)) throw notFound("Event");
  const [account] = await dav.db.select().from(icloudAccounts).where(eq(icloudAccounts.id, calendar.accountId));
  if (!account) throw notFound("Calendar");
  if (account.status === "auth_error") throw accountAuthError(account.lastErrorCode ?? undefined);
  if (!dav.endpoints(account.provider)) throw providerUnavailable();
  return { calendar, name, url, opened: await dav.open(account) };
}

const eventChanged = () => new AppError(409, "ICLOUD_EVENT_CHANGED", "The event changed in iCloud meanwhile");
const eventReadOnly = (reason: IcloudReadOnlyReason) => new AppError(409, "ICLOUD_EVENT_READ_ONLY", "Philotes cannot change this event", { reason });
const refused = (status: number) => new AppError(502, "ICLOUD_REFUSED", "iCloud refused the change", { status });
const REFUSALS = new Set([403, 409, 415, 507]);
const answerOf = (status: number) => (REFUSALS.has(status) ? refused(status) : toAppError(new DavError("PROTOCOL", status)));

const ref = (t: Target, etag: string | null): IcloudEventRef => ({ calendarId: t.calendar.id, resource: resourceIdOf(t.name), etag });

export async function getSeries(dav: DavRuntime, calendarId: string, resource: string): Promise<IcloudEventSeries> {
  const t = await target(dav, calendarId, resource, false);
  const got = await dav.run(t.opened, (ctx) => getResource(ctx, t.url));
  if (!got) throw icloudNotFound("event");
  const res = readResource(t.name, got.etag, got.data);
  const view = seriesView(res, await accountZone(dav));
  if (!view) throw toAppError(new DavError("PROTOCOL", null));
  const reason = readOnlyReason(res, t.calendar.readOnly);
  return { calendarId: t.calendar.id, resource: resourceIdOf(t.name), ...view, editable: reason === null, readOnlyReason: reason };
}

const holdsUid = (data: string, uid: string) => {
  try {
    return componentsOf(parseICal(data), "VEVENT").some((v) => propertiesOf(v, "UID").some((p) => textOf(p)?.trim() === uid));
  } catch {
    return false;
  }
};

/** `created` false: this uid was already there, an earlier create whose answer was lost. */
export async function createEvent(dav: DavRuntime, calendarId: string, input: IcloudEventCreateInput): Promise<{ ref: IcloudEventRef; created: boolean }> {
  const name = `${input.uid}.ics`;
  const t = await target(dav, calendarId, resourceIdOf(name), true);
  const data = buildEvent(input, (await accountZone(dav)).id, dav.now());
  try {
    return await dav.run(t.opened, async (ctx) => {
      const put = await putResource(ctx, t.url, data, { ifNoneMatch: true });
      if (put.status >= 200 && put.status < 300) return { ref: ref(t, put.etag), created: true };
      if (put.status !== 412) throw answerOf(put.status);
      const existing = await getResource(ctx, t.url);
      if (existing && holdsUid(existing.data, input.uid)) return { ref: ref(t, existing.etag), created: false };
      // Something else sits at this name: it is never overwritten.
      throw refused(412);
    });
  } finally {
    dav.forgetCalendar(t.calendar.url);
  }
}

export async function updateEvent(dav: DavRuntime, calendarId: string, resource: string, input: IcloudEventUpdateInput): Promise<IcloudEventRef> {
  const t = await target(dav, calendarId, resource, true);
  const zone = await accountZone(dav);
  try {
    return await dav.run(t.opened, async (ctx) => {
      const got = await getResource(ctx, t.url);
      if (!got) throw icloudNotFound("event");
      const res = readResource(t.name, got.etag, got.data);
      const reason = readOnlyReason(res, false);
      if (reason) throw eventReadOnly(reason);
      // The etag the owner saw: anything else means he would overwrite a change he never saw.
      if (got.etag !== input.etag) throw eventChanged();
      const put = await putResource(ctx, t.url, mergeEdit(res, input, zone, dav.now()), { ifMatch: got.etag });
      if (put.status === 412) throw eventChanged();
      if (put.status === 404) throw icloudNotFound("event");
      if (put.status < 200 || put.status >= 300) throw answerOf(put.status);
      return ref(t, put.etag);
    });
  } finally {
    dav.forgetCalendar(t.calendar.url);
  }
}

export async function deleteEvent(dav: DavRuntime, calendarId: string, resource: string, params: IcloudEventDeleteParams): Promise<void> {
  const t = await target(dav, calendarId, resource, true);
  try {
    await dav.run(t.opened, async (ctx) => {
      const got = await getResource(ctx, t.url);
      if (!got) return;
      const res = readResource(t.name, got.etag, got.data);
      // DELETE takes the whole file: never a resource holding another event too.
      if (!res.root || !singleUid(res)) throw eventReadOnly("unsupported");
      if (isInvitation(res)) throw eventReadOnly("invitation");
      if (!got.etag || got.etag !== params.etag) throw eventChanged();
      const status = await deleteResource(ctx, t.url, got.etag);
      if (status === 412) throw eventChanged();
      if (status !== 404 && (status < 200 || status >= 300)) throw answerOf(status);
    });
  } finally {
    dav.forgetCalendar(t.calendar.url);
  }
}

