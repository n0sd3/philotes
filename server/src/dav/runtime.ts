// What the iCloud code keeps while the server runs: the auth gate (the same one as mail, its own instance), the short
// memos and the pending contact previews. Nothing of a calendar or an address book is stored besides the choices.
import type { IcloudProvider } from "@philotes/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { icloudAccounts } from "../db/schema.js";
import { AppError, notFound } from "../lib/errors.js";
import type { SecretBox } from "../lib/secretBox.js";
import { type AuthGate, createAuthGate } from "../mail/authGate.js";
import { homeMoved } from "./caldav.js";
import { type DavService, discover } from "./discovery.js";
import type { ParsedResource } from "./events.js";
import { DavError, type DavContext } from "./http.js";
import { type DavEndpoints, type DavProvider, endpointsFor, ICLOUD_LIMITS } from "./providers.js";

export type IcloudAccountRow = typeof icloudAccounts.$inferSelect;

export const accountAuthError = (lastErrorCode?: string) =>
  new AppError(409, "ICLOUD_ACCOUNT_AUTH_ERROR", "iCloud refused the saved password of this account", lastErrorCode ? { lastErrorCode } : undefined);
export const providerUnavailable = () => new AppError(409, "ICLOUD_PROVIDER_UNAVAILABLE", "This provider is not offered by this installation");
export const icloudNotFound = (what: string) => new AppError(404, "ICLOUD_NOT_FOUND", `The ${what} is not in iCloud`, { what });

/** A protocol failure as the API answers it. Apple's own words never leave the server. */
export function toAppError(error: DavError): AppError {
  if (error.code === "TIMEOUT") return new AppError(504, "ICLOUD_TIMEOUT", "iCloud did not answer in time");
  if (error.code === "TOO_LARGE") return new AppError(413, "ICLOUD_TOO_LARGE", "Too large");
  return new AppError(502, "ICLOUD_UNAVAILABLE", "iCloud could not be reached", { code: error.code });
}

/** What the reads of ONE HTTP request learned about each account; `settle` turns it into a single gate record. */
export type RequestOutcome = { refused: Set<string>; succeeded: Set<string> };
export const newOutcome = (): RequestOutcome => ({ refused: new Set(), succeeded: new Set() });

export type OpenedAccount = { row: IcloudAccountRow; ctx: DavContext; endpoints: DavEndpoints };

/** Held between a contacts preview and its import. */
export type PendingPreview = { token: string; expiresAt: number; state: unknown };

export type DavRuntimeOptions = {
  db: Db;
  secrets: SecretBox;
  log: FastifyBaseLogger;
  davDev: DavEndpoints | null;
  fetch?: typeof fetch;
  now?: () => number;
};

type EventsMemo = { at: number; accountId: string; calendarUrl: string; resources: ParsedResource[] };

export class DavRuntime {
  readonly db: Db;
  readonly secrets: SecretBox;
  readonly log: FastifyBaseLogger;
  readonly davDev: DavEndpoints | null;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly gate: AuthGate;
  /** When each account's calendars were last listed live. */
  readonly calendarsListedAt = new Map<string, number>();
  readonly eventsMemo = new Map<string, EventsMemo>();
  readonly previews = new Map<string, PendingPreview>();

  constructor(options: DavRuntimeOptions) {
    this.db = options.db;
    this.secrets = options.secrets;
    this.log = options.log;
    this.davDev = options.davDev;
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.gate = createAuthGate(this.now);
  }

  providers(): IcloudProvider[] {
    return this.davDev ? ["icloud", "dev"] : ["icloud"];
  }

  endpoints(provider: string): DavEndpoints | null {
    return endpointsFor(provider as DavProvider, this.davDev);
  }

  context(provider: string, appleId: string, password: string, deadlineMs?: number): DavContext {
    return {
      provider: provider as DavProvider,
      davDev: this.davDev,
      fetch: this.fetch,
      user: appleId,
      password,
      ...(deadlineMs ? { deadlineAt: Date.now() + deadlineMs } : {}),
    };
  }

  /** The account ready for Apple: present, active, offered, and with a password that can be opened. */
  async openAccount(accountId: string): Promise<OpenedAccount> {
    const [row] = await this.db.select().from(icloudAccounts).where(eq(icloudAccounts.id, accountId));
    if (!row) throw notFound("iCloud account");
    return this.open(row);
  }

  async open(row: IcloudAccountRow): Promise<OpenedAccount> {
    if (row.status === "auth_error") throw accountAuthError(row.lastErrorCode ?? undefined);
    const endpoints = this.endpoints(row.provider);
    if (!endpoints) throw providerUnavailable();
    let password: string;
    try {
      password = this.secrets.open(row.secret);
    } catch {
      // SECRET_KEY changed: nothing to ask Apple until the owner types the password again.
      await this.markAuthError(row.id, "SECRET_UNREADABLE", row.secret);
      throw accountAuthError("SECRET_UNREADABLE");
    }
    return { row, endpoints, ctx: this.context(row.provider, row.appleId, password) };
  }

