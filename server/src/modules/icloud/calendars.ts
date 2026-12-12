// The owner's calendars: listed live from iCloud (memo of 5 minutes per account), stored only as his choices
// (shown, default). A stored row goes away only after a complete listing: what did not arrive never erases a choice.
import { type IcloudCalendar, type IcloudCalendarList, type IcloudCalendarUpdateInput, type IcloudPartFailure, icloudPartErrorCodes } from "@philotes/shared";
import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import { icloudAccounts, icloudCalendars } from "../../db/schema.js";
import { type CalendarListing, listCalendars } from "../../dav/caldav.js";
import { ICLOUD_LIMITS } from "../../dav/providers.js";
import { accountAuthError, type DavRuntime, type IcloudAccountRow, providerUnavailable } from "../../dav/runtime.js";
import { AppError, isUniqueViolation, notFound } from "../../lib/errors.js";

type CalendarRow = typeof icloudCalendars.$inferSelect;

export const toCalendar = (row: CalendarRow): IcloudCalendar => ({
  id: row.id,
  accountId: row.accountId,
  name: row.name,
  color: row.color,
  readOnly: row.readOnly,
  shown: row.shown,
  isDefault: row.isDefault,
});

/** A failure of one account or calendar inside a list answer. */
export function partFailure(error: unknown, accountId: string, calendarId: string | null): IcloudPartFailure {
  if (!(error instanceof AppError)) throw error;
  const code = (icloudPartErrorCodes as readonly string[]).includes(error.code) ? (error.code as IcloudPartFailure["code"]) : "ICLOUD_UNAVAILABLE";
  const failure = (error.details?.code as IcloudPartFailure["failure"] | undefined) ?? null;
  return { accountId, calendarId, code, failure };
}

/** If no calendar is the default, the first writable one (accounts by creation, then position) becomes it. */
export async function ensureDefault(dav: DavRuntime): Promise<void> {
  const [current] = await dav.db.select({ id: icloudCalendars.id }).from(icloudCalendars).where(eq(icloudCalendars.isDefault, true));
  if (current) return;
  const [first] = await dav.db
    .select({ id: icloudCalendars.id })
    .from(icloudCalendars)
    .innerJoin(icloudAccounts, eq(icloudAccounts.id, icloudCalendars.accountId))
    .where(eq(icloudCalendars.readOnly, false))
    .orderBy(asc(icloudAccounts.createdAt), asc(icloudCalendars.position))
    .limit(1);
  if (!first) return;
  try {
    await dav.db.update(icloudCalendars).set({ isDefault: true }).where(eq(icloudCalendars.id, first.id));
  } catch (error) {
    // Another request chose one at the same moment: one default is all the index allows, and all we need.
    if (!isUniqueViolation(error, "icloud_calendars_default_key")) throw error;
  }
}

/** Writes a listing: rows upserted by URL, stale rows deleted only when the listing is complete. */
export async function storeCalendars(dav: DavRuntime, accountId: string, listing: CalendarListing): Promise<void> {
  await dav.db.transaction(async (tx) => {
    for (const [position, calendar] of listing.calendars.entries()) {
      await tx
        .insert(icloudCalendars)
        .values({ accountId, url: calendar.url, name: calendar.name, color: calendar.color, readOnly: calendar.readOnly, position })
        .onConflictDoUpdate({
          target: [icloudCalendars.accountId, icloudCalendars.url],
          // A default that became read-only loses the mark.
          set: { name: calendar.name, color: calendar.color, readOnly: calendar.readOnly, position, isDefault: sql`${icloudCalendars.isDefault} and not excluded.read_only` },
        });
    }
    if (listing.complete) {
      const urls = listing.calendars.map((c) => c.url);
      await tx
        .delete(icloudCalendars)
        .where(urls.length ? and(eq(icloudCalendars.accountId, accountId), notInArray(icloudCalendars.url, urls)) : eq(icloudCalendars.accountId, accountId));
    }
  });
  await ensureDefault(dav);
  dav.calendarsListedAt.set(accountId, dav.now());
}

/** Refreshes one account's calendars from iCloud unless they were listed in the last 5 minutes. */
async function refresh(dav: DavRuntime, row: IcloudAccountRow): Promise<void> {
  if (row.status === "auth_error") throw accountAuthError(row.lastErrorCode ?? undefined);
  if (!dav.endpoints(row.provider)) throw providerUnavailable();
  const listedAt = dav.calendarsListedAt.get(row.id);
  if (listedAt !== undefined && dav.now() - listedAt < ICLOUD_LIMITS.calendarsMemoMs) return;
  const opened = await dav.open(row);
  const listing = await dav.run(opened, () => dav.withHome(opened, "caldav", (home) => listCalendars(opened.ctx, home)));
  await storeCalendars(dav, row.id, listing);
}

export async function listAllCalendars(dav: DavRuntime): Promise<IcloudCalendarList> {
  const accounts = await dav.db.select().from(icloudAccounts).orderBy(asc(icloudAccounts.createdAt), asc(icloudAccounts.id));
  const failures: IcloudPartFailure[] = [];
  for (const row of accounts) {
    try {
      await refresh(dav, row);
    } catch (error) {
      // An account that cannot be reached keeps its stored rows.
      failures.push(partFailure(error, row.id, null));
    }
  }
  const rows = await dav.db
    .select({ calendar: icloudCalendars })
    .from(icloudCalendars)
    .innerJoin(icloudAccounts, eq(icloudAccounts.id, icloudCalendars.accountId))
    .orderBy(asc(icloudAccounts.createdAt), asc(icloudAccounts.id), asc(icloudCalendars.position), asc(icloudCalendars.id));
  return { items: rows.map((r) => toCalendar(r.calendar)), failures };
}

export async function calendarRow(dav: DavRuntime, id: string): Promise<CalendarRow> {
  const [row] = await dav.db.select().from(icloudCalendars).where(eq(icloudCalendars.id, id));
  if (!row) throw notFound("Calendar");
  return row;
}

export const calendarReadOnly = () => new AppError(409, "ICLOUD_CALENDAR_READ_ONLY", "This calendar cannot be written");

export async function updateCalendar(dav: DavRuntime, id: string, input: IcloudCalendarUpdateInput): Promise<IcloudCalendar> {
  return dav.db.transaction(async (tx) => {
    const [row] = await tx.select().from(icloudCalendars).where(eq(icloudCalendars.id, id)).for("update");
    if (!row) throw notFound("Calendar");
    if (input.isDefault && row.readOnly) throw calendarReadOnly();
    if (input.isDefault && !row.isDefault) await tx.update(icloudCalendars).set({ isDefault: false }).where(eq(icloudCalendars.isDefault, true));
    const [updated] = await tx
      .update(icloudCalendars)
      .set({ ...(input.shown !== undefined ? { shown: input.shown } : {}), ...(input.isDefault ? { isDefault: true } : {}) })
      .where(eq(icloudCalendars.id, id))
      .returning();
    return toCalendar(updated!);
  });
}
