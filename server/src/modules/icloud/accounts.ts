// iCloud accounts: add (after testing CalDAV and CardDAV), new password, test, remove. Only the account and the
// owner's calendar choices are rows; the password is sealed and never returned.
import type { IcloudAccount, IcloudAccountCreateInput, IcloudAccountList, IcloudAccountPasswordInput, IcloudLoginTest, IcloudProbe } from "@philotes/shared";
import { asc, eq } from "drizzle-orm";
import { icloudAccounts } from "../../db/schema.js";
import { listCalendars, type CalendarListing } from "../../dav/caldav.js";
import { discover } from "../../dav/discovery.js";
import { DavError } from "../../dav/http.js";
import { ICLOUD_LIMITS } from "../../dav/providers.js";
import { accountAuthError, type DavRuntime, type IcloudAccountRow, providerUnavailable } from "../../dav/runtime.js";
import { AppError, isUniqueViolation, notFound, validationError } from "../../lib/errors.js";
import { ensureDefault, storeCalendars } from "./calendars.js";

export const toAccount = (row: IcloudAccountRow): IcloudAccount => ({
  id: row.id,
  provider: row.provider as IcloudAccount["provider"],
  appleId: row.appleId,
  status: row.status as IcloudAccount["status"],
  lastErrorCode: row.lastErrorCode as IcloudAccount["lastErrorCode"],
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export async function accountRow(dav: DavRuntime, id: string): Promise<IcloudAccountRow> {
  const [row] = await dav.db.select().from(icloudAccounts).where(eq(icloudAccounts.id, id));
  if (!row) throw notFound("iCloud account");
  return row;
}

const accountExists = () => new AppError(409, "ICLOUD_ACCOUNT_EXISTS", "This Apple Account is already connected");
const loginFailed = (test: IcloudLoginTest) => new AppError(400, "ICLOUD_LOGIN_FAILED", "iCloud did not accept the login", { test });

export async function listAccounts(dav: DavRuntime): Promise<IcloudAccountList> {
  const rows = await dav.db.select().from(icloudAccounts).orderBy(asc(icloudAccounts.createdAt), asc(icloudAccounts.id));
  return { items: rows.map(toAccount), providers: dav.providers() };
}

type Probed<T> = { probe: IcloudProbe; value: T | null };

async function probe<T>(work: () => Promise<T>): Promise<Probed<T>> {
  try {
    return { probe: { ok: true, code: null }, value: await work() };
  } catch (error) {
    if (!(error instanceof DavError)) throw error;
    return { probe: { ok: false, code: error.code }, value: null };
  }
}

type LoginResult = { test: IcloudLoginTest; ok: boolean; calendarHomeUrl: string; contactsHomeUrl: string; listing: CalendarListing | null };

/** CalDAV discovery plus the calendar listing, and CardDAV discovery, in parallel, each within 20 s. Never feeds the gate. */
async function testLogin(dav: DavRuntime, provider: string, appleId: string, password: string): Promise<LoginResult> {
  const endpoints = dav.endpoints(provider);
  if (!endpoints) throw providerUnavailable();
  const [caldav, carddav] = await Promise.all([
    probe(async () => {
      const ctx = dav.context(provider, appleId, password, ICLOUD_LIMITS.probeMs);
      const { homeUrl } = await discover(ctx, "caldav", endpoints.caldav);
      return { homeUrl, listing: await listCalendars(ctx, homeUrl) };
    }),
    probe(() => discover(dav.context(provider, appleId, password, ICLOUD_LIMITS.probeMs), "carddav", endpoints.carddav)),
  ]);
  return {
    test: { caldav: caldav.probe, carddav: carddav.probe },
    ok: caldav.probe.ok && carddav.probe.ok,
    calendarHomeUrl: caldav.value?.homeUrl ?? "",
    contactsHomeUrl: carddav.value?.homeUrl ?? "",
    listing: caldav.value?.listing ?? null,
  };
}

export async function addAccount(dav: DavRuntime, input: IcloudAccountCreateInput): Promise<IcloudAccount> {
  const appleId = input.appleId.toLowerCase();
  if (!dav.endpoints(input.provider)) throw validationError("provider", "This provider is not offered by this installation");
  if ((await dav.db.$count(icloudAccounts, eq(icloudAccounts.appleId, appleId))) > 0) throw accountExists();
  const login = await testLogin(dav, input.provider, appleId, input.password);
  if (!login.ok) throw loginFailed(login.test);
  let row: IcloudAccountRow;
  try {
    [row] = (await dav.db
      .insert(icloudAccounts)
      .values({
        provider: input.provider,
        appleId,
        secret: dav.secrets.seal(input.password),
        calendarHomeUrl: login.calendarHomeUrl,
        contactsHomeUrl: login.contactsHomeUrl,
      })
      .returning()) as [IcloudAccountRow];
  } catch (error) {
    if (isUniqueViolation(error, "icloud_accounts_apple_id_key")) throw accountExists();
    throw error;
  }
  await storeCalendars(dav, row.id, login.listing!);
  dav.log.info({ accountId: row.id }, "icloud: account added");
  return toAccount(row);
}

export async function updatePassword(dav: DavRuntime, id: string, input: IcloudAccountPasswordInput): Promise<IcloudAccount> {
  const row = await accountRow(dav, id);
  const login = await testLogin(dav, row.provider, row.appleId, input.password);
  if (!login.ok) throw loginFailed(login.test);
  const [updated] = await dav.db
    .update(icloudAccounts)
    .set({
      secret: dav.secrets.seal(input.password),
      calendarHomeUrl: login.calendarHomeUrl,
      contactsHomeUrl: login.contactsHomeUrl,
      status: "active",
      lastErrorCode: null,
    })
    .where(eq(icloudAccounts.id, id))
    .returning();
  if (!updated) throw notFound("iCloud account");
  dav.gate.forget(id);
  await storeCalendars(dav, id, login.listing!);
  return toAccount(updated);
}

/** The stored password. Never counts toward the gate; a pass heals an auth_error account and refreshes its calendars. */
export async function testAccount(dav: DavRuntime, id: string): Promise<IcloudLoginTest> {
  const row = await accountRow(dav, id);
  if (!dav.endpoints(row.provider)) throw providerUnavailable();
  let password: string;
  try {
    password = dav.secrets.open(row.secret);
  } catch {
    await dav.markAuthError(row.id, "SECRET_UNREADABLE", row.secret);
    throw accountAuthError("SECRET_UNREADABLE");
  }
  const login = await testLogin(dav, row.provider, row.appleId, password);
  if (login.ok) {
    // An active account has nothing to heal, but a streak of earlier refusals must not carry over.
    dav.gate.forget(row.id);
    await dav.clearAuthError(row.id, row.secret);
    await storeCalendars(dav, row.id, login.listing!);
  }
  return login.test;
}

export async function removeAccount(dav: DavRuntime, id: string): Promise<void> {
  await accountRow(dav, id);
  dav.forgetAccount(id);
  // Calendars and contact links go by cascade; the people imported stay.
  await dav.db.delete(icloudAccounts).where(eq(icloudAccounts.id, id));
  // The default may have gone with it: another writable calendar takes over.
  await ensureDefault(dav);
  dav.log.info({ accountId: id }, "icloud: account removed");
}