  /** Marks only while the account is active with the very secret that failed: a password changed meanwhile is never marked. */
  async markAuthError(accountId: string, code: string, secret: string): Promise<boolean> {
    const marked = await this.db
      .update(icloudAccounts)
      .set({ status: "auth_error", lastErrorCode: code })
      .where(and(eq(icloudAccounts.id, accountId), eq(icloudAccounts.status, "active"), eq(icloudAccounts.secret, secret)))
      .returning({ id: icloudAccounts.id });
    if (marked.length) this.log.warn({ accountId, code }, "icloud: account marked auth_error");
    return marked.length > 0;
  }

  /** Back to active after a passing test with the secret that is still stored (same guard as marking). */
  async clearAuthError(accountId: string, secret: string): Promise<boolean> {
    const cleared = await this.db
      .update(icloudAccounts)
      .set({ status: "active", lastErrorCode: null })
      .where(and(eq(icloudAccounts.id, accountId), eq(icloudAccounts.status, "auth_error"), eq(icloudAccounts.secret, secret)))
      .returning({ id: icloudAccounts.id });
    if (cleared.length) this.log.info({ accountId }, "icloud: account active again");
    return cleared.length > 0;
  }

  /**
   * Runs routine work for an account. A 401 is recorded by the gate: the account is marked only once the gate
   * confirms it (Apple also answers 401 during temporary blocks). Every protocol failure becomes its API error.
   * `outcome`: reads running in parallel inside one HTTP request. Their 401s are not recorded one by one: the request
   * calls `settle` once all have ended, so a sibling that succeeded keeps the password from being condemned.
   */
  async run<T>(opened: OpenedAccount, work: (ctx: DavContext) => Promise<T>, outcome?: RequestOutcome): Promise<T> {
    const { id, secret } = opened.row;
    try {
      const result = await work(opened.ctx);
      this.gate.recordSuccess(id, secret);
      outcome?.succeeded.add(id);
      return result;
    } catch (error) {
      if (!(error instanceof DavError)) throw error;
      this.log.warn({ accountId: id, code: error.code, status: error.status }, "icloud: request failed");
      if (error.code !== "AUTH_FAILED") throw toAppError(error);
      if (outcome) {
        outcome.refused.add(id);
        throw toAppError(error);
      }
      if (this.gate.recordFailure(id, secret) && (await this.markAuthError(id, "AUTH_FAILED", secret))) {
        this.forgetAccount(id);
        throw new AppError(409, "ICLOUD_AUTH_FAILED", "iCloud refused the password");
      }
      throw toAppError(error);
    }
  }

  /** One refusal per account for the whole request, and only when none of its reads was accepted. Returns the accounts marked. */
  async settle(outcome: RequestOutcome, accounts: OpenedAccount[]): Promise<Set<string>> {
    const marked = new Set<string>();
    for (const { row } of accounts) {
      if (!outcome.refused.has(row.id) || outcome.succeeded.has(row.id)) continue;
      if (this.gate.recordFailure(row.id, row.secret) && (await this.markAuthError(row.id, "AUTH_FAILED", row.secret))) {
        this.forgetAccount(row.id);
        marked.add(row.id);
      }
    }
    return marked;
  }

  /** Runs `work` on a stored home; a home that answers 404 or moved triggers one new discovery, then one more try. */
  async withHome<T>(opened: OpenedAccount, service: DavService, work: (homeUrl: string) => Promise<T>): Promise<T> {
    const field = service === "caldav" ? "calendarHomeUrl" : "contactsHomeUrl";
    try {
      return await work(opened.row[field]);
    } catch (error) {
      if (!homeMoved(error)) throw error;
    }
    const { homeUrl } = await discover(opened.ctx, service, opened.endpoints[service]);
    await this.db.update(icloudAccounts).set({ [field]: homeUrl }).where(eq(icloudAccounts.id, opened.row.id));
    opened.row[field] = homeUrl;
    this.log.info({ accountId: opened.row.id, service }, "icloud: home discovered again");
    return work(homeUrl);
  }

  // ---- the memo of month reads: calendar URL + month → parsed resources ----

  memoEvents(calendarUrl: string, month: string): ParsedResource[] | null {
    const entry = this.eventsMemo.get(`${calendarUrl}|${month}`);
    if (!entry || this.now() - entry.at > ICLOUD_LIMITS.eventsMemoMs) return null;
    return entry.resources;
  }

  rememberEvents(accountId: string, calendarUrl: string, month: string, resources: ParsedResource[]): void {
    const key = `${calendarUrl}|${month}`;
    this.eventsMemo.delete(key);
    this.eventsMemo.set(key, { at: this.now(), accountId, calendarUrl, resources });
    while (this.eventsMemo.size > ICLOUD_LIMITS.eventsMemoEntries) this.eventsMemo.delete(this.eventsMemo.keys().next().value!);
  }

  /** Any write through Philotes to a calendar drops that calendar's months. */
  forgetCalendar(calendarUrl: string): void {
    for (const [key, entry] of this.eventsMemo) if (entry.calendarUrl === calendarUrl) this.eventsMemo.delete(key);
  }

  forgetAccount(accountId: string): void {
    this.gate.forget(accountId);
    this.calendarsListedAt.delete(accountId);
    this.previews.delete(accountId);
    for (const [key, entry] of this.eventsMemo) if (entry.accountId === accountId) this.eventsMemo.delete(key);
  }

  closeAll(): void {
    this.calendarsListedAt.clear();
    this.eventsMemo.clear();
    this.previews.clear();
  }
}
